import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, OnModuleDestroy, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import { EmailNotificationStatus, Prisma } from '@prisma/client';
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { isIP, Socket } from 'node:net';
import nodemailer, { type Transporter } from 'nodemailer';
import { PrismaService } from '../prisma/prisma.service';
import { JwtPayload } from '../auth/crypto';

export type EmailTemplate = 'employee_welcome' | 'account_access' | 'account_activated' | 'password_reset' | 'password_reset_confirmation' | 'interview_invitation' | 'interview_rescheduled' | 'interview_cancelled' | 'payslip_available' | 'policy_assignment';
type TemplateData = Record<string, string>;
type QueueClient = Prisma.TransactionClient | PrismaService;
type QueuedEmail = { organizationId?: string | null; recipient: string; category: string; templateKey: EmailTemplate; data: TemplateData; relatedEntityType?: string; relatedEntityId?: string; idempotencyKey: string; organizationSettings?: Prisma.JsonValue; };
type RenderedEmail = { subject: string; text: string; html: string };
type OrganizationTransportSetting = { provider: 'SMTP' | 'RESEND'; encryptedApiKey?: string };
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
  private readonly smtpTransporters = new Map<string, Transporter>();
  private readonly testSendWindow = new Map<string, number[]>();

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit() {
    if (process.env.NODE_ENV !== 'test') this.schedule(1500);
  }

  onModuleDestroy() {
    this.stopping = true;
    if (this.timer) clearTimeout(this.timer);
    for (const transport of this.smtpTransporters.values()) transport.close();
    this.smtpTransporters.clear();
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
    if (input.organizationId && input.templateKey !== 'password_reset' && input.templateKey !== 'password_reset_confirmation') {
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
    if (['account_access', 'employee_welcome', 'password_reset', 'password_reset_confirmation'].includes(input.templateKey)) {
      if (!input.organizationId) throw new ServiceUnavailableException({ code: 'EMAIL_READINESS_REQUIRED', message: 'Customer account email dispatch requires a verified organization email configuration.' });
      await this.assertDispatchReady(client, input.organizationId);
    }
    const organizationTemplate = input.organizationId
      ? input.organizationSettings !== undefined
        ? this.organizationTemplateFromSettings(input.organizationSettings, input.templateKey)
        : await this.findOrganizationTemplate(client, input.organizationId, input.templateKey)
      : null;
    if (organizationTemplate?.enabled === false) return null;
    const rendered = organizationTemplate ? this.renderOrganizationTemplate(organizationTemplate, input.data) : this.render(input.templateKey, input.data);
    const appBase = process.env.APP_URL?.trim() || process.env.PUBLIC_APP_URL?.trim();
    const payload = this.encrypt({ ...rendered, text: `${rendered.text}\n\nLogin: ${appBase ? new URL('/login', appBase).toString() : 'http://localhost:3000/login'}` });
    return client.emailNotification.upsert({ where: { idempotencyKey: input.idempotencyKey }, create: { organizationId: input.organizationId ?? null, recipient: input.recipient.trim().toLowerCase(), category: input.category, templateKey: input.templateKey, subject: rendered.subject.slice(0, 255), relatedEntityType: input.relatedEntityType, relatedEntityId: input.relatedEntityId, idempotencyKey: input.idempotencyKey, encryptedPayload: payload, maxAttempts: 4 }, update: {} });
  }

  private async tenantConfig(organizationId: string) {
    const stored = await this.organizationEmailConfiguration(this.prisma, organizationId);
    if (stored) {
        const settings = this.notificationSettings(stored.notificationSettings);
        const transport = settings.__emailTransport as OrganizationTransportSetting | undefined;
        const fromName = stored.senderName?.replace(/["\r\n]/g, '').slice(0, 120);
        const from = fromName ? `"${fromName}" <${stored.senderEmail}>` : stored.senderEmail;
        const replyTo = typeof settings.__replyTo === 'string' ? settings.__replyTo : undefined;
        return { provider: 'SMTP' as const, host: stored.host, port: stored.port, secure: stored.port === 465 ? true : stored.port === 587 ? false : stored.secure, auth: stored.username ? { user: stored.username, pass: stored.encryptedPassword ? this.decryptSecret(stored.encryptedPassword) : '' } : undefined, from, senderEmail: stored.senderEmail, replyTo, transportSetting: transport?.provider ?? 'SMTP' };
    }
    return null;
  }

  private systemResetConfig() {
    const smtp = this.smtpConfig();
    if (!smtp) throw new Error('EMAIL_SYSTEM_RESET_SENDER_NOT_CONFIGURED');
    return { provider: 'SMTP' as const, ...smtp };
  }

  private async organizationConfig(organizationId?: string | null) {
    if (organizationId) {
      return this.tenantConfig(organizationId);
    }
    const smtp = this.smtpConfig();
    return smtp ? { provider: 'SMTP' as const, ...smtp } : null;
  }

  private notificationSettings(value: Prisma.JsonValue | null | undefined): Record<string, unknown> {
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  }

  private async persistReadiness(organizationId: string, patch: Partial<EmailReadiness>) {
    const stored = await this.organizationEmailConfiguration(this.prisma, organizationId);
    if (!stored) return;
    const settings = this.notificationSettings(stored.notificationSettings);
    const current = settings.__emailReadiness && typeof settings.__emailReadiness === 'object' && !Array.isArray(settings.__emailReadiness)
      ? settings.__emailReadiness as EmailReadiness : {};
    await this.prisma.emailConfiguration.update({ where: { organizationId }, data: { notificationSettings: { ...settings, __emailReadiness: { ...current, ...patch } } } });
  }

  private async assertDispatchReady(client: QueueClient, organizationId: string) {
    if (process.env.NODE_ENV === 'test') return;
    const config = await this.organizationEmailConfiguration(client, organizationId);
    const settings = this.notificationSettings(config?.notificationSettings);
    const readiness = settings.__emailReadiness && typeof settings.__emailReadiness === 'object' && !Array.isArray(settings.__emailReadiness)
      ? settings.__emailReadiness as EmailReadiness : {};
    const missing: string[] = [];
    if (!config) missing.push('organization SMTP configuration');
    if (config && !config.senderEmail?.trim()) missing.push('organization sender email');
    if (config && !config.host?.trim()) missing.push('SMTP host');
    if (config && !config.port) missing.push('SMTP port');
    if (config && !config.username?.trim()) missing.push('SMTP username');
    if (config && !config.encryptedPassword) missing.push('SMTP password');
    if (!readiness.connectionVerifiedAt) missing.push('successful SMTP connection and authentication check');
    if (!readiness.testAcceptedAt) missing.push('SMTP accepted test message');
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

  async saveConfiguration(actor: JwtPayload, input: { provider?: 'SMTP'; host?: string; port?: number; secure?: boolean; username?: string; password?: string; appPassword?: string; senderEmail: string; senderName?: string; replyTo?: string; notificationSettings?: Record<string, boolean> }) {
    this.assertAdmin(actor);
    const previous = await this.prisma.emailConfiguration.findUnique({ where: { organizationId: actor.orgId! } });
    if (input.provider && input.provider !== 'SMTP') throw new BadRequestException('Only SMTP is supported for active email delivery.');
    const provider = 'SMTP';
    const senderEmail = input.senderEmail.trim().toLowerCase();
    const senderDomain = senderEmail.split('@').pop() ?? '';
    const host = input.host?.trim() ?? '';
    const port = input.port ?? 587;
    const secure = port === 465 ? true : port === 587 ? false : Boolean(input.secure);
    const username = input.username?.trim() || previous?.username?.trim() || '';
    if (!host) throw new BadRequestException('SMTP host is missing.');
    const validHost = isIP(host) !== 0 || /^(?=.{1,253}$)(?:[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?)(?:\.(?:[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?))*\.?$/i.test(host);
    if (!validHost) throw new BadRequestException('SMTP host must be a hostname or IP address without a scheme or path.');
    if (!Number.isInteger(port) || port < 1 || port > 65535 || port === 25) throw new BadRequestException('Use a valid SMTP port. Port 25 is not supported for production delivery.');
    if (port === 465 && input.secure === false) throw new BadRequestException('SMTP port 465 requires implicit TLS.');
    if (port === 587 && input.secure === true) throw new BadRequestException('SMTP port 587 requires STARTTLS, not implicit TLS.');
    if (!username) throw new BadRequestException('SMTP username is missing.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(senderEmail)) throw new BadRequestException('Sender email is invalid.');
    if (input.replyTo && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.replyTo.trim())) throw new BadRequestException('Reply-to email is invalid.');
    const appPassword = input.appPassword ?? input.password;
    const previousSettings = this.notificationSettings(previous?.notificationSettings);
    const previousCredentialMatches = previous?.encryptedPassword
      && previous.host === host
      && previous.port === port
      && previous.secure === secure
      && previous.username === username;
    if (provider === 'SMTP' && username && !appPassword && !previousCredentialMatches) {
      throw new BadRequestException('SMTP password is missing.');
    }
    const notificationSettings = {
      ...previousSettings,
      ...(input.notificationSettings ?? {}),
      __emailTransport: { provider },
      __replyTo: input.replyTo?.trim().toLowerCase() || null,
      __emailReadiness: { connectionVerifiedAt: null, testAcceptedAt: null, provider, senderDomain, senderDomainVerified: false, spfVerified: false, dkimVerified: false, dmarcStatus: 'not_checked' },
    };
    const senderName = input.senderName?.replace(/["\r\n]/g, '').trim().slice(0, 120) || null;
    const data = { host, port, secure, username, encryptedPassword: appPassword ? this.encryptSecret(appPassword) : previous?.encryptedPassword ?? null, senderEmail, senderName, notificationSettings };
    await this.prisma.$transaction(async (tx) => {
      const value = await tx.emailConfiguration.upsert({ where: { organizationId: actor.orgId! }, create: { organizationId: actor.orgId!, ...data }, update: data });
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
    if (!current) throw new BadRequestException('Save SMTP configuration before updating notification settings');
    const prior = current.notificationSettings && typeof current.notificationSettings === 'object' && !Array.isArray(current.notificationSettings) ? current.notificationSettings as Record<string, boolean> : {};
    await this.prisma.$transaction(async (tx) => {
      await tx.emailConfiguration.update({ where: { organizationId: actor.orgId! }, data: { notificationSettings: { ...prior, ...settings } } });
      await tx.auditLog.create({ data: { userId: actor.sub, organizationId: actor.orgId, action: 'email.notification-settings.updated', entityType: 'EmailConfiguration', entityId: current.id } });
    });
    return this.getConfiguration(actor);
  }

  private smtpConfig() {
    const host = process.env.SMTP_HOST?.trim(); const port = Number(process.env.SMTP_PORT || 587); const fromEmail = process.env.SMTP_FROM_EMAIL?.trim();
    if (!host || !Number.isInteger(port) || port < 1 || port > 65535 || port === 25 || !fromEmail || !process.env.SMTP_USER?.trim() || !process.env.SMTP_PASSWORD) return null;
    const secure = port === 465 ? true : port === 587 ? false : /^(1|true|yes)$/i.test(process.env.SMTP_SECURE || '');
    return { host, port, secure, auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD || '' } : undefined, from: process.env.SMTP_FROM_NAME ? `"${process.env.SMTP_FROM_NAME.replace(/["\r\n]/g, '')}" <${fromEmail}>` : fromEmail, senderEmail: fromEmail, replyTo: process.env.SMTP_REPLY_TO?.trim() || undefined };
  }

  private smtpTransport(config: { host: string; port: number; secure: boolean; auth?: { user: string; pass: string } }) {
    const cacheKey = createHash('sha256').update(`${config.host}|${config.port}|${config.secure}|${config.auth?.user ?? ''}|${config.auth?.pass ?? ''}`).digest('hex');
    let transport = this.smtpTransporters.get(cacheKey);
    if (!transport) {
      if (this.smtpTransporters.size >= 32) {
        const oldestKey = this.smtpTransporters.keys().next().value;
        if (oldestKey) { this.smtpTransporters.get(oldestKey)?.close(); this.smtpTransporters.delete(oldestKey); }
      }
      transport = nodemailer.createTransport({ host: config.host, port: config.port, secure: config.port === 465 ? true : config.port === 587 ? false : config.secure, requireTLS: config.port === 587, auth: config.auth, pool: true, maxConnections: 3, maxMessages: 100, connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 15000, tls: { minVersion: 'TLSv1.2' } });
      this.smtpTransporters.set(cacheKey, transport);
    } else {
      this.smtpTransporters.delete(cacheKey);
      this.smtpTransporters.set(cacheKey, transport);
    }
    return transport;
  }

  private safeProviderText(value: unknown) {
    if (typeof value !== 'string') return undefined;
    return value.replace(/[\r\n\t]+/g, ' ').replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email]')
      .replace(/https?:\/\/[^\s"']+/gi, '[url]').replace(/(password|passwd|token|secret|authorization|api[_ -]?key)(?:\s+(?:is|was|value)?\s*)?[:=]?\s*["']?[^\s,;"']+/gi, '$1=[redacted]')
      .replace(/[A-Za-z0-9_-]{40,}/g, '[redacted]').slice(0, 180);
  }

  private deliveryFailure(error: unknown) {
    const value = error && typeof error === 'object' ? error as Record<string, unknown> : {};
    const cause = value.cause && typeof value.cause === 'object' ? value.cause as Record<string, unknown> : {};
    const message = error instanceof Error ? error.message : '';
    const providerStatus = typeof value.providerStatus === 'number' ? value.providerStatus : Number(message.match(/^EMAIL_PROVIDER_HTTP_(\d{3})$/)?.[1]) || undefined;
    const smtpResponseCode = typeof value.responseCode === 'number' ? value.responseCode : undefined;
    const codeValue = typeof value.providerCode === 'string' ? value.providerCode : typeof value.code === 'string' ? value.code : typeof cause.code === 'string' ? cause.code : undefined;
    const normalizedCode = codeValue?.toUpperCase().replace(/[^A-Z0-9_]/g, '').slice(0, 48);
    const command = typeof value.command === 'string' && /^[A-Z0-9_-]{1,24}$/i.test(value.command) ? value.command.toUpperCase() : undefined;
    const rawDiagnosticText = value.responseText ?? value.response ?? value.providerMessage ?? message;
    const tlsFailure = /(?:TLS|SSL|CERTIFICATE|HANDSHAKE|WRONG VERSION)/i.test(`${normalizedCode ?? ''} ${message} ${typeof rawDiagnosticText === 'string' ? rawDiagnosticText : ''}`);
    let errorCode = message.match(/^EMAIL_[A-Z0-9_]{3,100}$/)?.[0];
    if (!errorCode && providerStatus) errorCode = `EMAIL_PROVIDER_HTTP_${providerStatus}${normalizedCode ? `_${normalizedCode}` : ''}`;
    if (!errorCode && error instanceof Error && error.name === 'AbortError') errorCode = 'EMAIL_PROVIDER_TIMEOUT';
    if (!errorCode && tlsFailure) errorCode = `EMAIL_SMTP_TLS_FAILURE${normalizedCode ? `_${normalizedCode}` : ''}`;
    if (!errorCode && normalizedCode) errorCode = `${error instanceof TypeError ? 'EMAIL_PROVIDER_NETWORK' : 'SMTP'}_${normalizedCode}${smtpResponseCode ? `_${smtpResponseCode}` : ''}`;
    errorCode ??= 'EMAIL_DELIVERY_FAILED';
    const responseText = this.safeProviderText(rawDiagnosticText);
    const permanent = ['EMAIL_TRANSPORT_NOT_CONFIGURED', 'EMAIL_SYSTEM_RESET_SENDER_NOT_CONFIGURED', 'EMAIL_SYSTEM_RESET_SENDER_INVALID'].includes(errorCode)
      || (providerStatus !== undefined && providerStatus >= 400 && providerStatus < 500 && providerStatus !== 408 && providerStatus !== 429)
      || (smtpResponseCode !== undefined && smtpResponseCode >= 500)
      || tlsFailure
      || normalizedCode === 'EAUTH';
    return { errorCode: errorCode.slice(0, 120), permanent, providerStatus, providerCode: normalizedCode, smtpResponseCode, command, responseText, errorName: error instanceof Error ? error.name.slice(0, 60) : 'UnknownError' };
  }

  private providerMessage(details: ReturnType<EmailService['deliveryFailure']>) {
    if (details.errorCode === 'EMAIL_TRANSPORT_NOT_CONFIGURED') return 'No organization SMTP provider is configured. Save the SMTP host, username, password and authorized sender.';
    if (details.errorCode === 'EMAIL_SYSTEM_RESET_SENDER_NOT_CONFIGURED') return 'Password-reset email needs an organization SMTP configuration or complete SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD and SMTP_FROM_EMAIL settings.';
    if (details.errorCode === 'EMAIL_SYSTEM_RESET_SENDER_INVALID') return 'The configured SMTP sender is invalid.';
    if (details.errorCode.includes('AUTH') || details.smtpResponseCode === 535) return 'SMTP authentication failed. Check the saved SMTP username and password.';
    if (details.smtpResponseCode !== undefined && details.smtpResponseCode >= 500) return details.responseText || `SMTP permanently rejected the message (response ${details.smtpResponseCode}).`;
    if (details.smtpResponseCode !== undefined && details.smtpResponseCode >= 400) return details.responseText || `SMTP temporarily rejected the message (response ${details.smtpResponseCode}); retry scheduled.`;
    if (details.errorCode.includes('TLS')) return details.responseText || 'SMTP TLS negotiation failed. Check the configured port and TLS mode.';
    if (details.errorCode.includes('TIMEOUT') || details.errorCode.includes('NETWORK') || details.errorCode.includes('ETIMEDOUT') || details.errorCode.includes('ENOTFOUND')) return details.responseText || 'SMTP could not be reached. Check DNS, outbound network access and provider hostname.';
    return details.responseText || 'SMTP rejected the message. Check the sender and recipient configuration.';
  }

  async getConfiguration(actor: JwtPayload) {
    this.assertAdmin(actor);
    const organization = await this.organizationEmailConfiguration(this.prisma, actor.orgId!);
    const selectedProvider = organization ? 'SMTP' : undefined;
    const smtpHostConfigured = Boolean(organization?.host?.trim());
    const smtpPortConfigured = Boolean(organization?.port);
    const usernameConfigured = Boolean(organization?.username);
    const passwordConfigured = Boolean(organization?.encryptedPassword);
    const senderConfigured = Boolean(organization?.senderEmail?.trim());
    const tlsMode = organization
      ? organization.port === 465 ? 'implicit_tls' : organization.port === 587 ? 'starttls' : organization.secure ? 'implicit_tls' : 'provider_default'
      : 'not_configured';
    const settings = this.notificationSettings(organization?.notificationSettings);
    const readiness = settings.__emailReadiness && typeof settings.__emailReadiness === 'object' && !Array.isArray(settings.__emailReadiness) ? settings.__emailReadiness as EmailReadiness : null;
    const source = organization ? 'ORGANIZATION' : 'UNCONFIGURED';
    const configured = Boolean(organization?.host?.trim() && organization.port && organization.username?.trim() && organization.encryptedPassword && organization.senderEmail?.trim());
    return {
      source,
      configured,
      provider: selectedProvider ?? 'UNCONFIGURED',
      diagnostics: {
        transport: source,
        smtpHostConfigured,
        smtpPortConfigured,
        usernameConfigured,
        passwordConfigured,
        senderConfigured,
        tlsMode,
        providerUrlConfigured: false,
        providerKeyConfigured: false,
        resendApiKeyConfigured: false,
        appUrlConfigured: Boolean(process.env.APP_URL?.trim() || process.env.PUBLIC_APP_URL?.trim()),
      },
      smtp: organization ? { host: organization.host, port: organization.port, secure: organization.port === 465 ? true : organization.port === 587 ? false : organization.secure, fromEmail: organization.senderEmail, fromName: organization.senderName, replyTo: typeof settings.__replyTo === 'string' ? settings.__replyTo : null, usernameConfigured: Boolean(organization.username), passwordConfigured: Boolean(organization.encryptedPassword) } : null,
      resend: null,
      notificationSettings: { employeeWelcome: true, accountAccess: true, interviewNotifications: true, payslipNotifications: true, ...Object.fromEntries(['employeeWelcome', 'accountAccess', 'interviewNotifications', 'payslipNotifications'].filter((key) => typeof settings[key] === 'boolean').map((key) => [key, settings[key]])) },
      readiness: readiness ? { provider: 'SMTP', senderDomain: readiness.senderDomain ?? null, connectionVerifiedAt: readiness.connectionVerifiedAt ?? null, testAcceptedAt: readiness.testAcceptedAt ?? null, testDeliveredAt: null, senderDomainVerified: false, spf: 'not_checked', dkim: 'not_checked', dmarc: 'not_checked', providerMessageId: readiness.providerMessageId ?? null, dnsRecords: [], readyForInvitations: Boolean(configured && readiness.connectionVerifiedAt && readiness.testAcceptedAt) } : null,
      delivery: 'Provider acceptance is recorded as SENT; inbox delivery and bounce status require provider feedback.',
    };
  }

  private assertAdmin(actor: JwtPayload) {
    if (!actor.orgId || !['org_admin', 'hr_manager'].includes(actor.role ?? '') || (actor.role === 'hr_manager' && !actor.permissions?.includes('settings.hr.manage'))) throw new ForbiddenException('Email administration is not available to this account');
  }

  async verifyConnection(actor: JwtPayload) {
    this.assertAdmin(actor);
    const config = await this.organizationConfig(actor.orgId);
    if (!config) {
      return { verified: false, diagnostic: { code: 'SMTP_CONFIGURATION_MISSING', message: 'Configure organization SMTP host, port, username, password and sender email.' } };
    }
    const missing = [!config.host?.trim() && 'SMTP host', !config.port && 'SMTP port', !config.auth?.user && 'SMTP username', !config.auth?.pass && 'SMTP password', !config.senderEmail?.trim() && 'sender email'].filter(Boolean);
    if (missing.length) return { verified: false, diagnostic: { code: 'SMTP_CONFIGURATION_INCOMPLETE', message: `Missing ${missing.join(', ')}.` } };
    const checks: Array<{ check: string; status: 'passed' | 'failed'; elapsedMs: number; errorCode?: string; message?: string; smtpResponseCode?: number }> = [];
    const timed = async (check: string, run: () => Promise<void>) => {
      const started = Date.now();
      try { await run(); checks.push({ check, status: 'passed', elapsedMs: Date.now() - started }); }
      catch (error) { const detail = this.deliveryFailure(error); checks.push({ check, status: 'failed', elapsedMs: Date.now() - started, errorCode: detail.errorCode, message: detail.responseText ?? this.providerMessage(detail), smtpResponseCode: detail.smtpResponseCode }); }
    };
    await timed('dns', async () => {
      let timer: NodeJS.Timeout | undefined;
      try { await Promise.race([lookup(config.host).then(() => undefined), new Promise<void>((_resolve, reject) => { timer = setTimeout(() => reject(Object.assign(new Error('SMTP_DNS_TIMEOUT'), { code: 'ETIMEDOUT' })), 4000); })]); }
      finally { if (timer) clearTimeout(timer); }
    });
    if (checks.at(-1)?.status === 'passed') await timed('tcp', () => new Promise<void>((resolve, reject) => {
      const socket = new Socket(); const timer = setTimeout(() => socket.destroy(Object.assign(new Error('SMTP_TCP_TIMEOUT'), { code: 'ETIMEDOUT' })), 6000);
      socket.once('connect', () => { clearTimeout(timer); socket.destroy(); resolve(); });
      socket.once('error', (error) => { clearTimeout(timer); reject(error); });
      socket.connect(config.port, config.host);
    }));
    if (checks.at(-1)?.status === 'passed') await timed('smtp_tls_authentication', async () => { await this.smtpTransport(config).verify(); });
    const verified = checks.length === 3 && checks.every((check) => check.status === 'passed');
    if (verified) await this.persistReadiness(actor.orgId!, { connectionVerifiedAt: new Date().toISOString(), provider: 'SMTP', senderDomain: config.senderEmail?.split('@').pop()?.toLowerCase(), senderDomainVerified: false, spfVerified: false, dkimVerified: false, dmarcStatus: 'not_checked' });
    return { verified, checks, diagnosticAt: new Date().toISOString(), message: verified ? 'SMTP DNS, TCP, TLS and authentication checks passed. Send a test message to verify sender authorization and provider acceptance.' : checks.find((check) => check.status === 'failed')?.message ?? 'SMTP diagnostics failed.' };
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
    if (!verification.verified) throw new BadRequestException(verification.message || 'SMTP connection could not be verified.');
    const windowKey = actor.orgId!;
    const nowMs = Date.now();
    const recentSends = (this.testSendWindow.get(windowKey) ?? []).filter((time) => nowMs - time < 60 * 60 * 1000);
    if (recentSends.length >= 5) throw new ConflictException('The organization test-email limit is 5 messages per hour. Try again later.');
    recentSends.push(nowMs); this.testSendWindow.set(windowKey, recentSends);
    const org = await this.prisma.organization.findUnique({ where: { id: actor.orgId! }, select: { name: true } });
    const id = randomUUID();
    const payload = this.render('account_access', { companyName: org?.name || 'People Pilot', employeeName: 'Administrator', loginEmail: normalizedRecipient, activationUrl: this.appUrl('/login'), loginUrl: this.appUrl('/login') });
    const now = new Date();
    const notification = await this.prisma.emailNotification.create({ data: { organizationId: actor.orgId!, recipient: normalizedRecipient, category: 'SYSTEM_TEST', templateKey: 'account_access', subject: payload.subject.slice(0, 255), relatedEntityType: 'EmailTest', relatedEntityId: id, idempotencyKey, encryptedPayload: '', status: EmailNotificationStatus.PROCESSING, attempts: 1, maxAttempts: 1, nextAttemptAt: now, lockedAt: now } });
    try {
      const providerResult = await this.deliver(actor.orgId!, normalizedRecipient, payload, idempotencyKey);
      await this.prisma.$transaction([
        this.prisma.emailNotification.update({ where: { idempotencyKey }, data: { status: EmailNotificationStatus.SENT, provider: providerResult.provider, providerMessageId: providerResult.providerMessageId, sentAt: new Date(), lockedAt: null } }),
        this.prisma.emailDeliveryAttempt.create({ data: { emailNotificationId: notification.id, status: EmailNotificationStatus.SENT, provider: providerResult.provider, providerStatus: providerResult.smtpResponseCode, providerCode: providerResult.smtpResponseCode ? 'SMTP_ACCEPTED' : undefined, providerMessageId: providerResult.providerMessageId } }),
        this.prisma.auditLog.create({ data: { userId: actor.sub, organizationId: actor.orgId, action: 'email.test.accepted', entityType: 'EmailTest', entityId: id, newValues: { provider: providerResult.provider, providerMessageId: providerResult.providerMessageId ?? null } } }),
      ]);
      await this.persistReadiness(actor.orgId!, { testAcceptedAt: new Date().toISOString(), provider: providerResult.provider, providerMessageId: providerResult.providerMessageId });
      return { accepted: true, delivered: false, id, provider: providerResult.provider, providerMessageId: providerResult.providerMessageId ?? null, smtpResponseCode: providerResult.smtpResponseCode ?? null, providerResponse: providerResult.providerResponse ?? null, status: 'ACCEPTED' };
    } catch (error) {
      const details = this.deliveryFailure(error);
      const provider = error && typeof error === 'object' && typeof (error as Record<string, unknown>).provider === 'string' ? String((error as Record<string, unknown>).provider) : effectiveConfig.provider;
      const message = this.providerMessage(details).slice(0, 500);
      await this.prisma.$transaction([
        this.prisma.emailNotification.update({ where: { idempotencyKey }, data: { status: EmailNotificationStatus.FAILED, provider, failureReason: details.errorCode, failureMessage: message, lockedAt: null } }),
        this.prisma.emailDeliveryAttempt.create({ data: { emailNotificationId: notification.id, status: EmailNotificationStatus.FAILED, errorCode: details.errorCode, provider, providerStatus: details.providerStatus ?? details.smtpResponseCode, providerCode: details.providerCode, failureMessage: message } }),
        this.prisma.auditLog.create({ data: { userId: actor.sub, organizationId: actor.orgId, action: 'email.test.failed', entityType: 'EmailTest', entityId: id, newValues: { provider, errorCode: details.errorCode, retryable: !details.permanent } } }),
      ]);
      throw new ServiceUnavailableException({ code: details.errorCode, message, provider, retryable: !details.permanent });
    }
  }

  async processResendWebhook(rawBody: Buffer, eventId: string, timestamp: string, signature: string) {
    const encodedSecret = process.env.RESEND_WEBHOOK_SECRET?.trim();
    if (!encodedSecret?.startsWith('whsec_')) throw new ServiceUnavailableException('Resend webhook signing secret is not configured');
    const timestampSeconds = Number(timestamp);
    if (!Number.isInteger(timestampSeconds) || Math.abs(Date.now() / 1000 - timestampSeconds) > 300) throw new BadRequestException('Email webhook timestamp is invalid or expired');
    const secret = Buffer.from(encodedSecret.slice('whsec_'.length), 'base64');
    if (secret.length < 16) throw new ServiceUnavailableException('Resend webhook signing secret is invalid');
    const expected = createHmac('sha256', secret).update(eventId).update('.').update(timestamp).update('.').update(rawBody).digest();
    const valid = signature.split(/\s+/).some((part) => {
      const [version, value] = part.split(',', 2);
      if (version !== 'v1' || !value) return false;
      const received = Buffer.from(value, 'base64');
      return received.length === expected.length && timingSafeEqual(received, expected);
    });
    if (!valid) throw new ForbiddenException('Email webhook signature is invalid');

    let event: { type?: unknown; data?: unknown };
    try { event = JSON.parse(rawBody.toString('utf8')) as { type?: unknown; data?: unknown }; }
    catch { throw new BadRequestException('Email webhook body is invalid'); }
    if (typeof event.type !== 'string' || !event.data || typeof event.data !== 'object' || Array.isArray(event.data)) throw new BadRequestException('Email webhook event is invalid');
    const eventType = event.type;
    const data = event.data as Record<string, unknown>;
    const providerMessageId = typeof data.email_id === 'string' ? data.email_id : typeof data.id === 'string' ? data.id : undefined;
    if (!providerMessageId) throw new BadRequestException('Email webhook has no provider message ID');
    const targetStatus: EmailNotificationStatus | undefined = eventType === 'email.delivered' ? EmailNotificationStatus.DELIVERED
      : eventType === 'email.bounced' ? EmailNotificationStatus.BOUNCED
        : eventType === 'email.complained' ? EmailNotificationStatus.COMPLAINED
          : eventType === 'email.failed' ? EmailNotificationStatus.FAILED : undefined;
    if (!targetStatus) return { received: true, ignored: true };
    const notification = await this.prisma.emailNotification.findFirst({ where: { provider: 'RESEND', providerMessageId }, select: { id: true, organizationId: true, category: true, relatedEntityType: true } });
    if (!notification) return { received: true, matched: false };
    const allowedPreviousStatuses = targetStatus === EmailNotificationStatus.DELIVERED
      ? [EmailNotificationStatus.SENT]
      : [EmailNotificationStatus.SENT, EmailNotificationStatus.DELIVERED];
    const accepted = await this.prisma.$transaction(async (tx) => {
      const changed = await tx.emailNotification.updateMany({
        where: { id: notification.id, status: { in: allowedPreviousStatuses } },
        data: { status: targetStatus, ...(targetStatus === EmailNotificationStatus.FAILED || targetStatus === EmailNotificationStatus.BOUNCED || targetStatus === EmailNotificationStatus.COMPLAINED ? { failureReason: eventType.toUpperCase().replaceAll('.', '_'), failureMessage: typeof data.reason === 'string' ? data.reason.slice(0, 500) : eventType } : {}) },
      });
      if (changed.count !== 1) return false;
      await tx.emailDeliveryAttempt.create({ data: { emailNotificationId: notification.id, status: targetStatus, provider: 'RESEND', providerCode: eventType, providerMessageId } });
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

  async list(actor: JwtPayload, page = 1, pageSize = 25, category?: string, status?: EmailNotificationStatus, search?: string) {
    this.assertAdmin(actor); page = Math.max(1, Math.min(100000, Math.floor(page))); pageSize = Math.max(1, Math.min(100, Math.floor(pageSize)));
    const where: Prisma.EmailNotificationWhereInput = { organizationId: actor.orgId, ...(category ? { category } : {}), ...(status ? { status } : {}), ...(search ? { recipient: { contains: search.trim().slice(0, 160), mode: 'insensitive' } } : {}) };
    const [data, total] = await this.prisma.$transaction([this.prisma.emailNotification.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize, select: { id: true, recipient: true, category: true, templateKey: true, subject: true, relatedEntityType: true, relatedEntityId: true, status: true, attempts: true, maxAttempts: true, provider: true, providerMessageId: true, failureReason: true, failureMessage: true, createdAt: true, sentAt: true, nextAttemptAt: true, idempotencyKey: true, deliveryAttempts: { orderBy: { attemptedAt: 'desc' }, take: 32, select: { status: true, errorCode: true, provider: true, providerStatus: true, providerCode: true, providerMessageId: true, failureMessage: true, attemptedAt: true } } } }), this.prisma.emailNotification.count({ where })]);
    return { data, page, pageSize, total, totalPages: Math.ceil(total / pageSize) };
  }

  async retry(actor: JwtPayload, id: string) {
    this.assertAdmin(actor);
    if (process.env.NODE_ENV !== 'test') {
      const connection = await this.verifyConnection(actor);
      if (!connection.verified) throw new BadRequestException(connection.message || 'SMTP connection and authentication must pass before retrying a failed email.');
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

  private async deliver(organizationId: string | null, recipient: string, payload: RenderedEmail, idempotencyKey = `email-${randomUUID()}`, systemResetOnly = false): Promise<{ provider: string; providerMessageId?: string; smtpResponseCode?: number; providerResponse?: string }> {
    const config = systemResetOnly
      ? organizationId ? (await this.tenantConfig(organizationId) ?? this.systemResetConfig()) : this.systemResetConfig()
      : await this.organizationConfig(organizationId);
    if (config) {
      if (config.provider !== 'SMTP') throw new Error('EMAIL_SMTP_ONLY_ACTIVE');
      const info = await this.smtpTransport(config).sendMail({ from: config.from, replyTo: config.replyTo, to: recipient, subject: payload.subject, text: payload.text, html: payload.html, messageId: `<${idempotencyKey.replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 180)}@hrm.local>` });
      const smtpResponse = typeof info.response === 'string' ? this.safeProviderText(info.response) : undefined;
      const smtpResponseCode = smtpResponse ? Number(/^\s*(\d{3})/.exec(smtpResponse)?.[1]) || undefined : undefined;
      return { provider: 'SMTP', providerMessageId: info.messageId?.slice(0, 255), smtpResponseCode, providerResponse: smtpResponse };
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
      select: { id: true, organizationId: true, category: true, status: true, attempts: true, maxAttempts: true },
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
        try { providerResult = await this.deliver(item.organizationId, item.recipient, this.decrypt(item.encryptedPayload), item.idempotencyKey, ['password_reset', 'password_reset_confirmation'].includes(item.templateKey)); }
        catch (error) {
          const diagnostic = this.deliveryFailure(error);
          (diagnostic as typeof diagnostic & { provider?: string }).provider = error && typeof error === 'object' && typeof (error as Record<string, unknown>).provider === 'string' ? String((error as Record<string, unknown>).provider) : 'SMTP';
          failureDetails = diagnostic;
          errorCode = diagnostic.errorCode;
          status = diagnostic.permanent || item.attempts >= item.maxAttempts ? EmailNotificationStatus.FAILED : EmailNotificationStatus.RETRYING;
          this.logger.warn(JSON.stringify({ event: 'email.delivery.failed', notificationId: item.id, organizationId: item.organizationId, category: item.category, relatedEntityType: item.relatedEntityType, relatedEntityId: item.relatedEntityId, attempts: item.attempts, status, ...diagnostic }));
        }
        const baseBackoffSeconds = Math.min(21600, 30 * (2 ** Math.min(item.attempts - 1, 10)));
        const backoffSeconds = Math.min(21600, Math.ceil(baseBackoffSeconds * (0.8 + Math.random() * 0.4)));
        await this.prisma.$transaction([
          this.prisma.emailDeliveryAttempt.create({ data: { emailNotificationId: item.id, status, errorCode, provider: (failureDetails as (typeof failureDetails & { provider?: string }) | undefined)?.provider ?? providerResult?.provider, providerStatus: failureDetails?.providerStatus ?? failureDetails?.smtpResponseCode ?? providerResult?.smtpResponseCode, providerCode: failureDetails?.providerCode ?? (providerResult?.smtpResponseCode ? 'SMTP_ACCEPTED' : undefined), failureMessage: failureDetails ? this.providerMessage(failureDetails).slice(0, 500) : null, providerMessageId: providerResult?.providerMessageId } }),
          this.prisma.emailNotification.update({ where: { id: item.id }, data: { status, provider: (failureDetails as (typeof failureDetails & { provider?: string }) | undefined)?.provider ?? providerResult?.provider, providerMessageId: providerResult?.providerMessageId, failureMessage: failureDetails ? this.providerMessage(failureDetails).slice(0, 500) : null, sentAt: status === EmailNotificationStatus.SENT ? new Date() : undefined, encryptedPayload: status === EmailNotificationStatus.SENT ? '' : undefined, failureReason: errorCode, nextAttemptAt: status === EmailNotificationStatus.RETRYING ? new Date(Date.now() + backoffSeconds * 1000) : undefined, lockedAt: null } }),
        ]);
        if (status === EmailNotificationStatus.SENT) {
          this.logger.log(JSON.stringify({ event: 'email.delivery.accepted', notificationId: item.id, organizationId: item.organizationId, category: item.category, relatedEntityType: item.relatedEntityType, relatedEntityId: item.relatedEntityId, attempts: item.attempts, providerAccepted: true }));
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
