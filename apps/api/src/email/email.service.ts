import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, OnModuleDestroy, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import { EmailNotificationStatus, Prisma } from '@prisma/client';
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import nodemailer from 'nodemailer';
import { PrismaService } from '../prisma/prisma.service';
import { JwtPayload, sha256 } from '../auth/crypto';

export type EmailTemplate = 'employee_welcome' | 'account_access' | 'account_activated' | 'password_reset' | 'password_reset_confirmation' | 'interview_invitation' | 'interview_rescheduled' | 'interview_cancelled' | 'payslip_available' | 'policy_assignment' | 'transactional_notice';
type TemplateData = Record<string, string>;
type QueueClient = Prisma.TransactionClient | PrismaService;
type QueuedEmail = { organizationId?: string | null; recipient: string; category: string; templateKey: EmailTemplate; data: TemplateData; relatedEntityType?: string; relatedEntityId?: string; idempotencyKey: string; organizationSettings?: Prisma.JsonValue; retryFailed?: boolean; platformProvider?: boolean; };
type RenderedEmail = { subject: string; text: string; html: string; activationUrl?: string };
type EmailProvider = 'SMTP' | 'RESEND' | 'BREVO' | 'HTTP';
type OrganizationTransportSetting = { provider?: EmailProvider; encryptedApiKey?: string; providers?: Partial<Record<EmailProvider, Record<string, unknown>>> };
type PlatformSmtpSetting = { enabled?: boolean; host?: string; port?: number; encryption?: 'TLS' | 'SSL'; username?: string; encryptedPassword?: string; senderEmail?: string; senderName?: string };
type EmailReadiness = { connectionVerifiedAt?: string; testAcceptedAt?: string; testDeliveredAt?: string; provider?: string; senderDomain?: string; senderDomainVerified?: boolean; spfVerified?: boolean; dkimVerified?: boolean; dmarcStatus?: 'record_found' | 'missing' | 'invalid' | 'not_checked'; providerMessageId?: string; dnsRecords?: Array<{ record: string; name: string; type: string; value: string; status: string; ttl: string | null; priority: number | null }> };
const EDITABLE_TEMPLATES: Array<{ key: EmailTemplate; name: string; variables: string[] }> = [
  { key: 'employee_welcome', name: 'Welcome Email', variables: ['companyName', 'employeeName', 'employeeId', 'loginEmail', 'loginUrl', 'supportEmail'] },
  { key: 'interview_invitation', name: 'Interview Invitation', variables: ['companyName', 'candidateName', 'jobTitle', 'interviewDate', 'interviewTime', 'timeZone', 'mode', 'meetingUrl', 'location', 'interviewer', 'instructions', 'loginUrl', 'supportEmail'] },
  { key: 'interview_rescheduled', name: 'Interview Rescheduled', variables: ['companyName', 'candidateName', 'jobTitle', 'interviewDate', 'interviewTime', 'timeZone', 'mode', 'meetingUrl', 'location', 'interviewer', 'instructions', 'loginUrl', 'supportEmail'] },
  { key: 'interview_cancelled', name: 'Interview Cancelled', variables: ['companyName', 'candidateName', 'jobTitle', 'interviewDate', 'interviewTime', 'timeZone', 'mode', 'meetingUrl', 'location', 'interviewer', 'instructions', 'loginUrl', 'supportEmail'] },
  { key: 'payslip_available', name: 'Payslip Available', variables: ['companyName', 'employeeName', 'employeeId', 'payrollMonth', 'payrollYear', 'generatedAt', 'payslipUrl', 'loginUrl', 'supportEmail'] },
  { key: 'policy_assignment', name: 'Policy Assignment', variables: ['companyName', 'employeeName', 'policyTitle', 'version', 'loginUrl', 'supportEmail'] },
];

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

@Injectable()
export class EmailService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(EmailService.name);
  private timer?: NodeJS.Timeout;
  private processing = false;
  private stopping = false;
  private queueSchemaReady = false;
  private consecutiveQueueFailures = 0;
  private lastQueueErrorAt = 0;
  private lastEmailConfigSchemaWarnAt = 0;
  private readonly testSendWindow = new Map<string, number[]>();

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit() {
    if (process.env.NODE_ENV !== 'test') this.schedule(1500);
  }

  onModuleDestroy() {
    this.stopping = true;
    if (this.timer) clearTimeout(this.timer);
  }

  private schedule(ms: number) {
    if (this.stopping) return;
    this.timer = setTimeout(() => void this.processQueue(), ms);
    this.timer.unref?.();
  }

  private encryptionKey() {
    const value = process.env.FILE_STORAGE_ENCRYPTION_KEY?.trim();
    if (!value || !/^[a-f\d]{64}$/i.test(value)) throw new ServiceUnavailableException('Secure email payload encryption is not configured');
    return Buffer.from(value, 'hex');
  }

  private encrypt(payload: RenderedEmail) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.encryptionKey(), iv);
    const ciphertext = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
    return `${iv.toString('base64')}.${cipher.getAuthTag().toString('base64')}.${ciphertext.toString('base64')}`;
  }

  private decrypt(payload: string): RenderedEmail {
    try {
      const [ivText, tagText, bodyText] = payload.split('.');
      if (!ivText || !tagText || !bodyText) throw new Error('invalid encrypted payload format');
      const decipher = createDecipheriv('aes-256-gcm', this.encryptionKey(), Buffer.from(ivText, 'base64'));
      decipher.setAuthTag(Buffer.from(tagText, 'base64'));
      return JSON.parse(Buffer.concat([decipher.update(Buffer.from(bodyText, 'base64')), decipher.final()]).toString('utf8')) as RenderedEmail;
    } catch (cause) {
      throw new Error('EMAIL_PAYLOAD_DECRYPT_FAILED', { cause });
    }
  }

  private encryptSecret(value: string) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.encryptionKey(), iv);
    const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    return `${iv.toString('base64')}.${cipher.getAuthTag().toString('base64')}.${encrypted.toString('base64')}`;
  }

  private decryptSecret(value: string) {
    const [ivText, tagText, bodyText] = value.split('.');
    if (!ivText || !tagText || !bodyText) throw new Error('EMAIL_SECRET_INVALID');
    const decipher = createDecipheriv('aes-256-gcm', this.encryptionKey(), Buffer.from(ivText, 'base64'));
    decipher.setAuthTag(Buffer.from(tagText, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(bodyText, 'base64')), decipher.final()]).toString('utf8');
  }

  private render(template: EmailTemplate, d: TemplateData): RenderedEmail {
    const company = d.companyName || 'People Pilot';
    const name = d.employeeName || d.candidateName || 'there';
    const login = d.loginUrl || this.appUrl('/login');
    const link = (label: string, url: string) => `<p style="margin:28px 0"><a href="${escapeHtml(url)}" style="display:inline-block;background:#f76522;color:#fff;text-decoration:none;padding:12px 18px;border-radius:7px;font-weight:700">${escapeHtml(label)}</a></p>`;
    const shell = (title: string, content: string) => `<!doctype html><html><body style="margin:0;background:#f4f6f8;font-family:Arial,sans-serif;color:#172033"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:24px 10px"><tr><td align="center"><table role="presentation" width="600" cellspacing="0" cellpadding="0" style="max-width:600px;background:#fff;border:1px solid #e2e8f0;border-radius:12px"><tr><td style="padding:30px"><p style="margin:0;color:#f76522;font-size:18px;font-weight:700">${escapeHtml(company)} · People Pilot</p><h1 style="font-size:23px;margin:22px 0 10px">${escapeHtml(title)}</h1>${content}<hr style="border:0;border-top:1px solid #e2e8f0;margin:26px 0"><p style="font-size:12px;color:#64748b">This message was sent by People Pilot for ${escapeHtml(company)}. ${d.supportEmail ? `Support: ${escapeHtml(d.supportEmail)}` : 'Contact your organization administrator for help.'}</p></td></tr></table></td></tr></table></body></html>`;
    const plain = (subject: string, lines: string[]) => ({ subject, text: `${subject}\n\n${lines.join('\n')}\n\nSign in: ${login}\n${d.supportEmail ? `Support: ${d.supportEmail}` : ''}`, html: '' });
    let result: RenderedEmail;
    switch (template) {
      case 'account_access': {
        const subject = `Your ${company} HRM Account Invitation`;
        const activation = d.activationUrl
          ? `<p>Use the secure link below to create your password. This link is single-use and expires in ${escapeHtml(d.expiry || '30 days')}.</p>${link('Activate account', d.activationUrl)}`
          : '<p>Your existing account can now access this organization. Sign in with your current password.</p>';
        const body = `<p>Hello ${escapeHtml(name)},</p><p>Your employee account for <strong>${escapeHtml(company)}</strong> is ready. Your employee ID is <strong>${escapeHtml(d.employeeId || 'Not provided')}</strong>.</p><p>Login ID: <strong>${escapeHtml(d.loginEmail || '')}</strong></p>${activation}<p><a href="${escapeHtml(login)}">Open People Pilot login</a></p>`;
        result = plain(subject, [`Hello ${name},`, `You have been invited to access the ${company} HRM account.`, `Employee ID: ${d.employeeId || 'Not provided'}`, `Login ID: ${d.loginEmail || ''}`, ...(d.activationUrl ? [`Create your password using this single-use link (expires in ${d.expiry || '30 days'}): ${d.activationUrl}`] : ['Sign in with your existing password.']), `Sign in at ${login}`]); result.html = shell('Your employee account invitation', body); return result;
      }
      case 'employee_welcome': {
        const subject = `Welcome to ${company}!`;
        const body = `<p>Hello ${escapeHtml(name)},</p><p>Welcome to <strong>${escapeHtml(company)}</strong>. Your employee account has been created successfully.</p><p>Your employee ID is <strong>${escapeHtml(d.employeeId || 'Not provided')}</strong>, and your login email is <strong>${escapeHtml(d.loginEmail || '')}</strong>.</p><p>Next, use the separate account invitation email to set your password. Once your account is activated, sign in to the employee portal below.</p>${link('Open employee portal', login)}<p>If you did not expect this account, contact your organization administrator.</p>`;
        result = plain(subject, [`Hello ${name},`, `Welcome to ${company}. Your employee account has been created successfully.`, `Employee ID: ${d.employeeId || 'Not provided'}`, `Login email: ${d.loginEmail || ''}`, `Next step: open the separate account invitation email to set your password.`, `Employee portal: ${login}`, `If you did not expect this account, contact your organization administrator.`]); result.html = shell(`Welcome to ${company}!`, body); return result;
      }
      case 'password_reset': {
        const subject = 'Reset your People Pilot password'; const body = `<p>Hello ${escapeHtml(name)},</p><p>A password reset was requested for ${escapeHtml(d.loginEmail || '')}. This link expires in 60 minutes and can only be used once.</p>${link('Set a new password', d.resetUrl || '')}<p>If you did not request this, you can ignore this email.</p>`;
        result = plain(subject, [`A password reset was requested for ${d.loginEmail || ''}.`, `Reset link (expires in 60 minutes): ${d.resetUrl || ''}`]); result.html = shell(subject, body); return result;
      }
      case 'password_reset_confirmation': {
        const subject = 'Your People Pilot password was changed'; const body = `<p>Hello ${escapeHtml(name)},</p><p>Your password was changed successfully. If you did not make this change, contact your administrator immediately.</p>${link('Sign in', login)}`;
        result = plain(subject, [`Your password was changed successfully.`, `Sign in: ${login}`, `If this was not you, contact your administrator.`]); result.html = shell(subject, body); return result;
      }
      case 'account_activated': {
        const subject = 'Your People Pilot account is active'; const body = `<p>Hello ${escapeHtml(name)},</p><p>Your account for ${escapeHtml(company)} is active. You can now sign in with ${escapeHtml(d.loginEmail || '')}.</p>${link('Sign in to People Pilot', login)}`;
        result = plain(subject, [`Your ${company} account is active.`, `Login ID: ${d.loginEmail || ''}`, `Sign in: ${login}`]); result.html = shell(subject, body); return result;
      }
      case 'interview_invitation':
      case 'interview_rescheduled':
      case 'interview_cancelled': {
        const cancelled = template === 'interview_cancelled'; const moved = template === 'interview_rescheduled'; const subject = cancelled ? `Interview cancelled: ${d.jobTitle || 'position'}` : `${moved ? 'Interview rescheduled' : 'Interview invitation'}: ${d.jobTitle || 'position'}`;
        const video = d.mode === 'video'; const body = `<p>Hello ${escapeHtml(name)},</p><p>${cancelled ? 'Your interview has been cancelled.' : `${moved ? 'Your interview has been rescheduled.' : 'You are invited to interview for'} <strong>${escapeHtml(d.jobTitle || '')}</strong>.`}</p>${!cancelled ? `<p>Date and time: ${escapeHtml(d.interviewDate || '')} ${escapeHtml(d.interviewTime || '')} (${escapeHtml(d.timeZone || 'UTC')})<br>Mode: ${escapeHtml(d.mode || '')}<br>${video ? `Meeting: <a href="${escapeHtml(d.meetingUrl || '')}">${escapeHtml(d.meetingUrl || '')}</a>` : d.mode === 'in-person' ? `Location: ${escapeHtml(d.location || '')}` : 'Phone interview'}<br>Interviewer: ${escapeHtml(d.interviewer || 'Hiring team')}</p>` : ''}<p>${escapeHtml(d.instructions || '')}</p>`;
        result = plain(subject, [cancelled ? 'Your interview has been cancelled.' : `Position: ${d.jobTitle || ''}`, `Date/time: ${d.interviewDate || ''} ${d.interviewTime || ''} (${d.timeZone || 'UTC'})`, `Mode: ${d.mode || ''}`, `Location/meeting: ${d.meetingUrl || d.location || ''}`, `Interviewer: ${d.interviewer || ''}`, d.instructions || '']); result.html = shell(subject, body); return result;
      }
      case 'payslip_available': {
        const subject = `Your payslip is available - ${d.payrollMonth || ''} ${d.payrollYear || ''}`; const body = `<p>Hello ${escapeHtml(name)},</p><p>Your approved payslip for <strong>${escapeHtml(d.payrollMonth || '')} ${escapeHtml(d.payrollYear || '')}</strong> is available in People Pilot Payroll.</p><p>Employee ID: ${escapeHtml(d.employeeId || '')}<br>Generated: ${escapeHtml(d.generatedAt || '')}</p>${link('View payslip securely', d.payslipUrl || login)}`;
        result = plain(subject, [`Your approved payslip for ${d.payrollMonth || ''} ${d.payrollYear || ''} is available.`, `Employee ID: ${d.employeeId || ''}`, `View securely: ${d.payslipUrl || login}`]); result.html = shell('Your payslip is available', body); return result;
      }
      case 'policy_assignment': {
        const subject = `Policy review required: ${d.policyTitle || 'Company policy'}`;
        const body = `<p>Hello ${escapeHtml(name)},</p><p>A company policy has been published for you to review: <strong>${escapeHtml(d.policyTitle || 'Company policy')}</strong>.</p><p>Version: ${escapeHtml(d.version || '1')}</p>${link('Review assigned policies', this.appUrl('/policies'))}`;
        result = plain(subject, [`A company policy has been published for your review: ${d.policyTitle || 'Company policy'}.`, `Version: ${d.version || '1'}`, `Review: ${this.appUrl('/policies')}`]); result.html = shell(subject, body); return result;
      }
      case 'transactional_notice': {
        const subject = d.subject || 'A People Pilot update';
        const body = `<p>Hello ${escapeHtml(name)},</p><p>${escapeHtml(d.message || 'There is an update in your People Pilot workspace.')}</p>${d.actionUrl ? link(escapeHtml(d.actionLabel || 'Open People Pilot'), d.actionUrl) : ''}`;
        result = plain(subject, [d.message || 'There is an update in your People Pilot workspace.', ...(d.actionUrl ? [`${d.actionLabel || 'Open People Pilot'}: ${d.actionUrl}`] : [])]); result.html = shell(subject, body); return result;
      }
    }
  }

  private appUrl(path: string) {
    const base = process.env.APP_URL?.trim() || process.env.PUBLIC_APP_URL?.trim() || (process.env.NODE_ENV === 'production' ? '' : 'http://localhost:3000');
    if (!base) throw new ServiceUnavailableException('APP_URL is not configured');
    const parsed = new URL(base);
    if (process.env.NODE_ENV === 'production' && parsed.protocol !== 'https:') throw new ServiceUnavailableException('APP_URL must use HTTPS in production');
    return new URL(path, parsed).toString();
  }

  private async organizationEmailConfiguration(client: QueueClient, organizationId: string, select?: Prisma.EmailConfigurationSelect) {
    try {
      return await client.emailConfiguration.findUnique({ where: { organizationId }, ...(select ? { select } : {}) });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2021') {
        const meta = error.meta as Record<string, unknown> | undefined;
        if (meta?.modelName === 'EmailConfiguration') {
          const now = Date.now();
          if (!this.lastEmailConfigSchemaWarnAt || now - this.lastEmailConfigSchemaWarnAt >= 5 * 60_000) {
            this.logger.warn(JSON.stringify({ event: 'email.configuration.schema_unavailable', requiredMigration: '20261212170000_email_configuration' }));
            this.lastEmailConfigSchemaWarnAt = now;
          }
          return null;
        }
      }
      throw error;
    }
  }

  async enqueue(client: QueueClient, input: QueuedEmail) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.recipient)) throw new BadRequestException('Email recipient is invalid');
    if (input.organizationId && !input.platformProvider && input.templateKey !== 'password_reset' && input.templateKey !== 'password_reset_confirmation') {
      const config = await this.organizationEmailConfiguration(client, input.organizationId, { notificationSettings: true });
      const prefs = config?.notificationSettings && typeof config.notificationSettings === 'object' && !Array.isArray(config.notificationSettings) ? config.notificationSettings as Record<string, boolean> : {};
      const prefKey = input.category === 'SYSTEM_TEST'
        ? undefined
        : input.templateKey === 'employee_welcome'
          ? 'employeeWelcome'
          : input.templateKey === 'account_access'
            ? 'accountAccess'
            : input.templateKey.startsWith('interview_')
              ? 'interviewNotifications'
              : input.templateKey === 'payslip_available'
                ? 'payslipNotifications'
                : undefined;
      if (prefKey && prefs[prefKey] === false) return null;
    }
    if (['account_access', 'employee_welcome'].includes(input.templateKey) && !input.organizationId) throw new ServiceUnavailableException({ code: 'EMAIL_READINESS_REQUIRED', message: 'Customer account email dispatch requires an organization email configuration.' });
    const organizationTemplate = input.organizationId && !input.platformProvider
      ? input.organizationSettings !== undefined
        ? this.organizationTemplateFromSettings(input.organizationSettings, input.templateKey)
        : await this.findOrganizationTemplate(client, input.organizationId, input.templateKey)
      : null;
    if (organizationTemplate?.enabled === false) return null;
    const rendered = organizationTemplate ? this.renderOrganizationTemplate(organizationTemplate, input.data) : this.render(input.templateKey, input.data);
    const appBase = process.env.APP_URL?.trim() || process.env.PUBLIC_APP_URL?.trim();
    const payload = this.encrypt({ ...rendered, ...(input.platformProvider && input.data.activationUrl ? { activationUrl: input.data.activationUrl } : {}), text: `${rendered.text}\n\nLogin: ${appBase ? new URL('/login', appBase).toString() : 'http://localhost:3000/login'}` });
    if (input.retryFailed) {
      const existing = await client.emailNotification.findUnique({ where: { idempotencyKey: input.idempotencyKey }, select: { id: true, status: true } });
      if (existing?.status === EmailNotificationStatus.FAILED) {
        await client.emailNotification.updateMany({ where: { id: existing.id, status: EmailNotificationStatus.FAILED }, data: { status: EmailNotificationStatus.RETRYING, attempts: 0, nextAttemptAt: new Date(), lockedAt: null, failureReason: null, failureMessage: null, encryptedPayload: payload } });
      }
    }
    return client.emailNotification.upsert({ where: { idempotencyKey: input.idempotencyKey }, create: { organizationId: input.organizationId ?? null, recipient: input.recipient.trim().toLowerCase(), category: input.category, templateKey: input.templateKey, subject: rendered.subject.slice(0, 255), relatedEntityType: input.relatedEntityType, relatedEntityId: input.relatedEntityId, idempotencyKey: input.idempotencyKey, encryptedPayload: payload, maxAttempts: 4 }, update: {} });
  }

  private async tenantConfig(organizationId: string) {
    const stored = await this.organizationEmailConfiguration(this.prisma, organizationId);
    if (stored) {
        const settings = this.notificationSettings(stored.notificationSettings);
        const transport = settings.__emailTransport as OrganizationTransportSetting | undefined;
        const legacyBrevo = transport?.provider === 'BREVO' && transport.encryptedApiKey ? { encryptedApiKey: transport.encryptedApiKey } : undefined;
        const providers = { ...(transport?.providers ?? {}), ...(legacyBrevo ? { BREVO: legacyBrevo } : {}) };
        const provider = transport?.provider;
        const selected: Record<string, unknown> | undefined = provider === 'SMTP' && !providers.SMTP && stored.username
          ? { host: stored.host, port: stored.port, secure: stored.secure, username: stored.username, encryptedPassword: stored.encryptedPassword ?? undefined }
          : provider ? providers[provider] : undefined;
        const senderEmail = stored.senderEmail;
        const senderName = stored.senderName?.replace(/["\r\n]/g, '').slice(0, 120) || undefined;
        const replyTo = typeof settings.__replyTo === 'string' ? settings.__replyTo : undefined;
        if (!provider || !selected) return null;
        if (provider === 'BREVO' || provider === 'RESEND') return { provider, apiKey: typeof selected.encryptedApiKey === 'string' ? this.decryptSecret(selected.encryptedApiKey) : '', senderEmail, senderName, replyTo };
        return { provider: 'SMTP' as const, host: String(selected.host ?? ''), port: Number(selected.port ?? 587), secure: Boolean(selected.secure), auth: selected.username ? { user: String(selected.username), pass: typeof selected.encryptedPassword === 'string' ? this.decryptSecret(selected.encryptedPassword) : '' } : undefined, senderEmail, senderName, replyTo, from: senderName ? `"${senderName}" <${senderEmail}>` : senderEmail };
    }
    return null;
  }

  private systemBrevoConfig() {
    const apiKey = process.env.BREVO_API_KEY?.trim(); const senderEmail = process.env.BREVO_FROM_EMAIL?.trim();
    if (!apiKey || !senderEmail) throw new Error('EMAIL_SYSTEM_RESET_SENDER_NOT_CONFIGURED');
    return { provider: 'BREVO' as const, apiKey, senderEmail, senderName: process.env.BREVO_FROM_NAME?.replace(/["\r\n]/g, '').trim() || undefined, replyTo: process.env.BREVO_REPLY_TO?.trim() || undefined };
  }

  private async platformSmtpConfig() {
    const model = (this.prisma as any).platformSetting;
    if (typeof model?.findUnique !== 'function') return null;
    const setting = await model.findUnique({ where: { key: 'email.platform.smtp' } });
    const value = setting?.value as PlatformSmtpSetting | undefined;
    if (!value || value.enabled !== true) return null;
    if (!value.host || !value.port || !value.username || !value.encryptedPassword || !value.senderEmail) throw new ServiceUnavailableException('Platform SMTP configuration is incomplete.');
    const secure = value.encryption === 'SSL';
    const issue = this.smtpConfigurationIssue(value.host, value.port, secure);
    if (issue) throw new ServiceUnavailableException('Platform SMTP configuration is invalid.');
    const senderName = value.senderName?.replace(/["\r\n]/g, '').trim().slice(0, 120) || undefined;
    return { provider: 'SMTP' as const, host: value.host, port: value.port, secure, auth: { user: value.username, pass: this.decryptSecret(value.encryptedPassword) }, senderEmail: value.senderEmail, senderName, replyTo: undefined, from: senderName ? `"${senderName}" <${value.senderEmail}>` : value.senderEmail };
  }

  private async systemProviderConfig() {
    const platformSmtp = await this.platformSmtpConfig();
    if (platformSmtp) return platformSmtp;
    const endpoint = process.env.EMAIL_PROVIDER_URL?.trim();
    const apiKey = process.env.EMAIL_PROVIDER_API_KEY?.trim();
    if (endpoint && apiKey) return { provider: 'HTTP' as const, endpoint, apiKey, senderEmail: process.env.BREVO_FROM_EMAIL?.trim() || '', senderName: process.env.BREVO_FROM_NAME?.trim() || undefined, replyTo: process.env.BREVO_REPLY_TO?.trim() || undefined };
    return this.systemBrevoConfig();
  }

  private async systemResetConfig() {
    return this.systemProviderConfig();
  }

  private async organizationConfig(organizationId?: string | null) {
    if (organizationId) return this.tenantConfig(organizationId);
    return this.systemProviderConfig();
  }

  private assertValidPlatformSmtp(input: { host: string; port: number; encryption: 'TLS' | 'SSL'; username: string; senderEmail: string }) {
    if (this.smtpHostnameIssue(input.host)) throw new BadRequestException(this.smtpHostnameIssue(input.host)!);
    if (!Number.isInteger(input.port) || input.port < 1 || input.port > 65535) throw new BadRequestException('SMTP port must be an integer from 1 to 65535.');
    if (input.encryption !== 'TLS' && input.encryption !== 'SSL') throw new BadRequestException('Choose TLS or SSL encryption.');
    const secure = input.encryption === 'SSL';
    const issue = this.smtpConfigurationIssue(input.host, input.port, secure);
    if (issue) throw new BadRequestException(issue);
    if (!input.username.trim()) throw new BadRequestException('SMTP username is required.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.senderEmail.trim())) throw new BadRequestException('Sender email is invalid.');
  }

  async getPlatformSmtpConfiguration() {
    const model = (this.prisma as any).platformSetting;
    const setting = typeof model?.findUnique === 'function' ? await model.findUnique({ where: { key: 'email.platform.smtp' } }) : null;
    const value = (setting?.value ?? {}) as PlatformSmtpSetting;
    return { enabled: value.enabled === true, host: value.host ?? '', port: value.port ?? 587, encryption: value.encryption ?? 'TLS', username: value.username ?? '', senderEmail: value.senderEmail ?? '', senderName: value.senderName ?? '', passwordConfigured: typeof value.encryptedPassword === 'string', encryptionConfigured: /^[a-f0-9]{64}$/i.test(process.env.FILE_STORAGE_ENCRYPTION_KEY?.trim() ?? '') };
  }

  async savePlatformSmtpConfiguration(actor: JwtPayload, input: { enabled: boolean; host: string; port: number; encryption: 'TLS' | 'SSL'; username: string; senderEmail: string; senderName?: string; password?: string }) {
    const model = (this.prisma as any).platformSetting;
    if (typeof model?.upsert !== 'function') throw new ServiceUnavailableException('Platform email configuration storage is unavailable.');
    const existing = await model.findUnique({ where: { key: 'email.platform.smtp' } });
    const prior = (existing?.value ?? {}) as PlatformSmtpSetting;
    const password = input.password?.trim();
    const senderEmail = input.senderEmail.trim().toLowerCase();
    const normalized = { ...input, host: input.host.trim(), username: input.username.trim(), senderEmail, senderName: input.senderName?.replace(/["\r\n]/g, '').trim().slice(0, 120) ?? '' };
    this.assertValidPlatformSmtp(normalized);
    const encryptedPassword = password ? this.encryptSecret(password) : prior.encryptedPassword;
    if (input.enabled && !encryptedPassword) throw new BadRequestException('An SMTP password is required before enabling platform SMTP.');
    const next: PlatformSmtpSetting = { enabled: input.enabled, host: normalized.host, port: input.port, encryption: input.encryption, username: normalized.username, senderEmail, senderName: normalized.senderName, ...(encryptedPassword ? { encryptedPassword } : {}) };
    await this.prisma.$transaction(async (tx) => {
      await (tx as any).platformSetting.upsert({ where: { key: 'email.platform.smtp' }, create: { key: 'email.platform.smtp', value: next as Prisma.InputJsonValue, updatedBy: actor.sub }, update: { value: next as Prisma.InputJsonValue, updatedBy: actor.sub } });
      await tx.auditLog.create({ data: { userId: actor.sub, action: 'email.platform_smtp.updated', entityType: 'PlatformSetting', entityId: 'email.platform.smtp', newValues: { enabled: next.enabled, host: next.host, port: next.port, encryption: next.encryption, username: next.username, senderEmail: next.senderEmail, passwordConfigured: Boolean(encryptedPassword) } as Prisma.InputJsonValue } });
    });
    return this.getPlatformSmtpConfiguration();
  }

  async sendPlatformSmtpTest(actor: JwtPayload, recipient: string) {
    const normalizedRecipient = recipient.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedRecipient)) throw new BadRequestException('Test recipient email is invalid.');
    const settings = await this.getPlatformSmtpConfiguration();
    if (!settings.enabled || !settings.passwordConfigured) throw new BadRequestException('Enable and save a complete platform SMTP configuration before sending a test email.');
    const now = Date.now();
    const recent = (this.testSendWindow.get(`platform:${actor.sub}`) ?? []).filter((time) => now - time < 60 * 60 * 1000);
    if (recent.length >= 5) throw new ConflictException('The platform test-email limit is 5 messages per hour. Try again later.');
    recent.push(now);
    this.testSendWindow.set(`platform:${actor.sub}`, recent);
    try {
      const result = await this.deliver(null, normalizedRecipient, { subject: 'Platform SMTP test', text: 'This is a test message from the People Pilot platform email configuration.', html: '<p>This is a test message from the People Pilot platform email configuration.</p>' }, `platform-smtp-test-${randomUUID()}`);
      this.logger.log(JSON.stringify({ event: 'email.platform_smtp.test.accepted', actorId: actor.sub, provider: result.provider, providerMessageId: result.providerMessageId ?? null }));
      return { success: true, message: 'The SMTP server accepted the test email.', providerMessageId: result.providerMessageId ?? null };
    } catch (error) {
      const details = this.deliveryFailure(error);
      this.logger.warn(JSON.stringify({ event: 'email.platform_smtp.test.failed', actorId: actor.sub, errorCode: details.errorCode, providerStatus: details.providerStatus ?? null, providerCode: details.providerCode ?? null }));
      return { success: false, message: 'SMTP authentication or delivery failed. Review the host, port, encryption, username and app password.', code: details.errorCode };
    }
  }

  private notificationSettings(value: Prisma.JsonValue | null | undefined): Record<string, unknown> {
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  }

  private smtpHostnameIssue(host: string) {
    const normalizedHost = host.trim();
    const labels = normalizedHost.split('.');
    const validHostname = normalizedHost.length <= 253 && labels.every((label) => label.length > 0 && label.length <= 63 && /^[a-z\d](?:[a-z\d-]*[a-z\d])?$/i.test(label));
    if (!normalizedHost) return 'SMTP hostname is required.';
    if (/^[a-z][a-z\d+.-]*:\/\//i.test(normalizedHost) || /[\s/:?#@]/.test(normalizedHost)) return 'Enter the SMTP hostname only, without http:// or https://.';
    if (!validHostname && isIP(normalizedHost) === 0) return 'Enter a valid SMTP hostname, such as smtp.gmail.com.';
    return null;
  }

  private smtpConfigurationIssue(host: string, port: number, secure: boolean) {
    const hostIssue = this.smtpHostnameIssue(host);
    if (hostIssue) return hostIssue;
    if (!Number.isInteger(port) || port < 1 || port > 65535) return 'SMTP port must be an integer from 1 to 65535.';
    if (port === 25) return 'SMTP port 25 is blocked by this Render deployment. Use a provider-supported port 465 or 587.';
    if (port === 465 && !secure) return 'Port 465 requires implicit TLS.';
    if (port === 587 && secure) return 'Port 587 requires STARTTLS with implicit TLS disabled.';
    return null;
  }

  private smtpTransportOptions(config: { host?: string; port?: number; secure?: boolean; auth?: { user: string; pass: string } }) {
    const host = config.host ?? '';
    const port = config.port ?? 0;
    const secure = Boolean(config.secure);
    if (!config.auth?.user || !config.auth.pass) throw Object.assign(new Error('SMTP configuration is incomplete.'), { code: 'EMAIL_SMTP_CONFIGURATION_INVALID' });
    const issue = this.smtpConfigurationIssue(host, port, secure);
    if (issue) throw Object.assign(new Error(issue), { code: 'EMAIL_SMTP_CONFIGURATION_INVALID' });
    return {
      host: host.trim(),
      port,
      secure: port === 465 ? true : port === 587 ? false : secure,
      requireTLS: !secure,
      auth: config.auth,
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 20000,
      tls: { minVersion: 'TLSv1.2' as const },
    };
  }

  private async persistReadiness(organizationId: string, patch: Partial<EmailReadiness>) {
    const stored = await this.organizationEmailConfiguration(this.prisma, organizationId);
    if (!stored) return;
    const settings = this.notificationSettings(stored.notificationSettings);
    const current = settings.__emailReadiness && typeof settings.__emailReadiness === 'object' && !Array.isArray(settings.__emailReadiness)
      ? settings.__emailReadiness as EmailReadiness : {};
    await this.prisma.emailConfiguration.update({ where: { organizationId }, data: { notificationSettings: { ...settings, __emailReadiness: { ...current, ...patch } } } });
  }

  private readinessIssues(config: Awaited<ReturnType<EmailService['organizationConfig']>>, readiness: EmailReadiness, requireTestAcceptance: boolean) {
    const missing: string[] = [];
    if (!config) return ['organization email provider configuration and decryptable credentials'];
    if (!config.senderEmail?.trim()) missing.push('organization sender email');
    const domain = config.senderEmail.split('@').pop()?.toLowerCase() ?? '';
    if (!readiness.connectionVerifiedAt || readiness.provider !== config.provider || readiness.senderDomain !== domain) {
      missing.push(`current ${config.provider} authentication and sender diagnostics`);
    }
    if ((config.provider === 'BREVO' || config.provider === 'RESEND') && !readiness.senderDomainVerified) {
      missing.push(`${config.provider} authenticated sender domain`);
    }
    if (requireTestAcceptance && !readiness.testAcceptedAt) missing.push(`${config.provider} accepted test message`);
    return missing;
  }

  private async assertDispatchReady(client: QueueClient, organizationId: string, requireTestAcceptance = true) {
    if (process.env.NODE_ENV === 'test') return;
    const config = await this.organizationEmailConfiguration(client, organizationId);
    const settings = this.notificationSettings(config?.notificationSettings);
    const readiness = settings.__emailReadiness && typeof settings.__emailReadiness === 'object' && !Array.isArray(settings.__emailReadiness)
      ? settings.__emailReadiness as EmailReadiness : {};
    const activeConfig = await this.organizationConfig(organizationId);
    const transport = settings.__emailTransport as OrganizationTransportSetting | undefined;
    const missing = this.readinessIssues(activeConfig, readiness, requireTestAcceptance);
    if (!transport?.provider || transport.provider !== activeConfig?.provider || config?.senderEmail?.trim().toLowerCase() !== activeConfig?.senderEmail?.trim().toLowerCase()) {
      missing.push('active organization provider and sender configuration');
    }
    if (missing.length) throw new ServiceUnavailableException({ code: 'EMAIL_READINESS_REQUIRED', message: `Customer email dispatch is blocked. Complete: ${missing.join(', ')}.`, missing });
  }

  private async checkDmarc(domain: string): Promise<EmailReadiness['dmarcStatus']> {
    try {
      const { resolveTxt } = await import('node:dns/promises');
      const rows = await resolveTxt(`_dmarc.${domain}`);
      const records = rows.map((row) => row.join('').replace(/\s/g, '').toLowerCase()).filter((row) => row.startsWith('v=dmarc1;'));
      return records.some((row) => /(?:^|;)p=(?:none|quarantine|reject)(?:;|$)/.test(row)) ? 'record_found' : 'invalid';
    } catch { return 'missing'; }
  }

  async saveConfiguration(actor: JwtPayload, input: { provider: EmailProvider; apiKey?: string; host?: string; port?: number; secure?: boolean; username?: string; password?: string; senderEmail: string; senderName?: string; replyTo?: string; notificationSettings?: Record<string, boolean> }) {
    this.assertAdmin(actor);
    const previous = await this.prisma.emailConfiguration.findUnique({ where: { organizationId: actor.orgId! } });
    const provider = input.provider;
    const senderEmail = input.senderEmail.trim().toLowerCase();
    const senderDomain = senderEmail.split('@').pop() ?? '';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(senderEmail)) throw new BadRequestException('Sender email is invalid.');
    if (input.replyTo && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.replyTo.trim())) throw new BadRequestException('Reply-to email is invalid.');
    const previousSettings = this.notificationSettings(previous?.notificationSettings);
    const previousTransport = previousSettings.__emailTransport as OrganizationTransportSetting | undefined;
    const providerConfigs = { ...(previousTransport?.providers ?? {}) } as Partial<Record<EmailProvider, Record<string, unknown>>>;
    if (previousTransport?.provider === 'BREVO' && previousTransport.encryptedApiKey) providerConfigs.BREVO ??= { encryptedApiKey: previousTransport.encryptedApiKey };
    if (previousTransport?.provider === 'SMTP' && previous?.username && !providerConfigs.SMTP) providerConfigs.SMTP = { host: previous.host, port: previous.port, secure: previous.secure, username: previous.username, encryptedPassword: previous.encryptedPassword ?? undefined };
    const previousProvider = providerConfigs[provider] ?? {};
    if (provider === 'BREVO' || provider === 'RESEND') {
      const apiKey = input.apiKey?.trim();
      if (apiKey) providerConfigs[provider] = { ...previousProvider, encryptedApiKey: this.encryptSecret(apiKey) };
      if (typeof providerConfigs[provider]?.encryptedApiKey !== 'string') throw new BadRequestException(`${provider === 'BREVO' ? 'Brevo' : 'Resend'} API key is required.`);
    } else {
      const host = input.host?.trim() || String(previousProvider.host ?? '');
      const port = input.port ?? Number(previousProvider.port ?? 587);
      const username = input.username?.trim() || String(previousProvider.username ?? '');
      const password = input.password?.trim();
      const secure = input.secure ?? port === 465;
      const issue = this.smtpConfigurationIssue(host, port, secure);
      if (issue) throw new BadRequestException(issue);
      if (!username) throw new BadRequestException('SMTP username is required.');
      if (password) previousProvider.encryptedPassword = this.encryptSecret(password);
      if (typeof previousProvider.encryptedPassword !== 'string') throw new BadRequestException('SMTP password is required.');
      providerConfigs.SMTP = { ...previousProvider, host, port, secure, username };
    }
    const notificationSettings = {
      ...previousSettings,
      ...(input.notificationSettings ?? {}),
      __emailTransport: { provider, providers: providerConfigs },
      __replyTo: input.replyTo?.trim().toLowerCase() || null,
      __emailReadiness: { connectionVerifiedAt: null, testAcceptedAt: null, provider, senderDomain, senderDomainVerified: false, spfVerified: false, dkimVerified: false, dmarcStatus: 'not_checked' },
    };
    const senderName = input.senderName?.replace(/["\r\n]/g, '').trim().slice(0, 120) || null;
    const selectedSmtp = providerConfigs.SMTP;
    const data = { host: typeof selectedSmtp?.host === 'string' ? selectedSmtp.host : provider === 'BREVO' ? 'api.brevo.com' : provider === 'RESEND' ? 'api.resend.com' : '', port: provider === 'SMTP' ? Number(selectedSmtp?.port) : 443, secure: provider === 'SMTP' ? Boolean(selectedSmtp?.secure) : true, username: provider === 'SMTP' ? String(selectedSmtp?.username ?? '') : null, encryptedPassword: provider === 'SMTP' && typeof selectedSmtp?.encryptedPassword === 'string' ? selectedSmtp.encryptedPassword : null, senderEmail, senderName, notificationSettings };
    await this.prisma.$transaction(async (tx) => {
      const value = await tx.emailConfiguration.upsert({ where: { organizationId: actor.orgId! }, create: { organizationId: actor.orgId!, ...data, notificationSettings: notificationSettings as Prisma.InputJsonValue }, update: { ...data, notificationSettings: notificationSettings as Prisma.InputJsonValue } });
      await tx.auditLog.create({ data: { userId: actor.sub, organizationId: actor.orgId, action: 'email.configuration.updated', entityType: 'EmailConfiguration', entityId: value.id } });
      return value;
    });
    return this.getConfiguration(actor);
  }

  async updateNotificationSettings(actor: JwtPayload, settings: Record<string, boolean>) {
    this.assertAdmin(actor);
    const allowed = ['employeeWelcome', 'accountAccess', 'interviewNotifications', 'payslipNotifications'];
    if (Object.keys(settings).some((key) => !allowed.includes(key)) || Object.values(settings).some((value) => typeof value !== 'boolean')) throw new BadRequestException('Notification settings are invalid');
    const current = await this.prisma.emailConfiguration.findUnique({ where: { organizationId: actor.orgId! } });
    if (!current) throw new BadRequestException('Save Brevo configuration before updating notification settings');
    const prior = current.notificationSettings && typeof current.notificationSettings === 'object' && !Array.isArray(current.notificationSettings) ? current.notificationSettings as Record<string, boolean> : {};
    await this.prisma.$transaction(async (tx) => {
      await tx.emailConfiguration.update({ where: { organizationId: actor.orgId! }, data: { notificationSettings: { ...prior, ...settings } } });
      await tx.auditLog.create({ data: { userId: actor.sub, organizationId: actor.orgId, action: 'email.notification-settings.updated', entityType: 'EmailConfiguration', entityId: current.id } });
    });
    return this.getConfiguration(actor);
  }

  private async brevoRequest(path: string, apiKey: string, body?: Record<string, unknown>) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
      const response = await fetch(`https://api.brevo.com${path}`, { method: body ? 'POST' : 'GET', headers: { accept: 'application/json', 'content-type': 'application/json', 'api-key': apiKey }, ...(body ? { body: JSON.stringify(body) } : {}), signal: controller.signal });
      const responseText = response.status === 204 ? '' : await response.text();
      let responseBody: Record<string, unknown> = {};
      try { responseBody = responseText ? JSON.parse(responseText) as Record<string, unknown> : {}; } catch { responseBody = {}; }
      const providerRequestId = ['x-request-id', 'x-correlation-id', 'x-sib-request-id'].map((header) => response.headers.get(header)).find((value): value is string => Boolean(value && /^[A-Za-z0-9._:-]{1,120}$/.test(value)));
      if (!response.ok) {
        const providerCode = typeof responseBody.code === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(responseBody.code)
          ? responseBody.code
          : response.status === 401 || response.status === 403 ? 'authentication_or_permission_error' : response.status === 429 ? 'rate_limited' : 'request_rejected';
        const providerMessage = this.safeProviderText(responseBody.message ?? responseText);
        throw Object.assign(new Error(`EMAIL_PROVIDER_HTTP_${response.status}`), { providerStatus: response.status, providerCode, providerMessage, providerRequestId });
      }
      if (providerRequestId) responseBody.__providerRequestId = providerRequestId;
      return responseBody;
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') throw Object.assign(new Error('EMAIL_PROVIDER_TIMEOUT'), { code: 'ETIMEDOUT' });
      throw error;
    } finally { clearTimeout(timeout); }
  }

  private safeProviderText(value: unknown) {
    if (typeof value !== 'string') return undefined;
    return value.replace(/[\r\n\t]+/g, ' ').replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email]')
      .replace(/https?:\/\/[^\s"']+/gi, '[url]').replace(/(password|passwd|token|secret|authorization|api[_ -]?key)(?:\s+(?:is|was|value)?\s*)?[:=]?\s*["']?[^\s,;"']+/gi, '$1=[redacted]')
      .replace(/[A-Za-z0-9_-]{40,}/g, '[redacted]').slice(0, 180);
  }

  private providerIdempotencyKey(value: string) {
    const bytes = createHash('sha256').update(value).digest().subarray(0, 16);
    bytes[6] = (bytes[6]! & 0x0f) | 0x40;
    bytes[8] = (bytes[8]! & 0x3f) | 0x80;
    const hex = bytes.toString('hex');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }

  private deliveryFailure(error: unknown) {
    const value = error && typeof error === 'object' ? error as Record<string, unknown> : {};
    const cause = value.cause && typeof value.cause === 'object' ? value.cause as Record<string, unknown> : {};
    const message = error instanceof Error ? error.message : '';
    const providerStatus = typeof value.providerStatus === 'number' ? value.providerStatus : Number(message.match(/^EMAIL_PROVIDER_HTTP_(\d{3})$/)?.[1]) || undefined;
    const codeValue = typeof value.providerCode === 'string' ? value.providerCode : typeof value.code === 'string' ? value.code : typeof cause.code === 'string' ? cause.code : undefined;
    const normalizedCode = codeValue?.toUpperCase().replace(/[^A-Z0-9_]/g, '').slice(0, 48);
    const command = typeof value.command === 'string' && /^[A-Z0-9_-]{1,24}$/i.test(value.command) ? value.command.toUpperCase() : undefined;
    const rawDiagnosticText = value.responseText ?? value.response ?? value.providerMessage ?? message;
    const providerRequestId = typeof value.providerRequestId === 'string' && /^[A-Za-z0-9._:-]{1,120}$/.test(value.providerRequestId) ? value.providerRequestId : undefined;
    let errorCode = message.match(/^EMAIL_[A-Z0-9_]{3,100}$/)?.[0];
    if (!errorCode && providerStatus) errorCode = `EMAIL_PROVIDER_HTTP_${providerStatus}${normalizedCode ? `_${normalizedCode}` : ''}`;
    if (!errorCode && error instanceof Error && error.name === 'AbortError') errorCode = 'EMAIL_PROVIDER_TIMEOUT';
    if (!errorCode && normalizedCode) errorCode = `EMAIL_PROVIDER_${normalizedCode}`;
    errorCode ??= 'EMAIL_DELIVERY_FAILED';
    const responseText = this.safeProviderText(rawDiagnosticText);
    const permanent = ['EMAIL_TRANSPORT_NOT_CONFIGURED', 'EMAIL_SYSTEM_RESET_SENDER_NOT_CONFIGURED', 'EMAIL_SYSTEM_RESET_SENDER_INVALID', 'EMAIL_SENDER_NOT_AUTHORIZED', 'EMAIL_DOMAIN_NOT_AUTHENTICATED', 'EMAIL_UNSUPPORTED_PROVIDER', 'EMAIL_READINESS_REQUIRED', 'EMAIL_INVITATION_TOKEN_STALE'].includes(errorCode)
      || (providerStatus !== undefined && providerStatus >= 400 && providerStatus < 500 && providerStatus !== 408 && providerStatus !== 429)
      || normalizedCode === 'EAUTH';
    return { errorCode: errorCode.slice(0, 120), permanent, provider: typeof value.provider === 'string' ? value.provider.slice(0, 32) : undefined, providerStatus, providerCode: normalizedCode, providerRequestId, command, responseText, errorName: error instanceof Error ? error.name.slice(0, 60) : 'UnknownError' };
  }

  private providerMessage(details: ReturnType<EmailService['deliveryFailure']>) {
    if (details.errorCode === 'EMAIL_INVITATION_TOKEN_STALE') return 'Invitation link was replaced or expired; this queued message was not sent.';
    if (details.errorCode === 'EMAIL_READINESS_REQUIRED') return 'Email is blocked until the current provider, sender and test-send readiness checks pass.';
    if (details.provider === 'SMTP') {
      if (details.providerCode === 'EAUTH' || details.errorCode.includes('AUTH')) return 'SMTP authentication failed. Check the organization SMTP username and password.';
      if (details.errorCode.includes('TLS')) return 'SMTP TLS negotiation failed. Check the port and encryption mode.';
      if (details.errorCode.includes('TIMEOUT') || details.errorCode.includes('NETWORK') || details.errorCode.includes('ETIMEDOUT') || details.errorCode.includes('ENOTFOUND')) return 'SMTP connection failed. Check the hostname, DNS and outbound network access.';
      return details.responseText || 'SMTP rejected the message. Check the sender and recipient.';
    }
    if (details.provider === 'RESEND') {
      if (details.errorCode.includes('HTTP_429')) return 'Resend rate limit reached; retry scheduled.';
      if (details.errorCode.includes('TIMEOUT') || details.errorCode.includes('NETWORK')) return 'Resend HTTPS request failed; retry scheduled.';
      return details.responseText || 'Resend rejected the message. Check the API key, sender and recipient.';
    }
    if (details.errorCode === 'EMAIL_TRANSPORT_NOT_CONFIGURED') return 'No organization Brevo provider is configured. Save an API key and authorized sender.';
    if (details.errorCode === 'EMAIL_SYSTEM_RESET_SENDER_NOT_CONFIGURED') return 'System password-reset email needs organization Brevo settings or BREVO_API_KEY and BREVO_FROM_EMAIL.';
    if (details.errorCode === 'EMAIL_SENDER_NOT_AUTHORIZED') return 'The configured sender is not an active authorized sender in Brevo.';
    if (details.errorCode === 'EMAIL_DOMAIN_NOT_AUTHENTICATED') return 'The sender domain is not verified and authenticated in Brevo. Add the exact records shown in the Brevo dashboard.';
    if (details.errorCode.includes('HTTP_401') || details.errorCode.includes('HTTP_403') || details.errorCode.includes('AUTH')) return 'Brevo rejected API authentication. Check the saved API key and account access.';
    if (details.errorCode.includes('HTTP_429')) return 'Brevo rate limit reached; retry scheduled.';
    if (details.providerStatus === 404) return `Brevo could not find the requested resource. ${details.responseText ?? 'Check whether the sender domain exists in this Brevo account.'}`;
    if (details.providerStatus === 403 && details.providerCode?.includes('PERMISSION')) return `The Brevo API key lacks permission for this operation. ${details.responseText ?? ''}`.trim();
    if (details.errorCode.includes('HTTP_4')) return details.responseText || 'Brevo permanently rejected the request. Check sender authorization and message validation.';
    if (details.errorCode.includes('TIMEOUT') || details.errorCode.includes('NETWORK') || details.errorCode.includes('ETIMEDOUT') || details.errorCode.includes('ENOTFOUND')) return 'Brevo HTTPS request failed. Check API host connectivity and retry.';
    return details.responseText || 'Brevo rejected the message. Check the sender and recipient configuration.';
  }

  async getConfiguration(actor: JwtPayload) {
    this.assertAdmin(actor);
    const organization = await this.organizationEmailConfiguration(this.prisma, actor.orgId!);
    const settings = this.notificationSettings(organization?.notificationSettings);
    const transport = settings.__emailTransport as OrganizationTransportSetting | undefined;
    const selectedProvider = transport?.provider ?? 'UNCONFIGURED';
    const providerConfigs = transport?.providers ?? {};
    const selectedConfig = selectedProvider === 'UNCONFIGURED' ? undefined : providerConfigs[selectedProvider];
    const apiKeyConfigured = Boolean(selectedConfig?.encryptedApiKey || (transport?.provider === 'BREVO' && transport.encryptedApiKey));
    const smtpConfigured = Boolean(selectedConfig?.host && selectedConfig?.username && selectedConfig?.encryptedPassword);
    const senderConfigured = Boolean(organization?.senderEmail?.trim());
    const readiness = settings.__emailReadiness && typeof settings.__emailReadiness === 'object' && !Array.isArray(settings.__emailReadiness) ? settings.__emailReadiness as EmailReadiness : null;
    const source = selectedProvider !== 'UNCONFIGURED' ? 'ORGANIZATION' : 'UNCONFIGURED';
    const configured = Boolean((selectedProvider === 'SMTP' ? smtpConfigured : apiKeyConfigured) && senderConfigured);
    const readinessRecord = (readiness?.dnsRecords ?? []) as NonNullable<EmailReadiness['dnsRecords']>;
    return {
      source,
      configured,
      provider: selectedProvider ?? 'UNCONFIGURED',
      diagnostics: {
        transport: selectedProvider === 'SMTP' ? 'SMTP' : selectedProvider === 'UNCONFIGURED' ? source : 'HTTPS API',
        senderConfigured,
        tlsMode: selectedProvider === 'SMTP' ? (organization?.secure ? 'implicit_tls' : 'starttls_required') : 'https',
        providerUrlConfigured: selectedProvider !== 'UNCONFIGURED',
        providerKeyConfigured: apiKeyConfigured,
        smtpHostConfigured: Boolean(organization?.host && selectedProvider === 'SMTP'),
        smtpPortConfigured: Boolean(organization?.port && selectedProvider === 'SMTP'),
        usernameConfigured: Boolean(organization?.username && selectedProvider === 'SMTP'),
        passwordConfigured: Boolean(organization?.encryptedPassword && selectedProvider === 'SMTP'),
        smtpHostValid: selectedProvider === 'SMTP' && organization ? !this.smtpHostnameIssue(organization.host ?? '') : false,
        smtpConfigurationIssue: selectedProvider === 'SMTP' && organization ? this.smtpConfigurationIssue(organization.host ?? '', organization.port ?? 0, organization.secure ?? false) : null,
        smtpUsernameMatchesSender: selectedProvider === 'SMTP' && organization ? organization.username?.trim().toLowerCase() === organization.senderEmail?.trim().toLowerCase() : null,
        appUrlConfigured: Boolean(process.env.APP_URL?.trim() || process.env.PUBLIC_APP_URL?.trim()),
      },
      smtp: selectedProvider === 'SMTP' ? { host: organization?.host ?? '', port: organization?.port ?? 587, secure: organization?.secure ?? false, fromEmail: organization?.senderEmail ?? '', fromName: organization?.senderName, replyTo: typeof settings.__replyTo === 'string' ? settings.__replyTo : null, usernameConfigured: Boolean(organization?.username), passwordConfigured: Boolean(organization?.encryptedPassword) } : null,
      providerCredentials: { apiKeyConfigured, smtpPasswordConfigured: Boolean(organization?.encryptedPassword && selectedProvider === 'SMTP') },
      configuredProviders: {
        SMTP: Boolean(providerConfigs.SMTP?.host || (transport?.provider === 'SMTP' && organization?.host) ? (providerConfigs.SMTP?.encryptedPassword || organization?.encryptedPassword) : false),
        RESEND: Boolean(providerConfigs.RESEND?.encryptedApiKey),
        BREVO: Boolean(providerConfigs.BREVO?.encryptedApiKey || (transport?.provider === 'BREVO' && transport.encryptedApiKey)),
      },
      sender: organization ? { email: organization.senderEmail, name: organization.senderName, replyTo: typeof settings.__replyTo === 'string' ? settings.__replyTo : null } : null,
      notificationSettings: { employeeWelcome: true, accountAccess: true, interviewNotifications: true, payslipNotifications: true, ...Object.fromEntries(['employeeWelcome', 'accountAccess', 'interviewNotifications', 'payslipNotifications'].filter((key) => typeof settings[key] === 'boolean').map((key) => [key, settings[key]])) },
      readiness: readiness ? { provider: selectedProvider, senderDomain: readiness.senderDomain ?? null, connectionVerifiedAt: readiness.connectionVerifiedAt ?? null, testAcceptedAt: readiness.testAcceptedAt ?? null, testDeliveredAt: readiness.testDeliveredAt ?? null, senderAuthorization: selectedProvider === 'SMTP' ? (readiness.testAcceptedAt ? 'from_accepted_in_test' : 'smtp_auth_does_not_verify_sender') : readiness.connectionVerifiedAt && readiness.senderDomainVerified ? 'verified_by_provider' : 'not_checked', senderDomainVerified: Boolean(readiness.senderDomainVerified), spf: readiness.spfVerified ? 'verified_by_provider' : selectedProvider === 'SMTP' ? 'not_checked_smtp' : 'not_checked', dkim: readiness.dkimVerified ? 'verified_by_provider' : selectedProvider === 'SMTP' ? 'not_checked_smtp' : 'not_checked', dmarc: readiness.dmarcStatus ?? 'not_checked', providerMessageId: readiness.providerMessageId ?? null, dnsRecords: readinessRecord, readyForInvitations: Boolean(configured && readiness.connectionVerifiedAt && (selectedProvider === 'SMTP' || readiness.senderDomainVerified) && readiness.testAcceptedAt) } : null,
      delivery: 'Provider acceptance is recorded as SENT; delivery status depends on authenticated provider feedback.',
    };
  }

  private assertAdmin(actor: JwtPayload) {
    if (!actor.orgId || !['org_admin', 'hr_manager'].includes(actor.role ?? '') || (actor.role === 'hr_manager' && !actor.permissions?.includes('settings.hr.manage'))) throw new ForbiddenException('Email administration is not available to this account');
  }

  async verifyConnection(actor: JwtPayload) {
    this.assertAdmin(actor);
    const config = await this.organizationConfig(actor.orgId);
    if (!config) return { verified: false, message: 'Save provider credentials and an organization sender before running diagnostics.', checks: [] };
    const checks: Array<{ check: string; status: 'passed' | 'failed'; elapsedMs: number; errorCode?: string; message?: string; providerStatus?: number; providerCode?: string; providerRequestId?: string; providerResponse?: string }> = [];
    const timed = async (check: string, run: () => Promise<void>) => {
      const started = Date.now();
      try { await run(); checks.push({ check, status: 'passed', elapsedMs: Date.now() - started }); }
      catch (error) { const detail = this.deliveryFailure(error); checks.push({ check, status: 'failed', elapsedMs: Date.now() - started, errorCode: detail.errorCode, message: this.providerMessage(detail), providerStatus: detail.providerStatus, providerCode: detail.providerCode, providerRequestId: detail.providerRequestId, providerResponse: detail.responseText }); }
    };
    if (config.provider === 'SMTP') {
      const started = Date.now();
      try {
        if (!config.host || !config.auth?.user || !config.auth?.pass) throw new Error('SMTP configuration is incomplete.');
        const transport = nodemailer.createTransport({ ...this.smtpTransportOptions(config), connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 15000 });
        try { await transport.verify(); } finally { transport.close(); }
        checks.push({ check: 'smtp_connection_and_authentication', status: 'passed', elapsedMs: Date.now() - started });
      } catch (error) { const details = this.deliveryFailure(error); details.provider = 'SMTP'; checks.push({ check: 'smtp_connection_and_authentication', status: 'failed', elapsedMs: Date.now() - started, errorCode: details.errorCode, message: this.providerMessage(details), providerCode: details.providerCode }); }
      const verified = checks.every((check) => check.status === 'passed');
      if (verified) await this.persistReadiness(actor.orgId!, { connectionVerifiedAt: new Date().toISOString(), provider: 'SMTP', senderDomain: config.senderEmail.split('@').pop()?.toLowerCase(), senderDomainVerified: false, spfVerified: false, dkimVerified: false, dmarcStatus: 'not_checked' });
      return { verified, checks, diagnosticAt: new Date().toISOString(), message: verified ? 'SMTP connection and authentication passed. Send a test message to verify sender acceptance.' : checks[0]?.message ?? 'SMTP diagnostics failed.' };
    }
    if (config.provider === 'RESEND') {
      const started = Date.now();
      try {
        const response = await fetch('https://api.resend.com/domains?limit=100', { headers: { authorization: `Bearer ${config.apiKey}` }, signal: AbortSignal.timeout(15000) });
        const body = await response.json().catch(() => ({})) as { data?: Array<{ name?: string; status?: string; capabilities?: { sending?: string }; records?: Array<{ record?: string; status?: string; name?: string; type?: string; value?: string }> }>; message?: string };
        if (!response.ok) throw Object.assign(new Error(body.message || `EMAIL_PROVIDER_HTTP_${response.status}`), { providerStatus: response.status, provider: 'RESEND' });
        checks.push({ check: 'resend_api_authentication', status: 'passed', elapsedMs: Date.now() - started });
        const domainName = config.senderEmail.split('@').pop()?.toLowerCase() ?? '';
        const domain = body.data?.find((row) => row.name?.toLowerCase() === domainName);
        const verified = domain?.status?.toLowerCase() === 'verified' && domain.capabilities?.sending?.toLowerCase() !== 'disabled';
        const dnsRecords = (domain?.records ?? []).map((row) => ({ record: row.record ?? 'unknown', name: row.name ?? '', type: row.type ?? '', value: row.value ?? '', status: row.status ?? 'unknown', ttl: null, priority: null }));
        await this.persistReadiness(actor.orgId!, { connectionVerifiedAt: new Date().toISOString(), provider: 'RESEND', senderDomain: domainName, senderDomainVerified: Boolean(verified), dnsRecords });
        if (!verified) checks.push({ check: 'sender_domain_readiness', status: 'failed', elapsedMs: Date.now() - started, errorCode: 'RESEND_SENDER_DOMAIN_UNVERIFIED', message: 'Resend authenticated, but this sender domain is not verified for sending.' });
        const passed = Boolean(verified);
        return { verified: passed, checks, dnsRecords, diagnosticAt: new Date().toISOString(), message: passed ? 'Resend authentication and sender domain verification passed.' : checks.at(-1)?.message };
      } catch (error) { const details = this.deliveryFailure(error); checks.push({ check: 'resend_api_authentication', status: 'failed', elapsedMs: Date.now() - started, errorCode: details.errorCode, message: this.providerMessage(details), providerStatus: details.providerStatus }); return { verified: false, checks, message: this.providerMessage(details) }; }
    }
    let domains: any = null; let senders: any = null;
    await timed('https_connectivity_and_api_authentication', async () => { await this.brevoRequest('/v3/account', config.apiKey); });
    if (checks.at(-1)?.status === 'passed') await timed('sender_authorization', async () => {
      senders = await this.brevoRequest(`/v3/senders?email=${encodeURIComponent(config.senderEmail)}`, config.apiKey);
      const rows = Array.isArray(senders?.senders) ? senders.senders : [];
      if (!rows.some((row: any) => String(row.email).toLowerCase() === config.senderEmail.toLowerCase() && row.active === true)) throw Object.assign(new Error('EMAIL_SENDER_NOT_AUTHORIZED'), { code: 'EMAIL_SENDER_NOT_AUTHORIZED' });
    });
    const domain = config.senderEmail.split('@').pop()?.toLowerCase() || '';
    if (checks.at(-1)?.status === 'passed') await timed('sender_domain_dns_authentication', async () => {
      domains = await this.brevoRequest(`/v3/senders/domains/${encodeURIComponent(domain)}`, config.apiKey);
      if (!domains?.verified || !domains?.authenticated || domains?.dns_records?.dkim_record?.status !== true || domains?.dns_records?.dmarc_record?.status !== true) throw Object.assign(new Error('EMAIL_DOMAIN_NOT_AUTHENTICATED'), { code: 'EMAIL_DOMAIN_NOT_AUTHENTICATED' });
    });
    const verified = checks.length === 3 && checks.every((check) => check.status === 'passed');
    const dnsRecords = domains?.dns_records ? Object.entries(domains.dns_records).map(([record, value]: [string, any]) => ({ record, name: String(value.host_name ?? ''), type: String(value.type ?? ''), value: String(value.value ?? ''), status: value.status ? 'verified' : 'pending', ttl: null, priority: null })) : [];
    if (verified) await this.persistReadiness(actor.orgId!, { connectionVerifiedAt: new Date().toISOString(), provider: 'BREVO', senderDomain: domain, senderDomainVerified: true, spfVerified: Boolean(domains?.dns_records?.spf_record?.status), dkimVerified: Boolean(domains?.dns_records?.dkim_record?.status), dmarcStatus: domains?.dns_records?.dmarc_record?.status ? 'record_found' : 'not_checked', dnsRecords });
    return { verified, checks, dnsRecords, diagnosticAt: new Date().toISOString(), message: verified ? 'Brevo HTTPS API authentication, sender authorization, and sender-domain DNS authentication passed. Send a controlled test message to verify provider acceptance.' : checks.find((check) => check.status === 'failed')?.message ?? 'Brevo diagnostics failed.' };
  }

  async sendTest(actor: JwtPayload, recipient: string, suppliedIdempotencyKey: string) {
    this.assertAdmin(actor);
    const requestKey = suppliedIdempotencyKey.trim();
    if (requestKey.length < 8 || requestKey.length > 120) throw new BadRequestException('Email test idempotency key is invalid.');
    const normalizedRecipient = recipient.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedRecipient)) throw new BadRequestException('Test recipient email is invalid.');
    const idempotencyKey = `email-test:${createHash('sha256').update(`${actor.orgId}:${requestKey}`).digest('hex')}`;
    const prior = await this.prisma.emailNotification.findUnique({ where: { idempotencyKey } });
    if (prior) {
      if (prior.recipient !== normalizedRecipient || prior.category !== 'SYSTEM_TEST') throw new BadRequestException('Email test idempotency key was already used for another request.');
      if (prior.status === EmailNotificationStatus.SENT) return { accepted: true, delivered: false, id: prior.relatedEntityId, provider: prior.provider, providerMessageId: prior.providerMessageId, status: 'ACCEPTED', duplicate: true };
      throw new ConflictException('This email test request was already processed or is still in progress. Use a new idempotency key to retry.');
    }
    const effectiveConfig = await this.organizationConfig(actor.orgId);
    if (!effectiveConfig) throw new ServiceUnavailableException('Configure an email provider before sending a test message.');
    const verification = await this.verifyConnection(actor);
    if (!verification.verified) throw new BadRequestException(verification.message || `${effectiveConfig.provider} authentication, sender authorization, and domain readiness could not be verified.`);
    const senderDomain = effectiveConfig.senderEmail.split('@').pop()?.toLowerCase() ?? '';
    const testReadinessIssues = this.readinessIssues(effectiveConfig, { provider: effectiveConfig.provider, senderDomain, connectionVerifiedAt: new Date().toISOString(), senderDomainVerified: effectiveConfig.provider !== 'SMTP' }, false);
    if (testReadinessIssues.length) throw new BadRequestException({ code: 'EMAIL_READINESS_REQUIRED', message: `Controlled test send is blocked. Complete: ${testReadinessIssues.join(', ')}.`, missing: testReadinessIssues });
    const windowKey = actor.orgId!;
    const nowMs = Date.now();
    const recentSends = (this.testSendWindow.get(windowKey) ?? []).filter((time) => nowMs - time < 60 * 60 * 1000);
    if (recentSends.length >= 5) throw new ConflictException('The organization test-email limit is 5 messages per hour. Try again later.');
    recentSends.push(nowMs); this.testSendWindow.set(windowKey, recentSends);
    const id = randomUUID();
    const payload: RenderedEmail = {
      subject: 'MYR HRM — Live SMTP Verification',
      text: 'This is a controlled live email test from the MYR HRM staging application. It confirms that the configured email transport can send messages successfully.',
      html: '<p>This is a controlled live email test from the MYR HRM staging application.</p><p>It confirms that the configured email transport can send messages successfully.</p>',
    };
    const now = new Date();
    const notification = await this.prisma.emailNotification.create({ data: { organizationId: actor.orgId!, recipient: normalizedRecipient, category: 'SYSTEM_TEST', templateKey: 'system_test', subject: payload.subject.slice(0, 255), relatedEntityType: 'EmailTest', relatedEntityId: id, idempotencyKey, encryptedPayload: '', status: EmailNotificationStatus.PROCESSING, attempts: 1, maxAttempts: 1, nextAttemptAt: now, lockedAt: now } });
    try {
      const providerResult = await this.deliver(actor.orgId!, normalizedRecipient, payload, idempotencyKey);
      await this.prisma.$transaction([
        this.prisma.emailNotification.update({ where: { idempotencyKey }, data: { status: EmailNotificationStatus.SENT, provider: providerResult.provider, providerMessageId: providerResult.providerMessageId, sentAt: new Date(), lockedAt: null } }),
        this.prisma.emailDeliveryAttempt.create({ data: { emailNotificationId: notification.id, status: EmailNotificationStatus.SENT, provider: providerResult.provider, providerStatus: providerResult.providerStatus, providerCode: providerResult.provider === 'SMTP' ? 'SMTP_ACCEPTED' : 'API_ACCEPTED', providerMessageId: providerResult.providerMessageId } }),
        this.prisma.auditLog.create({ data: { userId: actor.sub, organizationId: actor.orgId, action: 'email.test.accepted', entityType: 'EmailTest', entityId: id, newValues: { provider: providerResult.provider, providerMessageId: providerResult.providerMessageId ?? null } } }),
      ]);
      await this.persistReadiness(actor.orgId!, { testAcceptedAt: new Date().toISOString(), provider: providerResult.provider, providerMessageId: providerResult.providerMessageId });
      this.logger.log(JSON.stringify({ event: 'email.test.accepted', notificationId: notification.id, organizationId: actor.orgId, provider: providerResult.provider, providerStatus: providerResult.providerStatus, providerRequestId: providerResult.providerRequestId, providerMessageId: providerResult.providerMessageId }));
      return { accepted: true, delivered: false, id, provider: providerResult.provider, providerMessageId: providerResult.providerMessageId ?? null, providerStatus: providerResult.providerStatus ?? null, providerRequestId: providerResult.providerRequestId ?? null, providerResponse: providerResult.providerResponse ?? null, status: 'ACCEPTED' };
    } catch (error) {
      const details = this.deliveryFailure(error);
      const provider = error && typeof error === 'object' && typeof (error as Record<string, unknown>).provider === 'string' ? String((error as Record<string, unknown>).provider) : effectiveConfig.provider;
      details.provider = provider;
      const message = this.providerMessage(details).slice(0, 500);
      this.logger.warn(JSON.stringify({ event: 'email.test.failed', notificationId: notification.id, organizationId: actor.orgId, ...details }));
      await this.prisma.$transaction([
        this.prisma.emailNotification.update({ where: { idempotencyKey }, data: { status: EmailNotificationStatus.FAILED, provider, failureReason: details.errorCode, failureMessage: message, lockedAt: null } }),
        this.prisma.emailDeliveryAttempt.create({ data: { emailNotificationId: notification.id, status: EmailNotificationStatus.FAILED, errorCode: details.errorCode, provider, providerStatus: details.providerStatus, providerCode: details.providerCode, failureMessage: message } }),
        this.prisma.auditLog.create({ data: { userId: actor.sub, organizationId: actor.orgId, action: 'email.test.failed', entityType: 'EmailTest', entityId: id, newValues: { provider, errorCode: details.errorCode, retryable: !details.permanent } } }),
      ]);
      throw new ServiceUnavailableException({ code: details.errorCode, message, provider, providerStatus: details.providerStatus, providerCode: details.providerCode, providerRequestId: details.providerRequestId, providerResponse: details.responseText, retryable: !details.permanent });
    }
  }

  async processBrevoWebhook(body: unknown, authorization: string) {
    const token = process.env.BREVO_WEBHOOK_BEARER_TOKEN?.trim();
    if (!token) throw new ServiceUnavailableException('Brevo webhook authentication is not configured');
    const actual = authorization.startsWith('Bearer ') ? authorization.slice(7).trim() : '';
    const expected = Buffer.from(token); const supplied = Buffer.from(actual);
    if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) throw new ForbiddenException('Brevo webhook authorization failed');
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new BadRequestException('Email webhook body is invalid');
    const data = body as Record<string, unknown>;
    const eventType = typeof data.event === 'string' ? data.event : '';
    const providerMessageId = typeof data['message-id'] === 'string' ? data['message-id'] : typeof data.messageId === 'string' ? data.messageId : undefined;
    if (!eventType || !providerMessageId) throw new BadRequestException('Email webhook event is missing its event type or provider message ID');
    const targetStatus: EmailNotificationStatus | undefined = eventType === 'delivered' ? EmailNotificationStatus.DELIVERED
      : eventType === 'hard_bounce' ? EmailNotificationStatus.BOUNCED
        : eventType === 'spam' ? EmailNotificationStatus.COMPLAINED
          : eventType === 'blocked' || eventType === 'invalid' ? EmailNotificationStatus.FAILED : undefined;
    if (!targetStatus) return { received: true, ignored: true };
    const notification = await this.prisma.emailNotification.findFirst({ where: { provider: 'BREVO', providerMessageId }, select: { id: true, organizationId: true, category: true, relatedEntityType: true } });
    if (!notification) return { received: true, matched: false };
    const allowedPreviousStatuses = targetStatus === EmailNotificationStatus.DELIVERED
      ? [EmailNotificationStatus.SENT]
      : [EmailNotificationStatus.SENT, EmailNotificationStatus.DELIVERED];
    const accepted = await this.prisma.$transaction(async (tx) => {
      const changed = await tx.emailNotification.updateMany({
        where: { id: notification.id, status: { in: allowedPreviousStatuses } },
        data: { status: targetStatus, ...(targetStatus === EmailNotificationStatus.FAILED || targetStatus === EmailNotificationStatus.BOUNCED || targetStatus === EmailNotificationStatus.COMPLAINED ? { failureReason: eventType.toUpperCase().replaceAll('.', '_'), failureMessage: typeof data.reason === 'string' ? (this.safeProviderText(data.reason) ?? eventType).slice(0, 500) : eventType } : {}) },
      });
      if (changed.count !== 1) return false;
      await tx.emailDeliveryAttempt.create({ data: { emailNotificationId: notification.id, status: targetStatus, provider: 'BREVO', providerCode: eventType, providerMessageId } });
      return true;
    });
    if (accepted && targetStatus === EmailNotificationStatus.DELIVERED && notification.category === 'SYSTEM_TEST' && notification.relatedEntityType === 'EmailTest' && notification.organizationId) {
      await this.persistReadiness(notification.organizationId, { testDeliveredAt: new Date().toISOString() });
    }
    return { received: true, matched: true, updated: accepted, status: accepted ? targetStatus : 'DUPLICATE_OR_STALE' };
  }

  preview(actor: JwtPayload, template: EmailTemplate) {
    this.assertAdmin(actor);
    const allowed: EmailTemplate[] = ['employee_welcome', 'account_access', 'account_activated', 'password_reset', 'password_reset_confirmation', 'interview_invitation', 'interview_rescheduled', 'interview_cancelled', 'payslip_available'];
    if (!allowed.includes(template)) throw new BadRequestException('Email template is not available');
    return this.render(template, { companyName: 'Your organization', employeeName: 'Sample employee', candidateName: 'Sample candidate', employeeId: 'EMP-001', loginEmail: 'person@example.com', activationUrl: this.appUrl('/activate-account'), resetUrl: this.appUrl('/reset-password'), loginUrl: this.appUrl('/login'), payrollMonth: 'January', payrollYear: '2026', generatedAt: 'Sample date', payslipUrl: this.appUrl('/payroll'), jobTitle: 'Sample position', interviewDate: 'Sample date', interviewTime: 'Sample time', timeZone: 'Organization time zone', mode: 'video', meetingUrl: 'https://example.com/meeting', interviewer: 'Hiring team', instructions: 'Sample instructions' });
  }

  private async findOrganizationTemplate(client: QueueClient, organizationId: string, templateKey: EmailTemplate) {
    const organization = await client.organization.findFirst({ where: { id: organizationId, deletedAt: null }, select: { settings: true } });
    return this.organizationTemplateFromSettings(organization?.settings, templateKey);
  }

  private organizationTemplateFromSettings(settingsValue: Prisma.JsonValue | undefined, templateKey: EmailTemplate) {
    const settings = settingsValue && typeof settingsValue === 'object' && !Array.isArray(settingsValue) ? settingsValue as Record<string, unknown> : {};
    const templates = settings.emailTemplates && typeof settings.emailTemplates === 'object' && !Array.isArray(settings.emailTemplates) ? settings.emailTemplates as Record<string, unknown> : {};
    const value = templates[templateKey];
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const item = value as Record<string, unknown>;
    return typeof item.subject === 'string' && typeof item.body === 'string' && typeof item.enabled === 'boolean'
      ? { subject: item.subject, body: item.body, enabled: item.enabled } : null;
  }

  private renderOrganizationTemplate(template: { subject: string; body: string }, data: TemplateData): RenderedEmail {
    const interpolate = (source: string) => source.replace(/\{\{\s*([A-Za-z][A-Za-z0-9]*)\s*\}\}/g, (_match, key: string) => data[key] ?? '');
    const subject = interpolate(template.subject).trim().slice(0, 255);
    const text = interpolate(template.body);
    const htmlBody = escapeHtml(text).replace(/\r?\n/g, '<br>');
    const company = data.companyName || 'People Pilot';
    const html = `<!doctype html><html><body style="margin:0;background:#f4f6f8;font-family:Arial,sans-serif;color:#172033"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:24px 10px"><tr><td align="center"><table role="presentation" width="600" cellspacing="0" cellpadding="0" style="max-width:600px;background:#fff;border:1px solid #e2e8f0;border-radius:12px"><tr><td style="padding:30px"><p style="margin:0;color:#f76522;font-size:18px;font-weight:700">${escapeHtml(company)} · People Pilot</p><h1 style="font-size:23px;margin:22px 0 10px">${escapeHtml(subject)}</h1><p>${htmlBody}</p><hr style="border:0;border-top:1px solid #e2e8f0;margin:26px 0"><p style="font-size:12px;color:#64748b">This message was sent by People Pilot for ${escapeHtml(company)}.</p></td></tr></table></td></tr></table></body></html>`;
    return { subject, text, html };
  }

  private validateTemplate(templateKey: EmailTemplate, subject: string, body: string) {
    const definition = EDITABLE_TEMPLATES.find((item) => item.key === templateKey);
    if (!definition) throw new BadRequestException('This email template is system-protected and cannot be edited.');
    if (!subject.trim() || subject.trim().length > 255 || !body.trim() || body.length > 12000) throw new BadRequestException('Enter a subject and body within the allowed lengths.');
    const variables = [...subject.matchAll(/\{\{\s*([A-Za-z][A-Za-z0-9]*)\s*\}\}/g), ...body.matchAll(/\{\{\s*([A-Za-z][A-Za-z0-9]*)\s*\}\}/g)].map((match) => match[1]!);
    if (variables.some((variable) => !definition.variables.includes(variable))) throw new BadRequestException('The template contains a variable that is not supported for this message.');
    if ((subject.match(/\{\{/g)?.length ?? 0) !== (subject.match(/\}\}/g)?.length ?? 0) || (body.match(/\{\{/g)?.length ?? 0) !== (body.match(/\}\}/g)?.length ?? 0)) throw new BadRequestException('Template variables must use the format {{variableName}}.');
    return definition;
  }

  private async editableTemplateSettings(actor: JwtPayload) {
    this.assertAdmin(actor);
    const organization = await this.prisma.organization.findFirst({ where: { id: actor.orgId!, deletedAt: null }, select: { settings: true } });
    if (!organization) throw new ForbiddenException('Organization is unavailable');
    const settings = organization.settings && typeof organization.settings === 'object' && !Array.isArray(organization.settings) ? organization.settings as Record<string, unknown> : {};
    const templates = settings.emailTemplates && typeof settings.emailTemplates === 'object' && !Array.isArray(settings.emailTemplates) ? settings.emailTemplates as Record<string, unknown> : {};
    return { settings, templates };
  }

  async getOrganizationTemplates(actor: JwtPayload) {
    const { templates } = await this.editableTemplateSettings(actor);
    const samples: TemplateData = { companyName: 'Your organization', employeeName: 'Alex Morgan', candidateName: 'Alex Morgan', employeeId: 'EMP-0001', loginEmail: 'alex@example.com', activationUrl: 'https://example.test/activate', resetUrl: 'https://example.test/reset', loginUrl: 'https://example.test/login', payrollMonth: 'January', payrollYear: '2026', generatedAt: '2026-01-31', payslipUrl: 'https://example.test/payroll', jobTitle: 'People Partner', interviewDate: '2026-02-15', interviewTime: '10:00', timeZone: 'UTC', mode: 'video', meetingUrl: 'https://example.test/meeting', location: 'Office', interviewer: 'Hiring team', instructions: 'Please join on time.', policyTitle: 'Employee Handbook', version: '1', supportEmail: 'support@example.com', expiry: '24 hours' };
    return EDITABLE_TEMPLATES.map(({ key, name }) => {
      const stored = templates[key] && typeof templates[key] === 'object' && !Array.isArray(templates[key]) ? templates[key] as Record<string, unknown> : {};
      const fallback = this.render(key, samples);
      return { templateKey: key, name, subject: typeof stored.subject === 'string' ? stored.subject : fallback.subject, body: typeof stored.body === 'string' ? stored.body : fallback.text, enabled: typeof stored.enabled === 'boolean' ? stored.enabled : true, customized: typeof stored.subject === 'string' && typeof stored.body === 'string', variables: EDITABLE_TEMPLATES.find((item) => item.key === key)!.variables };
    });
  }

  async saveOrganizationTemplate(actor: JwtPayload, templateKey: EmailTemplate, subject: string, body: string, enabled: boolean) {
    this.assertAdmin(actor);
    this.validateTemplate(templateKey, subject, body);
    const { settings, templates } = await this.editableTemplateSettings(actor);
    const old = templates[templateKey] ?? null;
    const nextTemplates = { ...templates, [templateKey]: { subject: subject.trim(), body, enabled } };
    await this.prisma.$transaction(async (tx) => {
      await tx.organization.update({ where: { id: actor.orgId! }, data: { settings: { ...settings, emailTemplates: nextTemplates } as Prisma.InputJsonValue } });
      await tx.auditLog.create({ data: { organizationId: actor.orgId!, userId: actor.sub, action: 'email.template.updated', entityType: 'OrganizationEmailTemplate', entityId: templateKey, oldValues: old ? { customized: true } : { customized: false }, newValues: { enabled, subjectChanged: true, bodyChanged: true } } });
    });
    return { templateKey, saved: true, enabled };
  }

  async previewOrganizationTemplate(actor: JwtPayload, templateKey: EmailTemplate, subject: string, body: string) {
    this.assertAdmin(actor);
    this.validateTemplate(templateKey, subject, body);
    const samples: TemplateData = { companyName: 'Your organization', employeeName: 'Alex Morgan', candidateName: 'Alex Morgan', employeeId: 'EMP-0001', loginEmail: 'alex@example.com', activationUrl: 'https://example.test/activate', resetUrl: 'https://example.test/reset', loginUrl: 'https://example.test/login', payrollMonth: 'January', payrollYear: '2026', generatedAt: '2026-01-31', payslipUrl: 'https://example.test/payroll', jobTitle: 'People Partner', interviewDate: '2026-02-15', interviewTime: '10:00', timeZone: 'UTC', mode: 'video', meetingUrl: 'https://example.test/meeting', location: 'Office', interviewer: 'Hiring team', instructions: 'Please join on time.', policyTitle: 'Employee Handbook', version: '1', supportEmail: 'support@example.com', expiry: '24 hours' };
    const rendered = this.renderOrganizationTemplate({ subject, body }, samples);
    return { subject: rendered.subject, text: rendered.text, html: rendered.html };
  }

  async list(actor: JwtPayload, page = 1, pageSize = 25, category?: string, status?: EmailNotificationStatus, search?: string, from?: string, to?: string) {
    this.assertAdmin(actor); page = Math.max(1, Math.min(100000, Math.floor(page))); pageSize = Math.max(1, Math.min(100, Math.floor(pageSize)));
    const start = from ? new Date(from) : undefined; const end = to ? new Date(to) : undefined;
    if ((start && Number.isNaN(start.valueOf())) || (end && Number.isNaN(end.valueOf()))) throw new BadRequestException('Email log date filter is invalid.');
    if (start && end && start > end) throw new BadRequestException('Email log start date must be before end date.');
    const where: Prisma.EmailNotificationWhereInput = { organizationId: actor.orgId, ...(category ? { category } : {}), ...(status ? { status } : {}), ...(search ? { recipient: { contains: search.trim().slice(0, 160), mode: 'insensitive' } } : {}), ...(start || end ? { createdAt: { ...(start ? { gte: start } : {}), ...(end ? { lte: end } : {}) } } : {}) };
    const [data, total] = await this.prisma.$transaction([this.prisma.emailNotification.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize, select: { id: true, recipient: true, category: true, templateKey: true, subject: true, relatedEntityType: true, status: true, attempts: true, maxAttempts: true, provider: true, failureReason: true, failureMessage: true, createdAt: true, sentAt: true, nextAttemptAt: true } }), this.prisma.emailNotification.count({ where })]);
    return {
      data: data.map((item) => ({
        ...item,
        nextAttemptAt: item.status === EmailNotificationStatus.PENDING || item.status === EmailNotificationStatus.RETRYING ? item.nextAttemptAt : null,
      })),
      page,
      pageSize,
      total,
      totalPages: Math.ceil(total / pageSize),
    };
  }

  async retry(actor: JwtPayload, id: string) {
    this.assertAdmin(actor);
    if (process.env.NODE_ENV !== 'test') {
      const connection = await this.verifyConnection(actor);
      if (!connection.verified) throw new BadRequestException(connection.message || 'Brevo API, sender authorization, and domain authentication must pass before retrying a failed email.');
    }
    await this.prisma.$transaction(async (tx) => {
      const message = await tx.emailNotification.findFirst({ where: { id, organizationId: actor.orgId, status: EmailNotificationStatus.FAILED }, select: { templateKey: true, relatedEntityType: true, relatedEntityId: true, failureReason: true, failureMessage: true } });
      if (!message) throw new BadRequestException('Email is not eligible for retry');
      if (/recipient|invalid.*address|(?:mailbox|address).*(?:unknown|unavailable|does not exist|rejected)/i.test(`${message.failureReason ?? ''} ${message.failureMessage ?? ''}`)) throw new BadRequestException('The recipient or message was permanently rejected. Correct the email address before sending a new message.');
      await this.assertDispatchReady(tx, actor.orgId!);
      const invitationId = message.relatedEntityId;
      if (message.templateKey === 'account_access' && message.relatedEntityType === 'OrganizationInvitation' && typeof invitationId === 'string') {
        const invitation = await tx.organizationInvitation.findFirst({ where: { id: invitationId as string, organizationId: actor.orgId! }, select: { status: true, expiresAt: true } });
        if (!invitation || invitation.status !== 'PENDING' || invitation.expiresAt <= new Date()) throw new BadRequestException('The invitation is no longer valid. Resend the invitation to issue a fresh link.');
      }
      const updated = await tx.emailNotification.updateMany({ where: { id, organizationId: actor.orgId, status: EmailNotificationStatus.FAILED }, data: { status: EmailNotificationStatus.RETRYING, attempts: 0, maxAttempts: 4, nextAttemptAt: new Date(), lockedAt: null } });
      if (updated.count !== 1) throw new BadRequestException('Email is not eligible for retry');
      await tx.auditLog.create({ data: { userId: actor.sub, organizationId: actor.orgId, action: 'email.notification.retry', entityType: 'EmailNotification', entityId: id } });
    });
    return { queued: true };
  }

  private async deliver(organizationId: string | null, recipient: string, payload: RenderedEmail, idempotencyKey = `email-${randomUUID()}`, systemResetOnly = false, enforceReadiness = false): Promise<{ provider: string; providerMessageId?: string; providerResponse?: string; providerStatus?: number; providerRequestId?: string }> {
    const config = systemResetOnly
      ? organizationId ? (await this.tenantConfig(organizationId) ?? await this.systemResetConfig()) : await this.systemResetConfig()
      : await this.organizationConfig(organizationId);
    if (organizationId && enforceReadiness) {
      try { await this.assertDispatchReady(this.prisma, organizationId); }
      catch (error) {
        const failure = new Error('EMAIL_READINESS_REQUIRED') as Error & Record<string, unknown>;
        failure.provider = config?.provider ?? 'ORGANIZATION';
        failure.providerMessage = error instanceof Error ? error.message : 'Organization email readiness is incomplete.';
        throw failure;
      }
    }
    if (config) {
      if (config.provider === 'HTTP') {
        const response = await fetch(config.endpoint, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${config.apiKey}`, 'Idempotency-Key': idempotencyKey }, body: JSON.stringify({ to: recipient, subject: payload.subject, text: payload.text, html: payload.html }), signal: AbortSignal.timeout(15000) });
        const responseText = await response.text();
        let body: Record<string, unknown> = {}; try { body = responseText ? JSON.parse(responseText) as Record<string, unknown> : {}; } catch { /* provider response may be empty */ }
        const requestId = response.headers.get('x-request-id') ?? undefined;
        if (!response.ok) throw Object.assign(new Error(`EMAIL_PROVIDER_HTTP_${response.status}`), { providerStatus: response.status, providerCode: typeof body.code === 'string' ? body.code : undefined, providerMessage: this.safeProviderText(body.message ?? responseText), providerRequestId: requestId, provider: 'HTTP' });
        return { provider: 'HTTP', providerMessageId: typeof body.messageId === 'string' ? body.messageId.slice(0, 255) : typeof body.id === 'string' ? body.id.slice(0, 255) : undefined, providerStatus: response.status, providerRequestId: requestId, providerResponse: 'Configured email adapter accepted the message.' };
      }
      if (config.provider === 'BREVO') {
        const info = await this.brevoRequest('/v3/smtp/email', config.apiKey, { sender: { email: config.senderEmail, ...(config.senderName ? { name: config.senderName } : {}) }, to: [{ email: recipient }], ...(config.replyTo ? { replyTo: { email: config.replyTo } } : {}), subject: payload.subject, textContent: payload.text, htmlContent: payload.html, headers: { IdempotencyKey: this.providerIdempotencyKey(idempotencyKey), 'X-Mailin-custom': `hrm-id:${createHash('sha256').update(idempotencyKey).digest('hex').slice(0, 32)}` } });
        return { provider: 'BREVO', providerMessageId: typeof info.messageId === 'string' ? info.messageId.slice(0, 255) : undefined, providerStatus: 201, providerRequestId: typeof info.__providerRequestId === 'string' ? info.__providerRequestId : undefined, providerResponse: 'Brevo accepted the message.' };
      }
      if (config.provider === 'RESEND') {
        const from = config.senderName ? `"${config.senderName.replace(/["\r\n]/g, '')}" <${config.senderEmail}>` : config.senderEmail;
        const response = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${config.apiKey}`, 'Idempotency-Key': idempotencyKey }, body: JSON.stringify({ from, to: [recipient], ...(config.replyTo ? { reply_to: config.replyTo } : {}), subject: payload.subject, text: payload.text, html: payload.html }), signal: AbortSignal.timeout(15000) });
        const responseText = await response.text();
        let body: Record<string, unknown> = {}; try { body = responseText ? JSON.parse(responseText) as Record<string, unknown> : {}; } catch { /* response may be empty */ }
        const requestId = ['x-request-id', 'resend-id'].map((header) => response.headers.get(header)).find(Boolean) ?? undefined;
        if (!response.ok) throw Object.assign(new Error(`EMAIL_PROVIDER_HTTP_${response.status}`), { providerStatus: response.status, providerCode: typeof body.name === 'string' ? body.name : undefined, providerMessage: this.safeProviderText(body.message ?? responseText), providerRequestId: requestId, provider: 'RESEND' });
        return { provider: 'RESEND', providerMessageId: typeof body.id === 'string' ? body.id.slice(0, 255) : undefined, providerStatus: response.status, providerRequestId: requestId, providerResponse: 'Resend accepted the message.' };
      }
      const transporter = nodemailer.createTransport(this.smtpTransportOptions(config));
      try {
        const info = await transporter.sendMail({ from: config.from, to: recipient, ...(config.replyTo ? { replyTo: config.replyTo } : {}), subject: payload.subject, text: payload.text, html: payload.html, messageId: `<${idempotencyKey.replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 180)}@hrm.local>` });
        if (!info.accepted?.some((address) => address.toLowerCase() === recipient.toLowerCase())) throw Object.assign(new Error('SMTP server did not accept the test recipient.'), { code: 'EMAIL_SMTP_RECIPIENT_NOT_ACCEPTED' });
        return { provider: 'SMTP', providerMessageId: info.serverMessageId?.slice(0, 255), providerResponse: this.safeProviderText(info.response) };
      } finally { transporter.close(); }
    }
    if (organizationId && !config) throw new Error('EMAIL_TRANSPORT_NOT_CONFIGURED');
    throw new Error(systemResetOnly ? 'EMAIL_SYSTEM_RESET_SENDER_NOT_CONFIGURED' : 'EMAIL_TRANSPORT_NOT_CONFIGURED');
  }

  private async claimNext() {
    const now = new Date();
    const staleBefore = new Date(now.getTime() - 5 * 60_000);
    const candidates = await this.prisma.emailNotification.findMany({
      where: { OR: [
        { status: { in: [EmailNotificationStatus.PENDING, EmailNotificationStatus.RETRYING] }, nextAttemptAt: { lte: now } },
        { status: EmailNotificationStatus.PROCESSING, lockedAt: { lt: staleBefore } },
      ] },
      orderBy: { createdAt: 'asc' },
      take: 50,
      select: { id: true, organizationId: true, category: true, relatedEntityType: true, relatedEntityId: true, status: true, attempts: true, maxAttempts: true },
    });

    for (const candidate of candidates) {
      const eligibility = candidate.status === EmailNotificationStatus.PROCESSING
        ? { status: EmailNotificationStatus.PROCESSING, lockedAt: { lt: staleBefore } }
        : { status: candidate.status, nextAttemptAt: { lte: now } };
      const where = { id: candidate.id, organizationId: candidate.organizationId, attempts: candidate.attempts, maxAttempts: candidate.maxAttempts, ...eligibility };

      if (candidate.attempts >= candidate.maxAttempts) {
        await this.prisma.$transaction(async (tx) => {
          const failed = await tx.emailNotification.updateMany({ where, data: { status: EmailNotificationStatus.FAILED, failureReason: 'MAX_ATTEMPTS_EXCEEDED', lockedAt: null } });
          if (failed.count === 1) await tx.emailDeliveryAttempt.create({ data: { emailNotificationId: candidate.id, status: EmailNotificationStatus.FAILED, errorCode: 'MAX_ATTEMPTS_EXCEEDED' } });
        });
        continue;
      }

      // A conditional update is an atomic compare-and-set: only one worker can
      // transition an eligible row to PROCESSING, including across API replicas.
      const claimed = await this.prisma.emailNotification.updateMany({ where, data: { status: EmailNotificationStatus.PROCESSING, lockedAt: now, attempts: { increment: 1 } } });
      if (claimed.count !== 1) continue;
      return this.prisma.emailNotification.findFirst({ where: { id: candidate.id, organizationId: candidate.organizationId, status: EmailNotificationStatus.PROCESSING } });
    }
    return null;
  }

  private queueErrorDetails(error: unknown) {
    const known = error instanceof Prisma.PrismaClientKnownRequestError ? error : null;
    const meta = known?.meta as Record<string, unknown> | undefined;
    const sqlState = typeof meta?.code === 'string' ? meta.code : undefined;
    const message = sqlState === '42P01'
      ? 'A required database table is unavailable.'
      : sqlState === '42703'
        ? 'A required database column is unavailable.'
        : known?.code === 'P2021'
          ? 'A required database table is unavailable.'
          : known?.code === 'P2022'
            ? 'A required database column is unavailable.'
            : 'The email queue database operation failed.';
    return { code: known?.code ?? 'QUEUE_ERROR', sqlState: typeof meta?.code === 'string' ? meta.code : undefined, message };
  }

  async processQueue() {
    if (this.processing || this.stopping) return;
    this.processing = true;
    let failed = false;
    try {
      if (!this.queueSchemaReady) {
        const [schema] = await this.prisma.$queryRaw<Array<{ ready: boolean }>>`
          SELECT (
            to_regclass(format('%I.%I', current_schema(), 'EmailNotification')) IS NOT NULL
            AND to_regclass(format('%I.%I', current_schema(), 'EmailDeliveryAttempt')) IS NOT NULL
            AND to_regtype(format('%I.%I', current_schema(), 'EmailNotificationStatus')) IS NOT NULL
          ) AS ready
        `;
        if (!schema?.ready) {
          failed = true;
          this.consecutiveQueueFailures += 1;
          const now = Date.now();
          if (this.consecutiveQueueFailures === 1 || now - this.lastQueueErrorAt >= 5 * 60_000) {
            this.logger.warn(JSON.stringify({ event: 'email.queue.schema_unavailable', requiredMigration: '20261212160000_email_notifications', failures: this.consecutiveQueueFailures }));
            this.lastQueueErrorAt = now;
          }
          return;
        }
        this.queueSchemaReady = true;
      }
      for (let i = 0; i < 10; i += 1) {
        const item = await this.claimNext();
        if (!item) break;
        let status: EmailNotificationStatus = EmailNotificationStatus.SENT; let errorCode: string | null = null; let providerResult: Awaited<ReturnType<EmailService['deliver']>> | undefined; let failureDetails: ReturnType<EmailService['deliveryFailure']> | undefined;
        try {
          const reset = ['password_reset', 'password_reset_confirmation'].includes(item.templateKey);
          const platformProvider = item.category === 'PLATFORM_INVITATION';
          const payload = this.decrypt(item.encryptedPayload);
          if (['PLATFORM_INVITATION', 'ACCOUNT_ACCESS'].includes(item.category) && item.relatedEntityType === 'OrganizationInvitation' && item.relatedEntityId) {
            const activationUrl = payload.activationUrl ?? payload.text.match(/https?:\/\/[^\s]+/g)?.find((url) => url.includes('/activate') && url.includes('#token='));
            const fragment = typeof activationUrl === 'string' ? new URL(activationUrl).hash.slice(1) : '';
            const token = new URLSearchParams(fragment).get('token');
            const current = token ? await this.prisma.organizationInvitation.findUnique({ where: { id: item.relatedEntityId }, select: { tokenHash: true, status: true, expiresAt: true, revokedAt: true, redeemedAt: true } }) : null;
            if ((platformProvider || activationUrl) && (!token || !current || current.tokenHash !== sha256(token) || current.status !== 'PENDING' || current.revokedAt || current.redeemedAt || current.expiresAt <= new Date())) {
              throw Object.assign(new Error('EMAIL_INVITATION_TOKEN_STALE'), { code: 'EMAIL_INVITATION_TOKEN_STALE' });
            }
          }
          providerResult = await this.deliver(platformProvider ? null : item.organizationId, item.recipient, payload, item.idempotencyKey, reset, !reset && !platformProvider);
        }
        catch (error) {
          const diagnostic = this.deliveryFailure(error);
          (diagnostic as typeof diagnostic & { provider?: string }).provider = error && typeof error === 'object' && typeof (error as Record<string, unknown>).provider === 'string' ? String((error as Record<string, unknown>).provider) : 'UNKNOWN';
          failureDetails = diagnostic;
          errorCode = diagnostic.errorCode;
          status = diagnostic.permanent || item.attempts >= item.maxAttempts ? EmailNotificationStatus.FAILED : EmailNotificationStatus.RETRYING;
          this.logger.warn(JSON.stringify({ event: 'email.delivery.failed', notificationId: item.id, organizationId: item.organizationId, category: item.category, relatedEntityType: item.relatedEntityType, relatedEntityId: item.relatedEntityId, attempts: item.attempts, status, ...diagnostic }));
        }
        const baseBackoffSeconds = Math.min(21600, 30 * (2 ** Math.min(item.attempts - 1, 10)));
        const backoffSeconds = Math.min(21600, Math.ceil(baseBackoffSeconds * (0.8 + Math.random() * 0.4)));
        await this.prisma.$transaction([
          this.prisma.emailDeliveryAttempt.create({ data: { emailNotificationId: item.id, status, errorCode, provider: (failureDetails as (typeof failureDetails & { provider?: string }) | undefined)?.provider ?? providerResult?.provider, providerStatus: failureDetails?.providerStatus ?? providerResult?.providerStatus, providerCode: failureDetails?.providerCode ?? (providerResult ? providerResult.provider === 'SMTP' ? 'SMTP_ACCEPTED' : 'API_ACCEPTED' : undefined), failureMessage: failureDetails ? this.providerMessage(failureDetails).slice(0, 500) : null, providerMessageId: providerResult?.providerMessageId } }),
          this.prisma.emailNotification.update({ where: { id: item.id }, data: { status, provider: (failureDetails as (typeof failureDetails & { provider?: string }) | undefined)?.provider ?? providerResult?.provider, providerMessageId: providerResult?.providerMessageId, failureMessage: failureDetails ? this.providerMessage(failureDetails).slice(0, 500) : null, sentAt: status === EmailNotificationStatus.SENT ? new Date() : undefined, encryptedPayload: status === EmailNotificationStatus.SENT ? '' : undefined, failureReason: errorCode, nextAttemptAt: status === EmailNotificationStatus.RETRYING ? new Date(Date.now() + backoffSeconds * 1000) : undefined, lockedAt: null } }),
        ]);
        if (status === EmailNotificationStatus.SENT) {
          this.logger.log(JSON.stringify({ event: 'email.delivery.accepted', notificationId: item.id, organizationId: item.organizationId, category: item.category, relatedEntityType: item.relatedEntityType, relatedEntityId: item.relatedEntityId, attempts: item.attempts, providerAccepted: true, providerRequestId: providerResult?.providerRequestId, providerMessageId: providerResult?.providerMessageId }));
        }
      }
      this.consecutiveQueueFailures = 0;
    } catch (error) {
      failed = true;
      this.consecutiveQueueFailures += 1;
      const known = error instanceof Prisma.PrismaClientKnownRequestError ? error : null;
      const modelName = (known?.meta as Record<string, unknown> | undefined)?.modelName;
      if (known?.code === 'P2021' && ['EmailNotification', 'EmailDeliveryAttempt'].includes(String(modelName))) this.queueSchemaReady = false;
      const now = Date.now();
      if (this.consecutiveQueueFailures === 1 || now - this.lastQueueErrorAt >= 5 * 60_000) {
        this.logger.error(JSON.stringify({ event: 'email.queue.failed', query: 'email_notification_claim_or_update', failures: this.consecutiveQueueFailures, ...this.queueErrorDetails(error) }));
        this.lastQueueErrorAt = now;
      }
    } finally {
      this.processing = false;
      const base = Math.max(1000, Math.min(60000, Number(process.env.OUTBOX_POLL_INTERVAL_MS || 3000)));
      const delay = failed ? Math.min(300000, base * (2 ** Math.min(this.consecutiveQueueFailures - 1, 7))) : base;
      this.schedule(delay);
    }
  }
}
