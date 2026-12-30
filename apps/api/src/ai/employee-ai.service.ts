import { BadRequestException, ForbiddenException, Injectable, HttpException, NotFoundException, Optional, ServiceUnavailableException } from '@nestjs/common';
import { createCipheriv, createDecipheriv, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import { Prisma } from '@prisma/client';
import { JwtPayload } from '../auth/crypto';
import { PrismaService } from '../prisma/prisma.service';
import { AttendanceService } from '../attendance/attendance.service';
import { LeaveService } from '../leave/leave.service';
import { PayrollService } from '../payroll/payroll.service';
import { EmployeeExperienceService } from '../employee-experience/employee-experience.service';
import { EmployeeAiProviderService, AiContext, AiProviderKey } from './employee-ai-provider.service';
import { EmployeeAiChatDto } from './employee-ai.dto';
import { AiSettingsDto, AiSettingsTestDto } from './ai-settings.dto';
import { PLAN_MODULES } from '../platform/plan-configuration';
import { CommerceService } from '../commerce/commerce.service';

type Action = { kind: 'leave' | 'ticket' | 'asset-return'; payload: Record<string, string> };

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

@Injectable()
export class EmployeeAiService {
  private readonly requests = new Map<string, number[]>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly attendance: AttendanceService,
    private readonly leave: LeaveService,
    private readonly payroll: PayrollService,
    private readonly experience: EmployeeExperienceService,
    private readonly provider: EmployeeAiProviderService,
    @Optional() private readonly commerce?: CommerceService,
  ) {}

  private assertEmployee(user: JwtPayload) {
    if (!['employee', 'hr_manager', 'org_admin'].includes(user.role ?? '') || !user.orgId) throw new ForbiddenException('The AI assistant is available to authorized Enterprise organization users only');
    if (!user.permissions.includes('ai.chat')) throw new ForbiddenException('Missing ai.chat permission');
  }

  private async assertAiEntitlement(user: JwtPayload) {
    const subscription = await this.prisma.tenantSubscription.findUnique({ where: { organizationId: user.orgId! }, include: { plan: { select: { entitlements: true } } } });
    if (!subscription) return;
    const plan = subscription.plan.entitlements && typeof subscription.plan.entitlements === 'object' && !Array.isArray(subscription.plan.entitlements) ? subscription.plan.entitlements as Record<string, unknown> : {};
    const snapshot = subscription.entitlements && typeof subscription.entitlements === 'object' && !Array.isArray(subscription.entitlements) ? subscription.entitlements as Record<string, unknown> : {};
    const enabled = snapshot.aiChatbot ?? plan.aiChatbot;
    const modules = isStringArray(snapshot.modules) ? snapshot.modules : isStringArray(plan.modules) ? plan.modules : [];
    if (enabled === false || (enabled !== true && modules.length > 0 && !modules.includes('ai-reporting'))) throw new ForbiddenException({ code: 'PLAN_FEATURE_UNAVAILABLE', feature: 'ai-reporting', message: 'Eli is available on eligible Enterprise plans.' });
  }

  private rateLimit(userId: string) {
    const now = Date.now(); const windowStart = now - 60_000;
    const recent = (this.requests.get(userId) ?? []).filter((timestamp) => timestamp > windowStart);
    if (recent.length >= 20) throw new HttpException({ code: 'AI_RATE_LIMITED', message: 'The assistant is rate limiting requests. Wait briefly, then retry.' }, 429);
    recent.push(now); this.requests.set(userId, recent);
  }

  private async assertCapabilityEntitlement(user: JwtPayload, category: string) {
    const moduleKey: Record<string, string> = {
      employees: 'employees', attendance: 'attendance', leave: 'leave', payroll: 'payroll',
      recruitment: 'recruitment', documents: 'documents', training: 'training-development',
      helpdesk: 'employee-helpdesk', assets: 'asset-management',
    };
    const requiredModule = moduleKey[category];
    if (!requiredModule || !user.orgId) return;
    const subscription = await this.prisma.tenantSubscription.findUnique({
      where: { organizationId: user.orgId },
      include: { plan: { select: { entitlements: true } } },
    });
    // Preserve the same transition behavior as the subscription guard for legacy tenants.
    if (!subscription) return;
    const catalog = subscription.plan.entitlements && typeof subscription.plan.entitlements === 'object' && !Array.isArray(subscription.plan.entitlements)
      ? subscription.plan.entitlements as Record<string, unknown> : {};
    const snapshot = subscription.entitlements && typeof subscription.entitlements === 'object' && !Array.isArray(subscription.entitlements)
      ? subscription.entitlements as Record<string, unknown> : {};
    const effective = { ...catalog, ...snapshot };
    const modules = isStringArray(snapshot.modules)
      ? snapshot.modules
      : isStringArray(catalog.modules) ? catalog.modules : [];
    const definition = PLAN_MODULES.find(({ key }) => key === requiredModule);
    const moduleEnabled = Boolean(definition && modules.some((value) =>
      value === definition.key || definition.aliases.some((alias) => alias === value),
    ));
    const flag: Record<string, string> = {
      'training-development': 'trainingDevelopment', 'employee-helpdesk': 'employeeHelpdesk', 'asset-management': 'assetManagement',
    };
    const featureFlag = flag[requiredModule];
    const featureEnabled = featureFlag ? effective[featureFlag] : undefined;
    if (featureEnabled === false || (!moduleEnabled && featureEnabled !== true)) {
      throw new ForbiddenException({ code: 'PLAN_FEATURE_UNAVAILABLE', feature: requiredModule, message: `${requiredModule} is not included in the organization plan.` });
    }
  }

  private async assertMonthlyAiQuota(user: JwtPayload) {
    const subscription = await this.prisma.tenantSubscription.findUnique({ where: { organizationId: user.orgId! }, include: { plan: { select: { entitlements: true } } } });
    const plan = subscription?.plan.entitlements && typeof subscription.plan.entitlements === 'object' && !Array.isArray(subscription.plan.entitlements) ? subscription.plan.entitlements as Record<string, unknown> : {};
    const snapshot = subscription?.entitlements && typeof subscription.entitlements === 'object' && !Array.isArray(subscription.entitlements) ? subscription.entitlements as Record<string, unknown> : {};
    const quota = snapshot.aiMonthlyTokenLimit ?? plan.aiMonthlyTokenLimit;
    if (typeof quota !== 'number' || !Number.isSafeInteger(quota) || quota <= 0) return;
    const start = new Date(); start.setUTCDate(1); start.setUTCHours(0, 0, 0, 0);
    const rows = await this.prisma.$queryRaw<Array<{ tokens: bigint | number | null }>>`SELECT COALESCE(SUM("totalTokens"), 0) AS "tokens" FROM "AiUsageEvent" WHERE "organizationId" = ${user.orgId!} AND "createdAt" >= ${start}`;
    const used = Number(rows[0]?.tokens ?? 0);
    if (used >= quota) throw new HttpException({ code: 'AI_TOKEN_QUOTA_EXCEEDED', message: 'Your organization has reached its monthly AI usage limit. Contact your administrator.' }, 429);
  }

  private assertCapabilityPermission(user: JwtPayload, category: string) {
    const employeePermissions: Record<string, string[]> = {
      employees: ['employees.view'], attendance: ['attendance.view'], leave: ['leave.view'],
      documents: ['documents.self'], training: ['training.self'], helpdesk: ['helpdesk.self'], assets: ['assets.self'],
    };
    const managerPermissions: Record<string, string[]> = {
      employees: ['employees.view'], attendance: ['attendance.view'], leave: ['leave.view'], payroll: ['payroll.view'],
      recruitment: ['recruitment.view.dashboard', 'recruitment.view.job-openings'], documents: ['documents.view'],
      training: ['training.manage'], helpdesk: ['helpdesk.manage'], assets: ['assets.manage'],
    };
    const required = user.role === 'employee' ? employeePermissions[category] : managerPermissions[category];
    if (!required) {
      if (category === 'recruitment' && user.role === 'employee') {
        throw new ForbiddenException({ code: 'AI_INSUFFICIENT_PERMISSION', message: 'Recruitment summaries are not available to employee accounts.' });
      }
      return;
    }
    if (!required.some((permission) => user.permissions.includes(permission))) {
      throw new ForbiddenException({ code: 'AI_INSUFFICIENT_PERMISSION', message: `Your role does not have permission to use the ${category} AI capability.` });
    }
  }

  private secret() {
    const secret = process.env.JWT_SECRET;
    if (!secret || secret.length < 32) throw new Error('JWT_SECRET must be configured with at least 32 characters before signing AI actions.');
    return secret;
  }

  private encryptionKey() {
    const value = process.env.FILE_STORAGE_ENCRYPTION_KEY?.trim();
    if (!value || !/^[a-f0-9]{64}$/i.test(value)) throw new ServiceUnavailableException({ code: 'AI_CREDENTIAL_ENCRYPTION_NOT_CONFIGURED', message: 'Secure AI credential storage is not configured. Ask an administrator to configure FILE_STORAGE_ENCRYPTION_KEY on the API server.' });
    return Buffer.from(value, 'hex');
  }
  private encryptCredential(value: string) {
    const iv = randomBytes(12); const cipher = createCipheriv('aes-256-gcm', this.encryptionKey(), iv);
    const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    return `${iv.toString('base64')}.${cipher.getAuthTag().toString('base64')}.${ciphertext.toString('base64')}`;
  }
  private decryptCredential(value: string) {
    const [ivText, tagText, bodyText] = value.split('.');
    const decipher = createDecipheriv('aes-256-gcm', this.encryptionKey(), Buffer.from(ivText!, 'base64')); decipher.setAuthTag(Buffer.from(tagText!, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(bodyText!, 'base64')), decipher.final()]).toString('utf8');
  }
  private assertAiAdmin(user: JwtPayload) {
    if (!user.orgId || !['org_admin', 'hr_manager'].includes(user.role ?? '')) throw new ForbiddenException('AI settings are available only to HR and organization administrators');
  }
  private validateCustomProviderEndpoint(endpoint: string) {
    let url: URL;
    try { url = new URL(endpoint); } catch { throw new BadRequestException('AI_PROVIDER_ENDPOINT_INVALID'); }
    if (url.protocol !== 'https:' || url.username || url.password || !url.hostname || isIP(url.hostname) ||
      url.hostname === 'localhost' || url.hostname.endsWith('.localhost') || url.hostname.endsWith('.local')) {
      throw new BadRequestException('AI_PROVIDER_ENDPOINT_INVALID');
    }
    return url.toString().replace(/\/$/, '');
  }
  private async organizationSettings(orgId: string) {
    const org = await this.prisma.organization.findFirst({ where: { id: orgId, deletedAt: null }, select: { settings: true } });
    return org?.settings && typeof org.settings === 'object' && !Array.isArray(org.settings) ? org.settings as Record<string, unknown> : {};
  }
  private configuredPackages() {
    try {
      const rows = JSON.parse(process.env.AI_TOKEN_PACKAGES_JSON ?? '[]') as unknown;
      if (!Array.isArray(rows)) return [];
      return rows.filter((value): value is { key: string; name: string; tokens: number; amountMinor: number; currency: string } => {
        if (!value || typeof value !== 'object') return false;
        const row = value as Record<string, unknown>;
        return typeof row.key === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(row.key) && typeof row.name === 'string' && row.name.trim().length > 0 &&
          Number.isSafeInteger(row.tokens) && Number(row.tokens) > 0 && Number.isSafeInteger(row.amountMinor) && Number(row.amountMinor) > 0 &&
          row.currency === 'INR';
      }).map((row) => ({ ...row, name: row.name.trim() }));
    } catch { return []; }
  }
  async aiSettings(user: JwtPayload) {
    this.assertAiAdmin(user);
    const settings = await this.organizationSettings(user.orgId!); const config = settings.aiConfiguration as Record<string, unknown> | undefined;
    const provider = config?.provider === 'gemini' ? 'gemini' : 'openai-compatible';
    const byokConfigured = Boolean(config?.model && config?.encryptedApiKey && (provider === 'gemini' || config.endpoint));
    return { configured: config?.billingMode === 'PEOPLE_PILOT_TOKENS' || byokConfigured, mode: config?.billingMode === 'PEOPLE_PILOT_TOKENS' ? 'PEOPLE_PILOT_TOKENS' : byokConfigured ? 'BYOK' : null, endpoint: typeof config?.endpoint === 'string' ? config.endpoint : null, model: typeof config?.model === 'string' ? config.model : null, apiKeyConfigured: Boolean(config?.encryptedApiKey), provider, usage: await this.usageSummary(user), tokenBalance: await this.tokenBalance(user.orgId!) };
  }
  async saveAiSettings(user: JwtPayload, dto: AiSettingsDto) {
    this.assertAiAdmin(user); await this.assertAiEntitlement(user); const settings = await this.organizationSettings(user.orgId!);
    const provider = dto.provider ?? 'gemini';
    if (provider === 'openai-compatible' && !dto.endpoint) throw new BadRequestException('AI_PROVIDER_ENDPOINT_REQUIRED');
    if (provider === 'gemini' && dto.endpoint) throw new BadRequestException('GEMINI_ENDPOINT_IS_SERVER_CONFIGURED');
    if (!dto.model?.trim()) throw new BadRequestException({ code: 'AI_PROVIDER_MODEL_REQUIRED', message: 'Select a Gemini model or enter an OpenAI-compatible model.' });
    const endpoint = dto.endpoint ? this.validateCustomProviderEndpoint(dto.endpoint.trim()) : undefined;
    const current = settings.aiConfiguration && typeof settings.aiConfiguration === 'object' && !Array.isArray(settings.aiConfiguration)
      ? settings.aiConfiguration as Record<string, unknown> : undefined;
    const submittedApiKey = dto.apiKey?.trim();
    const canReuseKey = typeof current?.encryptedApiKey === 'string' && current.provider === provider;
    if (!submittedApiKey && !canReuseKey) throw new BadRequestException({ code: 'AI_PROVIDER_API_KEY_REQUIRED', message: 'Enter an API key to configure this provider.' });
    const encryptedApiKey = submittedApiKey ? this.encryptCredential(submittedApiKey) : current!.encryptedApiKey as string;
    const apiKey = submittedApiKey ?? this.decryptCredential(current!.encryptedApiKey as string);
    const verification = await this.provider.testConnection({ provider, ...(endpoint ? { endpoint } : {}), apiKey, model: dto.model.trim() });
    if (!verification.success) throw new BadRequestException({ code: 'AI_PROVIDER_CONNECTION_FAILED', message: 'The provider connection could not be verified. Nothing was saved.' });
    const config = { billingMode: 'BYOK', provider, ...(endpoint ? { endpoint } : {}), model: dto.model.trim(), encryptedApiKey };
    await this.prisma.$transaction(async (tx) => {
      await tx.organization.update({ where: { id: user.orgId! }, data: { settings: { ...settings, aiConfiguration: config } as Prisma.InputJsonValue } });
      await tx.auditLog.create({ data: { organizationId: user.orgId!, userId: user.sub, action: 'ai.configuration.update', entityType: 'Organization', entityId: user.orgId!, newValues: { provider, endpoint: config.endpoint ?? null, model: config.model, apiKeyConfigured: true } } });
    });
    return { configured: true, mode: 'BYOK', provider, endpoint: config.endpoint ?? null, model: config.model, apiKeyConfigured: true, connectionVerified: true, verification };
  }
  async testAiSettings(user: JwtPayload, dto: AiSettingsTestDto) {
    this.assertAiAdmin(user); await this.assertAiEntitlement(user);
    const provider = dto.provider ?? 'gemini';
    if (provider === 'openai-compatible' && !dto.endpoint) throw new BadRequestException('AI_PROVIDER_ENDPOINT_REQUIRED');
    const endpoint = dto.endpoint ? this.validateCustomProviderEndpoint(dto.endpoint.trim()) : undefined;
    const settings = await this.organizationSettings(user.orgId!);
    const current = settings.aiConfiguration && typeof settings.aiConfiguration === 'object' && !Array.isArray(settings.aiConfiguration)
      ? settings.aiConfiguration as Record<string, unknown> : undefined;
    const submittedApiKey = dto.apiKey?.trim();
    const canReuseKey = typeof current?.encryptedApiKey === 'string' && current.provider === provider;
    if (!submittedApiKey && !canReuseKey) throw new BadRequestException({ code: 'AI_PROVIDER_API_KEY_REQUIRED', message: 'Enter an API key to test this provider.' });
    const apiKey = submittedApiKey ?? this.decryptCredential(current!.encryptedApiKey as string);
    const result = await this.provider.testConnection({ provider, ...(endpoint ? { endpoint } : {}), apiKey, model: dto.model });
    return { success: true, connected: true, provider: result.provider, model: result.model, latencyMs: result.latencyMs, message: result.message };
  }

  async availableModels(user: JwtPayload, input: { provider?: string; apiKey?: string }) {
    this.assertAiAdmin(user); await this.assertAiEntitlement(user);
    const provider = input.provider ?? 'gemini';
    if (provider !== 'gemini') throw new BadRequestException('AI_MODEL_DISCOVERY_UNAVAILABLE_FOR_PROVIDER');
    const submittedApiKey = input.apiKey?.trim();
    const settings = await this.organizationSettings(user.orgId!);
    const current = settings.aiConfiguration && typeof settings.aiConfiguration === 'object' && !Array.isArray(settings.aiConfiguration)
      ? settings.aiConfiguration as Record<string, unknown> : undefined;
    const canReuseKey = typeof current?.encryptedApiKey === 'string' && current.provider === 'gemini';
    if (!submittedApiKey && !canReuseKey) throw new BadRequestException({ code: 'AI_PROVIDER_API_KEY_REQUIRED', message: 'Enter an API key to load Gemini models.' });
    const apiKey = submittedApiKey ?? this.decryptCredential(current!.encryptedApiKey as string);
    return { models: await this.provider.geminiModels(apiKey) };
  }

  async selectAiMode(user: JwtPayload, mode: 'BYOK' | 'PEOPLE_PILOT_TOKENS') {
    this.assertAiAdmin(user); await this.assertAiEntitlement(user);
    const settings = await this.organizationSettings(user.orgId!);
    const current = settings.aiConfiguration as Record<string, unknown> | undefined;
    if (mode === 'BYOK' && !(current?.encryptedApiKey && current?.model && (current.provider === 'gemini' || current.endpoint))) throw new BadRequestException('AI_PROVIDER_CONFIGURATION_REQUIRED');
    if (mode === 'PEOPLE_PILOT_TOKENS' && !this.provider.isConfigured()) throw new ServiceUnavailableException({ code: 'AI_PLATFORM_PROVIDER_NOT_CONFIGURED', message: 'People Pilot AI tokens are not available until the platform AI provider is configured.' });
    await this.prisma.organization.update({ where: { id: user.orgId! }, data: { settings: { ...settings, aiConfiguration: { ...current, billingMode: mode } } as Prisma.InputJsonValue } });
    await this.prisma.auditLog.create({ data: { organizationId: user.orgId!, userId: user.sub, action: 'ai.billing_mode.update', entityType: 'Organization', entityId: user.orgId!, newValues: { mode } } });
    return { configured: true, mode };
  }

  async clearAiSettings(user: JwtPayload) {
    this.assertAiAdmin(user); const settings = await this.organizationSettings(user.orgId!);
    const remaining = Object.fromEntries(Object.entries(settings).filter(([key]) => key !== 'aiConfiguration'));
    await this.prisma.$transaction(async (tx) => {
      await tx.organization.update({ where: { id: user.orgId! }, data: { settings: remaining as Prisma.InputJsonValue } });
      await tx.auditLog.create({ data: { organizationId: user.orgId!, userId: user.sub, action: 'ai.configuration.clear', entityType: 'Organization', entityId: user.orgId!, newValues: { cleared: true } } });
    });
    return { configured: false };
  }

  private async tokenBalance(organizationId: string) {
    const rows = await this.prisma.$queryRaw<Array<{ balance: number }>>`SELECT GREATEST("balance" - "reservedTokens", 0) AS "balance" FROM "AiTokenWallet" WHERE "organizationId" = ${organizationId}`;
    return rows[0]?.balance ?? 0;
  }

  private async reserveTokens(organizationId: string, amount: number) {
    const rows = await this.prisma.$executeRaw`UPDATE "AiTokenWallet" SET "reservedTokens" = "reservedTokens" + ${amount}, "updatedAt" = NOW() WHERE "organizationId" = ${organizationId} AND "balance" - "reservedTokens" >= ${amount}`;
    if (rows !== 1) throw new HttpException({ code: 'AI_TOKENS_INSUFFICIENT', message: 'Your organization does not have enough Eli tokens for this request. Contact an HR manager or organization administrator.' }, 402);
  }

  private async releaseTokens(organizationId: string, amount: number) {
    await this.prisma.$executeRaw`UPDATE "AiTokenWallet" SET "reservedTokens" = GREATEST("reservedTokens" - ${amount}, 0), "updatedAt" = NOW() WHERE "organizationId" = ${organizationId}`;
  }

  async tokenOverview(user: JwtPayload) {
    this.assertAiAdmin(user); await this.assertAiEntitlement(user);
    const [balance, transactions] = await Promise.all([
      this.tokenBalance(user.orgId!),
      this.prisma.$queryRaw<Array<{ kind: string; amount: number; balanceAfter: number; provider: string | null; model: string | null; totalTokens: number; createdAt: Date }>>`SELECT "kind", "amount", "balanceAfter", "provider", "model", "totalTokens", "createdAt" FROM "AiTokenTransaction" WHERE "organizationId" = ${user.orgId!} ORDER BY "createdAt" DESC LIMIT 50`,
    ]);
    return { balance, transactions, usage: await this.usageSummary(user) };
  }

  async tokenPackages(user: JwtPayload) {
    this.assertAiAdmin(user); await this.assertAiEntitlement(user);
    const providerReady = await this.commerce?.isAiTokenPaymentReady() === true;
    const platformAiReady = this.provider.isConfigured();
    const packages = this.configuredPackages();
    return { available: providerReady && platformAiReady && packages.length > 0, reason: !packages.length ? 'AI_TOKEN_PACKAGES_NOT_CONFIGURED' : !providerReady ? 'AI_TOKEN_PAYMENT_NOT_CONFIGURED' : !platformAiReady ? 'AI_PLATFORM_PROVIDER_NOT_CONFIGURED' : null, packages: providerReady && platformAiReady ? packages : [] };
  }

  async purchaseTokens(user: JwtPayload, input: { packageKey: string; idempotencyKey: string }) {
    this.assertAiAdmin(user); await this.assertAiEntitlement(user);
    if (!this.commerce) throw new ServiceUnavailableException('AI_TOKEN_PAYMENT_UNAVAILABLE');
    const item = this.configuredPackages().find((entry) => entry.key === input.packageKey);
    if (!item) throw new BadRequestException('AI_TOKEN_PACKAGE_UNAVAILABLE');
    if (!this.commerce.isAiTokenPaymentReady()) throw new ServiceUnavailableException('AI_TOKEN_PAYMENT_NOT_CONFIGURED');
    const idempotencyKey = `ai-token:${user.orgId}:${createHmac('sha256', this.secret()).update(input.idempotencyKey).digest('hex')}`;
    type Purchase = { id: string; packageKey: string; organizationId: string; status: string; amountMinor: number; currency: string; tokens: number };
    let purchase = (await this.prisma.$queryRaw<Purchase[]>`SELECT "id", "packageKey", "organizationId", "status", "amountMinor", "currency", "tokens" FROM "AiTokenPurchase" WHERE "idempotencyKey" = ${idempotencyKey} LIMIT 1`)[0] ?? null;
    if (purchase && (purchase.packageKey !== item.key || purchase.organizationId !== user.orgId)) throw new BadRequestException('IDEMPOTENCY_KEY_REUSED');
    if (!purchase) {
      const id = randomUUID();
      await this.prisma.$executeRaw`INSERT INTO "AiTokenPurchase" ("id", "organizationId", "userId", "packageKey", "tokens", "amountMinor", "currency", "idempotencyKey", "status", "createdAt") VALUES (${id}, ${user.orgId!}, ${user.sub}, ${item.key}, ${item.tokens}, ${item.amountMinor}, ${item.currency}, ${idempotencyKey}, 'PENDING', NOW()) ON CONFLICT ("idempotencyKey") DO NOTHING`;
      purchase = (await this.prisma.$queryRaw<Purchase[]>`SELECT "id", "packageKey", "organizationId", "status", "amountMinor", "currency", "tokens" FROM "AiTokenPurchase" WHERE "idempotencyKey" = ${idempotencyKey} LIMIT 1`)[0] ?? null;
      if (!purchase) throw new ServiceUnavailableException('AI_TOKEN_PURCHASE_CREATE_FAILED');
    }
    if (purchase.status !== 'PENDING') throw new BadRequestException('AI_TOKEN_PURCHASE_NOT_PAYABLE');
    const organization = await this.prisma.organization.findFirst({ where: { id: user.orgId!, deletedAt: null }, select: { name: true } });
    const actor = await this.prisma.user.findUnique({ where: { id: user.sub }, select: { firstName: true, lastName: true, email: true } });
    if (!organization || !actor) throw new ForbiddenException('Organization or user was not found');
    try {
      const payment = await this.commerce.createAiTokenPurchasePayment({ purchaseId: purchase.id, amountMinor: purchase.amountMinor, currency: purchase.currency, organizationName: organization.name, ownerName: `${actor.firstName} ${actor.lastName}`, ownerEmail: actor.email });
      return { purchaseId: purchase.id, ...payment };
    } catch (error) {
      if (error instanceof BadRequestException || error instanceof ServiceUnavailableException) throw error;
      throw new ServiceUnavailableException('AI_TOKEN_PAYMENT_UNAVAILABLE');
    }
  }

  private sign(action: Action, user: JwtPayload) {
    const body = Buffer.from(JSON.stringify({ action, sub: user.sub, orgId: user.orgId })).toString('base64url');
    const signature = createHmac('sha256', this.secret()).update(body).digest('base64url');
    return `${body}.${signature}`;
  }

  private verify(token: string, action: Action, user: JwtPayload) {
    const [body, signature] = token.split('.');
    if (!body || !signature) throw new BadRequestException('Invalid confirmation token');
    const expected = createHmac('sha256', this.secret()).update(body).digest('base64url');
    if (signature.length !== expected.length || !timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) throw new BadRequestException('Invalid confirmation token');
    let decoded: { action?: Action; sub?: string; orgId?: string | null };
    try { decoded = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as typeof decoded; } catch { throw new BadRequestException('Invalid confirmation token'); }
    if (decoded.sub !== user.sub || decoded.orgId !== user.orgId || JSON.stringify(decoded.action) !== JSON.stringify(action)) throw new BadRequestException('Confirmation does not match this request');
  }

  private async employee(user: JwtPayload) {
    const employee = await this.prisma.employeeProfile.findFirst({ where: { userId: user.sub, organizationId: user.orgId!, deletedAt: null }, select: { id: true, employeeId: true, employmentStatus: true, employmentType: true, hireDate: true, user: { select: { timeZone: true } } } });
    if (!employee) throw new ForbiddenException('Active employee profile not found');
    return employee;
  }

  private localDate(timeZone: string) { return new Intl.DateTimeFormat('en-CA', { timeZone: timeZone || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); }
  private dateLabel(value: Date | null) { return value ? value.toISOString() : null; }
  private decimal(value: unknown) { return value && typeof value === 'object' && 'toString' in value ? String(value) : value; }

  private query<T>(db: PrismaService, sql: Prisma.Sql) {
    return db.$queryRaw<T[]>(sql);
  }

  private isManager(user: JwtPayload) { return user.role === 'hr_manager' || user.role === 'org_admin'; }

  private async managerIdentity(user: JwtPayload) {
    const manager = await this.prisma.user.findUnique({ where: { id: user.sub }, select: { timeZone: true } });
    return { user: { timeZone: manager?.timeZone ?? 'UTC' } };
  }

  private async managerTarget(user: JwtPayload, question: string) {
    const orgId = user.orgId!;
    const profiles = await this.query<{ id: string; employeeId: string; firstName: string; lastName: string }>(this.prisma, Prisma.sql`SELECT ep."id", ep."employeeId", u."firstName", u."lastName" FROM "EmployeeProfile" ep JOIN "User" u ON u."id" = ep."userId" WHERE ep."organizationId" = ${orgId} AND ep."deletedAt" IS NULL AND u."isActive" = TRUE`);
    const normalized = question.toLowerCase();
    const matches = profiles.filter((profile) => normalized.includes(profile.employeeId.toLowerCase()) || normalized.includes(`${profile.firstName} ${profile.lastName}`.toLowerCase()));
    const explicitId = /\b[A-Z]{2,}[A-Z0-9-]*\d[A-Z0-9-]*\b/i.test(question);
    if (matches.length > 1) throw new BadRequestException('Please specify an unambiguous employee ID or full name.');
    if (explicitId && matches.length === 0) throw new NotFoundException('No employee in your organization matched that employee ID.');
    return matches[0] ?? null;
  }

  private async managerContext(user: JwtPayload, question: string, category: string, retrievedAt: string, dateFilter?: string): Promise<AiContext> {
    const orgId = user.orgId!;
    const target = ['attendance', 'leave', 'payroll', 'documents', 'training', 'helpdesk', 'assets'].includes(category) ? await this.managerTarget(user, question) : null;
    const targetFilter = target ? Prisma.sql`AND ep."id" = ${target.id}` : Prisma.empty;
    if (category === 'employees') {
      const [totalEmployees, activeEmployees] = await Promise.all([
        this.prisma.employeeProfile.count({ where: { organizationId: orgId, deletedAt: null } }),
        this.prisma.employeeProfile.count({ where: { organizationId: orgId, deletedAt: null, employmentStatus: 'ACTIVE' } }),
      ]);
      return { category, question, retrievedAt, data: { totalEmployees, activeEmployees } };
    }
    if (category === 'recruitment') {
      const [openPositions, activeCandidates, applications] = await Promise.all([
        this.prisma.jobOpening.count({ where: { organizationId: orgId, isArchived: false, isPublished: true } }),
        this.prisma.candidate.count({ where: { organizationId: orgId, deletedAt: null, isActive: true } }),
        this.prisma.jobApplication.groupBy({ by: ['stage'], where: { organizationId: orgId }, _count: { _all: true } }),
      ]);
      return { category, question, retrievedAt, data: { openPositions, activeCandidates, applicationsByStage: applications.map((row) => ({ stage: row.stage, count: row._count._all })) } };
    }
    if (category === 'attendance') {
      if (!target) {
        const timezone = (await this.managerIdentity(user)).user.timeZone;
        const today = dateFilter && /^\d{4}-\d{2}-\d{2}$/.test(dateFilter) ? dateFilter : this.localDate(timezone);
        const counts = await this.query<{ status: string; count: bigint }>(this.prisma, Prisma.sql`SELECT ar."status", COUNT(*) AS "count" FROM "AttendanceRecord" ar WHERE ar."organizationId" = ${orgId} AND ar."date"::date = ${today}::date GROUP BY ar."status" ORDER BY ar."status"`);
        return { category, question, retrievedAt, freshness: today, data: { attendanceByStatus: counts.map((row) => ({ status: row.status, count: Number(row.count) })) } };
      }
      const rows = await this.query(this.prisma, Prisma.sql`SELECT ep."employeeId", u."firstName", u."lastName", ar."date", ar."status", ar."lateMinutes", ar."checkInAt", ar."checkOutAt" FROM "AttendanceRecord" ar JOIN "EmployeeProfile" ep ON ep."id" = ar."employeeProfileId" AND ep."organizationId" = ar."organizationId" JOIN "User" u ON u."id" = ep."userId" WHERE ar."organizationId" = ${orgId} ${targetFilter} ORDER BY ar."date" DESC LIMIT 200`);
      return { category, question, retrievedAt, data: rows.map((row: any) => ({ employeeId: row.employeeId, employee: `${row.firstName} ${row.lastName}`, date: row.date, status: row.status, lateMinutes: row.lateMinutes, checkInAt: this.dateLabel(row.checkInAt), checkOutAt: this.dateLabel(row.checkOutAt) })) };
    }
    if (category === 'leave') {
      if (!target) {
        const today = this.localDate((await this.managerIdentity(user)).user.timeZone);
        const counts = await this.query<{ employeesOnLeave: bigint; pendingRequests: bigint }>(this.prisma, Prisma.sql`SELECT COUNT(DISTINCT la."employeeProfileId") FILTER (WHERE la."status" = 'APPROVED' AND la."startDate"::date <= ${today}::date AND la."endDate"::date >= ${today}::date) AS "employeesOnLeave", COUNT(*) FILTER (WHERE la."status" = 'PENDING') AS "pendingRequests" FROM "LeaveApplication" la WHERE la."organizationId" = ${orgId}`);
        const summary = { employeesOnLeave: Number(counts[0]?.employeesOnLeave ?? 0), pendingRequests: Number(counts[0]?.pendingRequests ?? 0) };
        if (!/pending/.test(question.toLowerCase()) || !/show|list|which|who/.test(question.toLowerCase())) return { category, question, retrievedAt, freshness: today, data: summary };
        const pending = await this.query<{ employeeId: string; employee: string; leaveType: string; startDate: Date; endDate: Date; daysRequested: unknown; submittedAt: Date }>(this.prisma, Prisma.sql`SELECT ep."employeeId", CONCAT(u."firstName", ' ', u."lastName") AS "employee", lt."name" AS "leaveType", la."startDate", la."endDate", la."daysRequested", la."submittedAt" FROM "LeaveApplication" la JOIN "EmployeeProfile" ep ON ep."id" = la."employeeProfileId" AND ep."organizationId" = la."organizationId" JOIN "User" u ON u."id" = ep."userId" JOIN "LeaveType" lt ON lt."id" = la."leaveTypeId" AND lt."organizationId" = la."organizationId" WHERE la."organizationId" = ${orgId} AND la."status" = 'PENDING' ORDER BY la."submittedAt" ASC LIMIT 50`);
        return { category, question, retrievedAt, data: { ...summary, requests: pending.map((row) => ({ ...row, daysRequested: this.decimal(row.daysRequested) })) } };
      }
      const rows = await this.query(this.prisma, Prisma.sql`SELECT ep."employeeId", u."firstName", u."lastName", lt."name" AS "leaveType", la."startDate", la."endDate", la."daysRequested", la."status", la."submittedAt" FROM "LeaveApplication" la JOIN "EmployeeProfile" ep ON ep."id" = la."employeeProfileId" AND ep."organizationId" = la."organizationId" JOIN "User" u ON u."id" = ep."userId" JOIN "LeaveType" lt ON lt."id" = la."leaveTypeId" AND lt."organizationId" = la."organizationId" WHERE la."organizationId" = ${orgId} ${targetFilter} ORDER BY la."submittedAt" DESC LIMIT 200`);
      return { category, question, retrievedAt, data: rows.map((row: any) => ({ employeeId: row.employeeId, employee: `${row.firstName} ${row.lastName}`, leaveType: row.leaveType, startDate: row.startDate, endDate: row.endDate, daysRequested: this.decimal(row.daysRequested), status: row.status, submittedAt: row.submittedAt })) };
    }
    if (category === 'payroll') {
      if (!target) {
        const now = new Date(); const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)); const nextMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
        const periods = await this.query<{ startDate: Date; endDate: Date; status: string; employeeCount: bigint }>(this.prisma, Prisma.sql`SELECT pp."startDate", pp."endDate", pp."status", COUNT(pr."id") AS "employeeCount" FROM "PayrollPeriod" pp LEFT JOIN "PayrollRecord" pr ON pr."payrollPeriodId" = pp."id" AND pr."organizationId" = pp."organizationId" WHERE pp."organizationId" = ${orgId} AND pp."startDate" < ${nextMonth} AND pp."endDate" >= ${monthStart} GROUP BY pp."id" ORDER BY pp."startDate" DESC`);
        return { category, question, retrievedAt, data: { periods: periods.map((row) => ({ startDate: row.startDate, endDate: row.endDate, status: row.status, employeeCount: Number(row.employeeCount) })) } };
      }
      const rows = await this.query(this.prisma, Prisma.sql`SELECT ep."employeeId", u."firstName", u."lastName", pp."startDate", pp."endDate", pr."currency", pr."monthlyBaseSalary", pr."basePay", pr."grossEarnings", pr."totalDeductions", pr."netPay", pr."unpaidDays" FROM "PayrollRecord" pr JOIN "EmployeeProfile" ep ON ep."id" = pr."employeeProfileId" AND ep."organizationId" = pr."organizationId" JOIN "User" u ON u."id" = ep."userId" JOIN "PayrollPeriod" pp ON pp."id" = pr."payrollPeriodId" AND pp."organizationId" = pr."organizationId" WHERE pr."organizationId" = ${orgId} ${targetFilter} ORDER BY pp."startDate" DESC LIMIT 200`);
      return { category, question, retrievedAt, data: rows.map((row: any) => ({ employeeId: row.employeeId, employee: `${row.firstName} ${row.lastName}`, payrollPeriod: { startDate: row.startDate, endDate: row.endDate }, currency: row.currency, monthlyBaseSalary: this.decimal(row.monthlyBaseSalary), basePay: this.decimal(row.basePay), grossEarnings: this.decimal(row.grossEarnings), totalDeductions: this.decimal(row.totalDeductions), netPay: this.decimal(row.netPay), unpaidDays: this.decimal(row.unpaidDays) })) };
    }
    if (category === 'documents') {
      const rows = await this.query(this.prisma, Prisma.sql`SELECT ep."employeeId", u."firstName", u."lastName", dt."name" AS "document", dt."key", dt."isSensitive", ed."currentVersionNumber", ed."updatedAt" FROM "EmployeeDocument" ed JOIN "EmployeeProfile" ep ON ep."id" = ed."employeeProfileId" AND ep."organizationId" = ed."organizationId" JOIN "User" u ON u."id" = ep."userId" JOIN "DocumentType" dt ON dt."id" = ed."documentTypeId" AND dt."organizationId" = ed."organizationId" WHERE ed."organizationId" = ${orgId} ${targetFilter} ORDER BY ed."updatedAt" DESC LIMIT 200`);
      return { category, question, retrievedAt, data: rows.map((row: any) => ({ employeeId: row.employeeId, employee: `${row.firstName} ${row.lastName}`, document: row.document, key: row.key, sensitive: row.isSensitive, uploaded: row.currentVersionNumber > 0, updatedAt: row.updatedAt })) };
    }
    if (category === 'training') {
      const rows = await this.query(this.prisma, Prisma.sql`SELECT ep."employeeId", u."firstName", u."lastName", p."title", e."status", e."startedAt", e."completedAt" FROM "TrainingEnrollment" e JOIN "EmployeeProfile" ep ON ep."id" = e."employeeProfileId" AND ep."organizationId" = e."organizationId" JOIN "User" u ON u."id" = ep."userId" JOIN "TrainingProgram" p ON p."id" = e."programId" AND p."organizationId" = e."organizationId" WHERE e."organizationId" = ${orgId} ${targetFilter} ORDER BY e."updatedAt" DESC LIMIT 200`);
      return { category, question, retrievedAt, data: rows };
    }
    if (category === 'helpdesk') {
      const rows = await this.query(this.prisma, Prisma.sql`SELECT ep."employeeId", u."firstName", u."lastName", t."category", t."subject", t."priority", t."status", t."createdAt", t."updatedAt" FROM "SupportTicket" t JOIN "EmployeeProfile" ep ON ep."id" = t."employeeProfileId" AND ep."organizationId" = t."organizationId" JOIN "User" u ON u."id" = ep."userId" WHERE t."organizationId" = ${orgId} ${targetFilter} ORDER BY t."updatedAt" DESC LIMIT 200`);
      return { category, question, retrievedAt, data: rows };
    }
    if (category === 'assets') {
      const rows = await this.query(this.prisma, Prisma.sql`SELECT ep."employeeId", u."firstName", u."lastName", a."name", a."tagNumber", a."status", a."condition", aa."assignedAt", aa."returnedAt", aa."status" AS "assignmentStatus" FROM "HrAssetAssignment" aa JOIN "HrAsset" a ON a."id" = aa."assetId" AND a."organizationId" = aa."organizationId" JOIN "EmployeeProfile" ep ON ep."id" = aa."employeeProfileId" AND ep."organizationId" = aa."organizationId" JOIN "User" u ON u."id" = ep."userId" WHERE aa."organizationId" = ${orgId} ${targetFilter} ORDER BY aa."assignedAt" DESC LIMIT 200`);
      return { category, question, retrievedAt, data: rows };
    }
    if (category === 'policies') {
      const organization = await this.prisma.organization.findUnique({ where: { id: orgId }, select: { name: true, settings: true } });
      const settings = organization?.settings && typeof organization.settings === 'object' && !Array.isArray(organization.settings) ? organization.settings as Record<string, unknown> : {};
      return { category, question, retrievedAt, data: { companyName: organization?.name, configuredPolicies: { attendance: settings.attendancePolicies === true, leave: settings.leavePolicies === true, holidayCalendar: settings.holidayCalendar === true, workSchedules: settings.workSchedules === true }, note: 'Only organization settings currently available in PeoplePilot are included; no policy text is configured here.' } };
    }
    return { category, question, retrievedAt, data: { message: 'No matching PeoplePilot data source is available for this request. Eli can help with information available to your account across enabled modules. Please specify the module or task you mean.' } };
  }

  private intent(question: string): string {
    const q = question.toLowerCase();
    if (/recruit|candidate|applicant|job opening|job pipeline|interview|hiring pipeline/.test(q)) return 'recruitment';
    if (/employee headcount|employee summary|workforce|headcount|employee count|employee status/.test(q)) return 'employees';
    if (/leave|vacation|holiday|time off/.test(q)) return 'leave';
    if (/payslip|pay slip|salary|pf|tds|tax|net pay|bonus|deduction/.test(q)) return 'payroll';
    if (/attendance|punch|clock|worked|absent|check.?in|check.?out/.test(q)) return 'attendance';
    if (/document|aadhaar|aadhar|resume|cv|uploaded|verification/.test(q)) return 'documents';
    if (/training|course|learning|certificate/.test(q)) return 'training';
    if (/ticket|helpdesk|support|hr replied|laptop problem/.test(q)) return 'helpdesk';
    if (/asset|laptop|equipment|serial number|return my/.test(q)) return 'assets';
    if (/policy|policies|working hours|work from home|late arrival|holiday/.test(q)) return 'policies';
    return 'general';
  }

  private async context(user: JwtPayload, question: string, input: EmployeeAiChatDto): Promise<AiContext> {
    const category = this.intent(question); const retrievedAt = new Date().toISOString();
    if (this.isManager(user)) return this.managerContext(user, question, category, retrievedAt, input.date);
    const employee = await this.employee(user);
    if (category === 'employees') return { category, question, retrievedAt, data: { scope: 'self', employmentStatus: employee.employmentStatus, employmentType: employee.employmentType, hireDate: employee.hireDate } };
    if (category === 'attendance') {
      const date = input.date && /^\d{4}-\d{2}-\d{2}$/.test(input.date) ? input.date : this.localDate(employee.user.timeZone); const result = await this.attendance.findAll(user, { page: 1, pageSize: 31, dateFrom: date, dateTo: date } as never);
      return { category, question, retrievedAt, freshness: date, data: result.data.map((row) => ({ date: row.date, checkInAt: this.dateLabel(row.checkInAt), checkOutAt: this.dateLabel(row.checkOutAt), status: row.status, lateMinutes: row.lateMinutes })) };
    }
    if (category === 'leave') {
      const [balances, applications] = await Promise.all([
        this.leave.listBalances(user, { page: 1, pageSize: 100 } as never),
        this.leave.listApplications(user, { page: 1, pageSize: 50 } as never),
      ]);
      return { category, question, retrievedAt, data: { balances: balances.data.map((row: any) => ({ leaveTypeId: row.leaveType?.id, leaveType: row.leaveType?.name, periodStart: row.periodStart, periodEnd: row.periodEnd, availableDays: this.decimal(row.availableDays), usedDays: this.decimal(row.usedDays), pendingDays: this.decimal(row.pendingDays) })), applications: applications.data.map((row: any) => ({ id: row.id, leaveType: row.leaveType?.name, startDate: row.startDate, endDate: row.endDate, daysRequested: this.decimal(row.daysRequested), status: row.status, submittedAt: row.submittedAt })) } };
    }
    if (category === 'payroll') {
      const rows = await this.payroll.findMyPayrollRecords(user);
      return { category, question, retrievedAt, data: rows.map((row: any) => ({ payrollPeriod: row.payrollPeriod, currency: row.currency, monthlyBaseSalary: this.decimal(row.monthlyBaseSalary), basePay: this.decimal(row.basePay), grossEarnings: this.decimal(row.grossEarnings), totalDeductions: this.decimal(row.totalDeductions), netPay: this.decimal(row.netPay), unpaidDays: this.decimal(row.unpaidDays), payslipDetailLevel: row.payslipDetailLevel })) };
    }
    if (category === 'documents') {
      const rows = await this.prisma.employeeDocument.findMany({ where: { organizationId: user.orgId!, employeeProfileId: employee.id }, select: { id: true, currentVersionNumber: true, updatedAt: true, documentType: { select: { name: true, key: true, isSensitive: true } }, versions: { orderBy: { version: 'desc' }, take: 1, select: { createdAt: true, status: true } } }, orderBy: { updatedAt: 'desc' } });
      return { category, question, retrievedAt, data: rows.map((row) => ({ document: row.documentType.name, key: row.documentType.key, uploaded: row.currentVersionNumber > 0, uploadedAt: row.versions[0]?.createdAt ?? null, verificationStatus: row.versions[0]?.status ?? null, rejectionReason: null })) };
    }
    if (category === 'training') return { category, question, retrievedAt, data: await this.experience.myTraining(user) };
    if (category === 'helpdesk') return { category, question, retrievedAt, data: await this.experience.myTickets(user) };
    if (category === 'assets') return { category, question, retrievedAt, data: await this.experience.myAssets(user) };
    if (category === 'policies') {
      const organization = await this.prisma.organization.findUnique({ where: { id: user.orgId! }, select: { name: true, settings: true } });
      const settings = organization?.settings && typeof organization.settings === 'object' && !Array.isArray(organization.settings) ? organization.settings as Record<string, unknown> : {};
      return { category, question, retrievedAt, data: { companyName: organization?.name, timezone: settings.timezone ?? employee.user.timeZone ?? 'UTC', configuredPolicies: { attendance: settings.attendancePolicies === true, leave: settings.leavePolicies === true, holidayCalendar: settings.holidayCalendar === true, workSchedules: settings.workSchedules === true }, note: 'Only organization settings currently available in PeoplePilot are included; no policy text is configured here.' } };
    }
    return { category, question, retrievedAt, data: { message: 'No matching PeoplePilot data source is available for this request. Eli can help with information available to your account across enabled modules, such as employees, attendance, leave, recruitment, payroll, tasks, reports, documents, vendors, assets, training, helpdesk, and organization settings. Tell me which area you mean.' } };
  }

  private action(question: string, contextData: any): Action | null {
    const q = question.toLowerCase();
    if (q.match(/(apply|request|take|book).*(leave|vacation|time off)/)) {
      const dates = [...q.matchAll(/\b(20\d{2}-\d{2}-\d{2})\b/g)].map((match) => match[1]);
      const balances = Array.isArray(contextData?.balances) ? contextData.balances : [];
      const requestedType = balances.find((row: any) => row.leaveType && q.includes(String(row.leaveType).toLowerCase()));
      const leaveType = requestedType ?? (balances.length === 1 ? balances[0] : null);
      if (dates.length >= 2 && leaveType?.leaveTypeId) return { kind: 'leave', payload: { leaveTypeId: leaveType.leaveTypeId, startDate: dates[0]!, endDate: dates[1]!, reason: question.trim() } };
    }
    if (q.match(/(create|open|raise|submit).*(ticket|helpdesk|support)/)) return { kind: 'ticket', payload: { category: /laptop|computer|software|it/.test(q) ? 'IT' : 'OTHER', subject: question.trim().slice(0, 160), description: question.trim(), priority: /urgent|critical/.test(q) ? 'HIGH' : 'NORMAL' } };
    if (q.match(/(return|give back|send back).*(laptop|asset|equipment)/)) {
      const asset = Array.isArray(contextData?.assets) && contextData.assets.length === 1 ? contextData.assets[0] : null;
      if (asset?.id) return { kind: 'asset-return', payload: { assetId: asset.id, assetName: asset.name, description: question.trim() } };
    }
    return null;
  }

  async chat(user: JwtPayload, input: EmployeeAiChatDto) {
    this.assertEmployee(user); this.rateLimit(user.sub);
    const question = input.question.trim();
    const category = this.intent(question);
    this.assertCapabilityPermission(user, category);
    await this.assertAiEntitlement(user);
    await this.assertCapabilityEntitlement(user, category);
    const context = await this.context(user, question, input); const action = this.action(question, context.data);
    if (action && input.confirmed !== true) return { answer: `I can prepare this ${action.kind === 'ticket' ? 'helpdesk ticket' : 'asset return request'} using your authenticated employee account. Please confirm before I submit it.`, action: { type: action.kind, summary: action.payload, confirmationToken: this.sign(action, user) }, retrievedAt: context.retrievedAt };
    if (action && input.confirmed === true) {
      if (!input.confirmationToken) throw new BadRequestException('A confirmation token is required');
      this.verify(input.confirmationToken, action, user);
      let result: unknown;
      if (action.kind === 'ticket') result = await this.experience.createTicket(user, action.payload as any);
      else if (action.kind === 'leave') result = await this.leave.createApplication(user, action.payload as any);
      else result = await this.experience.createAssetRequest(user, action.payload.assetId!, { requestType: 'RETURN', description: action.payload.description! } as any);
      await this.prisma.auditLog.create({ data: { userId: user.sub, organizationId: user.orgId!, action: `ai.${action.kind}.confirmed`, entityType: 'EmployeeAiAction', entityId: typeof result === 'object' && result && 'id' in result ? String((result as any).id) : action.payload.assetId!, newValues: { category: context.category } } });
      return { answer: `Confirmed. The ${action.kind === 'ticket' ? 'ticket' : action.kind === 'leave' ? 'leave application' : 'asset return request'} was submitted successfully.`, result, retrievedAt: new Date().toISOString() };
    }
    const orgSettings = await this.organizationSettings(user.orgId!);
    const config = orgSettings.aiConfiguration as { billingMode?: string; provider?: AiProviderKey; endpoint?: string; model?: string; encryptedApiKey?: string } | undefined;
    const billingMode = config?.billingMode ?? (config?.encryptedApiKey ? 'BYOK' : null);
    if (!billingMode) throw new ServiceUnavailableException({ code: 'AI_CONFIGURATION_REQUIRED', message: 'Eli has not been configured for this organization. Ask an HR manager or organization administrator to complete setup.' });
    if (billingMode === 'PEOPLE_PILOT_TOKENS') {
      if (!this.provider.isConfigured()) throw new ServiceUnavailableException({ code: 'AI_PLATFORM_PROVIDER_NOT_CONFIGURED', message: 'People Pilot AI is temporarily unavailable. Contact your administrator.' });
      if (await this.tokenBalance(user.orgId!) <= 0) throw new HttpException({ code: 'AI_TOKENS_INSUFFICIENT', message: 'Your organization does not have enough Eli tokens. Contact an HR manager or organization administrator.' }, 402);
    }
    await this.assertMonthlyAiQuota(user);
    if (billingMode === 'BYOK' && config?.provider === 'gemini' && config.endpoint) throw new BadRequestException('GEMINI_ENDPOINT_IS_SERVER_CONFIGURED');
    const configuredEndpoint = config?.endpoint ? this.validateCustomProviderEndpoint(config.endpoint) : undefined;
    const configuredOutputReserve = Number(process.env.AI_TOKEN_OUTPUT_RESERVE ?? 512);
    const outputReserve = Number.isSafeInteger(configuredOutputReserve) && configuredOutputReserve > 0 && configuredOutputReserve <= 2048 ? configuredOutputReserve : 512;
    const tokenReservation = billingMode === 'PEOPLE_PILOT_TOKENS' ? Math.ceil(JSON.stringify(context).length / 2) + outputReserve : 0;
    if (tokenReservation > 0) await this.reserveTokens(user.orgId!, tokenReservation);
    let answer;
    try {
      answer = billingMode === 'BYOK' && config?.model && config.encryptedApiKey
        ? await this.provider.answerWithUsage(context, { provider: config.provider ?? 'openai-compatible', ...(configuredEndpoint ? { endpoint: configuredEndpoint } : {}), model: config.model, apiKey: this.decryptCredential(config.encryptedApiKey) })
        : await this.provider.answerWithUsage(context);
    } catch (cause) {
      if (tokenReservation > 0) await this.releaseTokens(user.orgId!, tokenReservation);
      throw cause;
    }
    {
      const usageSource = answer.inputTokens !== undefined && answer.outputTokens !== undefined && answer.totalTokens !== undefined ? 'provider' : 'estimated';
      const inputTokens = answer.inputTokens ?? Math.ceil(JSON.stringify(context).length / 4);
      const outputTokens = answer.outputTokens ?? Math.ceil(answer.answer.length / 4);
      const totalTokens = answer.totalTokens ?? inputTokens + outputTokens;
      const pricing = this.aiPricing();
      const pricingCurrency = process.env.AI_PRICING_CURRENCY?.trim().toUpperCase();
      const estimatedCost = pricing?.[answer.model] && pricingCurrency && /^[A-Z]{3}$/.test(pricingCurrency)
        ? (inputTokens * pricing[answer.model]!.inputPerMillion + outputTokens * pricing[answer.model]!.outputPerMillion) / 1_000_000
        : null;
      const costCurrency = estimatedCost === null ? null : pricingCurrency;
      const providerName = answer.provider ?? (billingMode === 'BYOK' ? config?.provider : 'openai-compatible') ?? 'openai-compatible';
      try {
        await this.prisma.$executeRaw`INSERT INTO "AiUsageEvent" ("id", "organizationId", "userId", "provider", "model", "inputTokens", "outputTokens", "totalTokens", "usageSource", "estimatedCost", "estimatedCostCurrency", "createdAt") VALUES (${randomUUID()}, ${user.orgId!}, ${user.sub}, ${providerName}, ${answer.model}, ${inputTokens}, ${outputTokens}, ${totalTokens}, ${usageSource}, ${estimatedCost}, ${costCurrency}, NOW())`;
        if (tokenReservation > 0) await this.prisma.$transaction(async (tx) => {
          const charged = await tx.$executeRaw`UPDATE "AiTokenWallet" SET "balance" = "balance" - ${totalTokens}, "reservedTokens" = "reservedTokens" - ${tokenReservation}, "updatedAt" = NOW() WHERE "organizationId" = ${user.orgId!} AND "reservedTokens" >= ${tokenReservation} AND "balance" - "reservedTokens" + ${tokenReservation} >= ${totalTokens}`;
          if (charged !== 1) throw new HttpException({ code: 'AI_TOKENS_INSUFFICIENT', message: 'Your organization does not have enough Eli tokens to complete this request.' }, 402);
          const wallet = await tx.$queryRaw<Array<{ balance: number }>>`SELECT GREATEST("balance" - "reservedTokens", 0) AS "balance" FROM "AiTokenWallet" WHERE "organizationId" = ${user.orgId!}`;
          await tx.$executeRaw`INSERT INTO "AiTokenTransaction" ("id", "organizationId", "userId", "kind", "amount", "balanceAfter", "idempotencyKey", "provider", "model", "inputTokens", "outputTokens", "totalTokens", "createdAt") VALUES (${randomUUID()}, ${user.orgId!}, ${user.sub}, 'USAGE', ${-totalTokens}, ${wallet[0]!.balance}, ${`usage:${randomUUID()}`}, ${providerName}, ${answer.model}, ${inputTokens}, ${outputTokens}, ${totalTokens}, NOW())`;
        });
      } catch (cause) {
        if (tokenReservation > 0) await this.releaseTokens(user.orgId!, tokenReservation);
        throw cause;
      }
    }
    return { answer: answer.answer, retrievedAt: context.retrievedAt, source: context.category, usage: { inputTokens: answer.inputTokens ?? null, outputTokens: answer.outputTokens ?? null, totalTokens: answer.totalTokens ?? null } };
  }

  private aiPricing(): Record<string, { inputPerMillion: number; outputPerMillion: number }> | null {
    try {
      const parsed = JSON.parse(process.env.AI_MODEL_PRICING_JSON ?? '{}') as Record<string, unknown>;
      const result: Record<string, { inputPerMillion: number; outputPerMillion: number }> = {};
      for (const [model, raw] of Object.entries(parsed)) {
        if (!raw || typeof raw !== 'object') continue;
        const entry = raw as Record<string, unknown>;
        if (typeof entry.inputPerMillion === 'number' && entry.inputPerMillion >= 0 && typeof entry.outputPerMillion === 'number' && entry.outputPerMillion >= 0) result[model] = { inputPerMillion: entry.inputPerMillion, outputPerMillion: entry.outputPerMillion };
      }
      return result;
    } catch { return null; }
  }

  async usageSummary(user: JwtPayload) {
    if (!user.orgId || !['org_admin', 'hr_manager'].includes(user.role ?? '')) throw new ForbiddenException('AI usage is available to HR and organization administrators');
    const rows = await this.prisma.$queryRaw<Array<{ provider: string; model: string; currency: string | null; inputTokens: bigint; outputTokens: bigint; totalTokens: bigint; estimatedCost: Prisma.Decimal | null; requestCount: bigint; estimatedRequests: bigint }>>`SELECT "provider", "model", "estimatedCostCurrency" AS "currency", SUM("inputTokens") AS "inputTokens", SUM("outputTokens") AS "outputTokens", SUM("totalTokens") AS "totalTokens", SUM("estimatedCost") AS "estimatedCost", COUNT(*) AS "requestCount", COUNT(*) FILTER (WHERE "usageSource" = 'estimated') AS "estimatedRequests" FROM "AiUsageEvent" WHERE "organizationId" = ${user.orgId} GROUP BY "provider", "model", "estimatedCostCurrency" ORDER BY "model"`;
    return rows.map((row) => ({ ...row, inputTokens: Number(row.inputTokens), outputTokens: Number(row.outputTokens), totalTokens: Number(row.totalTokens), requestCount: Number(row.requestCount), estimatedRequests: Number(row.estimatedRequests), estimatedCost: row.estimatedCost?.toString() ?? null }));
  }
}
