import { BadGatewayException, BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit, Optional, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { BillingInterval, CommerceOrderStatus, CommercePaymentStatus, OutboxStatus, Prisma, SubscriptionStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ProvisioningService } from '../provisioning/provisioning.service';
import { EmailService } from '../email/email.service';
import { randomToken, sha256 } from '../auth/crypto';
import { getSubscriptionLifecycle } from '../auth/subscription-lifecycle';
import { PayuFields, payuCommandHash, payuRequestHash, payuResponseHash, safelyMatchesPayuHash } from './payu-hash';
import { isCatalogPlanSalesEnabled, isPlan2SalesEnabled, taxInclusiveBreakdown, type PricingCycle, type PricingPlan, type PricingRegion } from './approved-pricing';
import { assertSellablePlan, validatePlanEntitlements } from '../platform/plan-configuration';
import { calculateBillingBreakdownMinor, calculateBillingTotalMinor, getBillableEmployeeQuantity, getConfiguredEmployeeLimit, getConfiguredUserLimit, getPerUserMonthlyFeeMinor, getPricingRules } from '../platform/subscription-billing';
import { findLatestPlanChange, parseScheduledDowngrade } from '../platform/scheduled-plan-change';
import { calculateFixedQuantityCharge, calculateProratedAmountMinor } from '@hrm/shared';
import { PayuConfigurationDto } from './payu-configuration.dto';

type NewOrder = { productSlug: string; planKey: string; interval: 'MONTHLY' | 'YEARLY' | 'SIX_MONTHLY' | 'ONE_TIME'; currency: string; organizationName: string; organizationSlug: string; ownerName: string; ownerEmail: string; discountCode?: string };
type ApprovedOrder = { plan: PricingPlan; billingCountry: string; billingCycle: PricingCycle; employeeCount: number; discountCode?: string; organizationName: string; organizationSlug: string; ownerName: string; ownerEmail: string };
type PaymentEvent = { eventId: string; paymentId: string; orderId: string; status: 'SUCCEEDED' | 'FAILED' | 'CANCELLED'; amountMinor: number; currency: string };
type SubscriptionCheckoutAction = 'SUBSCRIBE' | 'RENEW' | 'UPGRADE' | 'SWITCH_CYCLE';
type AdditionalUserCheckoutSnapshot = {
  purpose: 'ADDITIONAL_USER_CAPACITY' | 'ADDITIONAL_EMPLOYEE_CAPACITY';
  organizationId: string;
  subscriptionId: string;
  planId: string;
  priceId: string;
  addOnPriceId: string;
  quantity: number;
  perUserMonthlyFeeMinor: number;
  unitAmountMinor: number;
  proratedSubtotalMinor: number;
  taxMode: 'INCLUSIVE' | 'EXCLUSIVE';
  taxRateBasisPoints: number;
  taxMinor: number;
  amountMinor: number;
  currency: string;
  billingInterval: 'MONTHLY' | 'YEARLY' | 'SIX_MONTHLY';
  originalSeatCount: number;
  newSeatCount: number;
  prorationPeriod: { startsAt: string; endsAt: string; remainingMilliseconds: number; periodMilliseconds: number; rounding: string };
  calculatedAt: string;
  initiatedByUserId: string;
};

function addBillingInterval(start: Date, interval: BillingInterval): Date {
  const result = new Date(start);
  if (interval === BillingInterval.MONTHLY) result.setUTCMonth(result.getUTCMonth() + 1);
  else if (interval === BillingInterval.YEARLY) result.setUTCFullYear(result.getUTCFullYear() + 1);
  else if ((interval as string) === 'SIX_MONTHLY') result.setUTCMonth(result.getUTCMonth() + 6);
  else throw new BadRequestException('SUBSCRIPTION_REQUIRES_VALID_BILLING_INTERVAL');
  return result;
}

function catalogPriceAmount(monthlyEmployeeRateMinor: number | undefined, employees: number | undefined, interval: BillingInterval | undefined, rules: ReturnType<typeof getPricingRules>) {
  if (!Number.isSafeInteger(monthlyEmployeeRateMinor) || !Number.isSafeInteger(employees) || !interval || !['MONTHLY', 'YEARLY', 'SIX_MONTHLY'].includes(interval as string)) return -1;
  return calculateBillingTotalMinor(0, monthlyEmployeeRateMinor!, employees!, interval as 'MONTHLY' | 'YEARLY' | 'SIX_MONTHLY', rules);
}
function minorToPayuAmount(amountMinor: number): string {
  return `${Math.trunc(amountMinor / 100)}.${String(amountMinor % 100).padStart(2, '0')}`;
}

function payuAmountToMinor(amount: unknown): number | null {
  if (typeof amount !== 'string' && typeof amount !== 'number') return null;
  const value = String(amount);
  if (!/^\d+(?:\.\d{1,2})?$/.test(value)) return null;
  const [whole, fraction = ''] = value.split('.');
  const result = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return Number.isSafeInteger(result) ? result : null;
}

function isPlan2Order(snapshot: unknown): boolean {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return false;
  const value = snapshot as { planKey?: unknown; pricingPlan?: unknown };
  return value.planKey === 'enterprise' || value.pricingPlan === 'complete-ai';
}

type OutboxPollStage = 'transaction_start' | 'query_claim' | 'fetch' | 'commit';

function outboxPollErrorDiagnostics(error: unknown) {
  const errorName = error instanceof Error && /^[A-Za-z][A-Za-z0-9_.]{0,79}$/.test(error.name)
    ? error.name
    : 'UnknownError';
  const possibleCode = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
  const errorCode = typeof possibleCode === 'string' && /^[A-Z][0-9]{4}$/.test(possibleCode) ? possibleCode : undefined;
  const safeMessages: Record<string, string> = {
    P1001: 'Database server was unreachable.',
    P1002: 'Database operation timed out.',
    P2021: 'Required database table was not found.',
    P2022: 'Required database column was not found.',
    P2024: 'Database connection pool timed out.',
  };

  let p2028Message: string | undefined;
  if (errorCode === 'P2028') {
    const errorMessage = error instanceof Error ? error.message : '';
    const metadata = error && typeof error === 'object' && 'meta' in error
      ? (error as { meta?: unknown }).meta
      : undefined;
    const metadataRecord = metadata && typeof metadata === 'object' && !Array.isArray(metadata)
      ? metadata as Record<string, unknown>
      : undefined;
    // Inspect only Prisma's known descriptive fields. Never serialize metadata or
    // include any portion of these strings in the returned diagnostic.
    const lifecycleText = [
      errorMessage,
      metadataRecord?.error,
      metadataRecord?.cause,
    ].filter((value): value is string => typeof value === 'string').join(' ');

    if (
      /\b(?:unable|cannot|could not|failed) to start (?:an? )?(?:interactive )?transaction\b/i.test(lifecycleText)
      && /\b(?:given time|max[ -]?wait|wait(?:ing)? timeout|timed out while waiting)\b/i.test(lifecycleText)
    ) {
      p2028Message = 'Interactive transaction could not start before maxWait.';
    } else if (
      /\btransaction (?:was )?already closed\b|\btransaction.*\bexpired\b|\bexpired transaction\b/i.test(lifecycleText)
    ) {
      p2028Message = 'Interactive transaction was already closed or expired.';
    } else {
      p2028Message = 'Other or unrecognized transaction lifecycle failure.';
    }
  }

  return {
    errorName,
    ...(errorCode ? { errorCode } : {}),
    message: errorCode === 'P2028'
      ? p2028Message
      : errorCode ? (safeMessages[errorCode] ?? 'Database operation failed.') : 'Database operation failed.',
  };
}

@Injectable()
export class CommerceService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(CommerceService.name);
  private readonly developmentMailbox: Array<{ recipient: string; subject: string; text: string; html?: string; createdAt: string }> = [];
  private timer?: NodeJS.Timeout;
  private polling = false;
  private stopping = false;
  private pollIntervalMs = 3000;
  private consecutivePollFailures = 0;
  private lastPollFailure?: string;

  constructor(private readonly prisma: PrismaService, private readonly provisioning: ProvisioningService, @Optional() private readonly email?: EmailService) {}

  private async storedPayuConfiguration(): Promise<{ managedByPlatform: boolean; value: Record<string, unknown> }> {
    const findUnique = (this.prisma as any).platformSetting?.findUnique;
    if (typeof findUnique !== 'function') return { managedByPlatform: false, value: {} };
    const setting = await findUnique.call((this.prisma as any).platformSetting, { where: { key: 'payments.payu' } });
    const value = setting?.value && typeof setting.value === 'object' && !Array.isArray(setting.value)
      ? setting.value as Record<string, unknown> : {};
    return { managedByPlatform: value.managedByPlatform === true, value };
  }

  private encryptionKey() {
    const value = process.env.FILE_STORAGE_ENCRYPTION_KEY?.trim();
    if (!value || !/^[a-f0-9]{64}$/i.test(value)) {
      throw new ServiceUnavailableException({ code: 'PAYU_CREDENTIAL_ENCRYPTION_NOT_CONFIGURED', message: 'Secure payment credential storage is not configured on the API server.' });
    }
    return Buffer.from(value, 'hex');
  }

  private encryptPayuCredential(value: string) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.encryptionKey(), iv);
    const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    return `${iv.toString('base64')}.${cipher.getAuthTag().toString('base64')}.${ciphertext.toString('base64')}`;
  }

  private decryptPayuCredential(value: string) {
    const parts = value.split('.');
    if (parts.length !== 3 || parts.some((part) => !part)) throw new ServiceUnavailableException('PAYU_CREDENTIAL_CIPHERTEXT_INVALID');
    try {
      const decipher = createDecipheriv('aes-256-gcm', this.encryptionKey(), Buffer.from(parts[0]!, 'base64'));
      decipher.setAuthTag(Buffer.from(parts[1]!, 'base64'));
      return Buffer.concat([decipher.update(Buffer.from(parts[2]!, 'base64')), decipher.final()]).toString('utf8');
    } catch {
      throw new ServiceUnavailableException('PAYU_CREDENTIAL_DECRYPTION_FAILED');
    }
  }

  private validPayuUrl(value: string, errorCode: string) {
    try {
      const url = new URL(value.trim());
      if (url.protocol !== 'https:' || url.username || url.password || url.hash) throw new Error();
      return url.toString();
    } catch { throw new BadRequestException(errorCode); }
  }

  private async effectivePaymentProviderMode() {
    const stored = await this.storedPayuConfiguration();
    if (stored.managedByPlatform) return stored.value.enabled === true ? 'payu' : 'disabled';
    return process.env.PAYMENT_PROVIDER_MODE ?? 'sandbox';
  }

  private async payuConfiguration() {
    const stored = await this.storedPayuConfiguration();
    const value = stored.value;
    const environment = value.environment === 'production' || value.environment === 'test'
      ? value.environment : process.env.PAYU_ENV === 'production' ? 'production' : 'test';
    const envFallback = !stored.managedByPlatform;
    const merchantKey = typeof value.encryptedMerchantKey === 'string'
      ? this.decryptPayuCredential(value.encryptedMerchantKey)
      : envFallback ? process.env.PAYU_MERCHANT_KEY?.trim() : undefined;
    const merchantSalt = typeof value.encryptedMerchantSalt === 'string'
      ? this.decryptPayuCredential(value.encryptedMerchantSalt)
      : envFallback ? process.env.PAYU_MERCHANT_SALT : undefined;
    const successUrl = typeof value.successUrl === 'string' ? value.successUrl : envFallback ? process.env.PAYU_SUCCESS_URL : undefined;
    const failureUrl = typeof value.failureUrl === 'string' ? value.failureUrl : envFallback ? process.env.PAYU_FAILURE_URL : undefined;
    if (!merchantKey?.trim() || !merchantSalt) throw new BadRequestException('PAYU_CREDENTIALS_NOT_CONFIGURED');
    const paymentHost = environment === 'production' ? 'secure.payu.in' : 'test.payu.in';
    const verifyHost = environment === 'production' ? 'info.payu.in' : 'test.payu.in';
    const paymentUrl = stored.managedByPlatform ? `https://${paymentHost}/_payment` : process.env.PAYU_PAYMENT_URL ?? `https://${paymentHost}/_payment`;
    const verifyPaymentUrl = stored.managedByPlatform ? `https://${verifyHost}/merchant/postservice.php?form=2` : process.env.PAYU_VERIFY_PAYMENT_URL ?? `https://${verifyHost}/merchant/postservice.php?form=2`;
    let payment: URL;
    let verify: URL;
    try { payment = new URL(paymentUrl); verify = new URL(verifyPaymentUrl); } catch { throw new BadRequestException('PAYU_ENDPOINT_CONFIGURATION_INVALID'); }
    if (payment.protocol !== 'https:' || payment.hostname !== paymentHost || payment.pathname !== '/_payment' ||
      verify.protocol !== 'https:' || verify.hostname !== verifyHost || verify.pathname !== '/merchant/postservice.php' || verify.searchParams.get('form') !== '2') {
      throw new BadRequestException('PAYU_ENDPOINT_CONFIGURATION_INVALID');
    }
    if (!successUrl || !failureUrl) throw new BadRequestException('PAYU_CALLBACK_URLS_NOT_CONFIGURED');
    return {
      environment, merchantKey: merchantKey.trim(), merchantSalt,
      paymentUrl: payment.toString(), verifyPaymentUrl: verify.toString(),
      successUrl: this.validPayuUrl(successUrl, 'PAYU_CALLBACK_URLS_INVALID'),
      failureUrl: this.validPayuUrl(failureUrl, 'PAYU_CALLBACK_URLS_INVALID'),
    };
  }

  async isAiTokenPaymentReady() {
    if (await this.effectivePaymentProviderMode() !== 'payu') return false;
    try { await this.payuConfiguration(); return true; } catch { return false; }
  }

  async payuConfigurationStatus() {
    const [stored, providerMode, lastSuccessful, lastFailed, pending, succeeded, failed] = await Promise.all([
      this.storedPayuConfiguration(),
      this.effectivePaymentProviderMode(),
      this.prisma.commercePayment.findFirst({ where: { provider: 'payu', status: CommercePaymentStatus.SUCCEEDED, verifiedAt: { not: null } }, orderBy: { verifiedAt: 'desc' }, select: { providerPaymentId: true, amountMinor: true, currency: true, verifiedAt: true } }),
      this.prisma.commercePayment.findFirst({ where: { provider: 'payu', status: CommercePaymentStatus.FAILED }, orderBy: { updatedAt: 'desc' }, select: { providerPaymentId: true, amountMinor: true, currency: true, updatedAt: true } }),
      this.prisma.commercePayment.count({ where: { provider: 'payu', status: { in: [CommercePaymentStatus.CREATED, CommercePaymentStatus.PENDING] } } }),
      this.prisma.commercePayment.count({ where: { provider: 'payu', status: CommercePaymentStatus.SUCCEEDED, verifiedAt: { not: null } } }),
      this.prisma.commercePayment.count({ where: { provider: 'payu', status: CommercePaymentStatus.FAILED } }),
    ]);
    const envFallback = !stored.managedByPlatform;
    const environment = stored.value.environment === 'production' || stored.value.environment === 'test'
      ? stored.value.environment : process.env.PAYU_ENV === 'production' ? 'production' : 'test';
    const merchantKeyConfigured = typeof stored.value.encryptedMerchantKey === 'string' || (envFallback && Boolean(process.env.PAYU_MERCHANT_KEY?.trim()));
    const merchantSaltConfigured = typeof stored.value.encryptedMerchantSalt === 'string' || (envFallback && Boolean(process.env.PAYU_MERCHANT_SALT));
    const successUrl = typeof stored.value.successUrl === 'string' ? stored.value.successUrl : envFallback ? process.env.PAYU_SUCCESS_URL : undefined;
    const failureUrl = typeof stored.value.failureUrl === 'string' ? stored.value.failureUrl : envFallback ? process.env.PAYU_FAILURE_URL : undefined;
    const webhookUrl = typeof stored.value.webhookUrl === 'string' ? stored.value.webhookUrl : envFallback ? process.env.PAYU_WEBHOOK_URL : undefined;
    const callbackUrlsConfigured = Boolean(successUrl && failureUrl);
    const configured = merchantKeyConfigured && merchantSaltConfigured && callbackUrlsConfigured;
    const enabled = providerMode === 'payu';
    const provider = environment === 'production' ? 'secure.payu.in' : 'test.payu.in';
    return {
      gateway: 'PayU', environment, providerMode, enabled, configured,
      configurationStatus: enabled ? configured ? 'ENABLED' : 'INCOMPLETE' : configured ? 'DISABLED' : 'NOT_CONFIGURED',
      merchantKeyConfigured, merchantSaltConfigured,
      callbackUrlsConfigured,
      webhookUrlConfigured: Boolean(webhookUrl),
      successUrl: successUrl ?? '', failureUrl: failureUrl ?? '', webhookUrl: webhookUrl ?? '',
      encryptionConfigured: /^[a-f0-9]{64}$/i.test(process.env.FILE_STORAGE_ENCRYPTION_KEY?.trim() ?? ''),
      paymentEndpoint: `https://${provider}/_payment`,
      verifyEndpoint: environment === 'production' ? 'https://info.payu.in/merchant/postservice.php?form=2' : 'https://test.payu.in/merchant/postservice.php?form=2',
      statistics: { pending, succeeded, failed }, lastSuccessful, lastFailed,
    };
  }

  async updatePayuConfiguration(dto: PayuConfigurationDto, userId: string) {
    const stored = await this.storedPayuConfiguration();
    const current = stored.value;
    if (dto.clearMerchantKey && dto.merchantKey?.trim()) throw new BadRequestException('PAYU_KEY_REPLACEMENT_AND_CLEAR_ARE_MUTUALLY_EXCLUSIVE');
    if (dto.clearMerchantSalt && dto.merchantSalt?.trim()) throw new BadRequestException('PAYU_SALT_REPLACEMENT_AND_CLEAR_ARE_MUTUALLY_EXCLUSIVE');
    const environment = dto.environment ?? (current.environment === 'production' || (!stored.managedByPlatform && process.env.PAYU_ENV === 'production') ? 'production' : 'test');
    if (environment !== 'test' && environment !== 'production') throw new BadRequestException('PAYU_ENVIRONMENT_INVALID');
    const successUrl = dto.successUrl === undefined ? typeof current.successUrl === 'string' ? current.successUrl : stored.managedByPlatform ? '' : process.env.PAYU_SUCCESS_URL ?? '' : dto.successUrl.trim();
    const failureUrl = dto.failureUrl === undefined ? typeof current.failureUrl === 'string' ? current.failureUrl : stored.managedByPlatform ? '' : process.env.PAYU_FAILURE_URL ?? '' : dto.failureUrl.trim();
    const webhookUrl = dto.webhookUrl === undefined ? typeof current.webhookUrl === 'string' ? current.webhookUrl : stored.managedByPlatform ? '' : process.env.PAYU_WEBHOOK_URL ?? '' : dto.webhookUrl.trim();
    const normalizedSuccessUrl = successUrl ? this.validPayuUrl(successUrl, 'PAYU_SUCCESS_URL_INVALID') : '';
    const normalizedFailureUrl = failureUrl ? this.validPayuUrl(failureUrl, 'PAYU_FAILURE_URL_INVALID') : '';
    const normalizedWebhookUrl = webhookUrl ? this.validPayuUrl(webhookUrl, 'PAYU_WEBHOOK_URL_INVALID') : '';

    const priorMerchantKey = typeof current.encryptedMerchantKey === 'string' ? current.encryptedMerchantKey : undefined;
    const priorMerchantSalt = typeof current.encryptedMerchantSalt === 'string' ? current.encryptedMerchantSalt : undefined;
    const envMerchantKey = stored.managedByPlatform ? undefined : process.env.PAYU_MERCHANT_KEY?.trim();
    const envMerchantSalt = stored.managedByPlatform ? undefined : process.env.PAYU_MERCHANT_SALT;
    const merchantKey = dto.merchantKey?.trim();
    const merchantSalt = dto.merchantSalt;
    let encryptedMerchantKey = dto.clearMerchantKey ? undefined : merchantKey ? this.encryptPayuCredential(merchantKey) : priorMerchantKey;
    let encryptedMerchantSalt = dto.clearMerchantSalt ? undefined : merchantSalt ? this.encryptPayuCredential(merchantSalt) : priorMerchantSalt;
    if (!dto.clearMerchantKey && !encryptedMerchantKey && envMerchantKey) encryptedMerchantKey = this.encryptPayuCredential(envMerchantKey);
    if (!dto.clearMerchantSalt && !encryptedMerchantSalt && envMerchantSalt) encryptedMerchantSalt = this.encryptPayuCredential(envMerchantSalt);
    const enabled = dto.enabled ?? (stored.managedByPlatform ? current.enabled === true : process.env.PAYMENT_PROVIDER_MODE === 'payu');
    if (enabled && (!encryptedMerchantKey || !encryptedMerchantSalt || !normalizedSuccessUrl || !normalizedFailureUrl)) {
      throw new BadRequestException('PAYU_CREDENTIALS_AND_CALLBACK_URLS_REQUIRED_BEFORE_ENABLE');
    }
    // Fail closed if an existing encrypted value cannot be decrypted with the
    // current API encryption key; never silently replace or downgrade it.
    if (encryptedMerchantKey) this.decryptPayuCredential(encryptedMerchantKey);
    if (encryptedMerchantSalt) this.decryptPayuCredential(encryptedMerchantSalt);
    const next = {
      managedByPlatform: true,
      enabled,
      environment,
      ...(encryptedMerchantKey ? { encryptedMerchantKey } : {}),
      ...(encryptedMerchantSalt ? { encryptedMerchantSalt } : {}),
      successUrl: normalizedSuccessUrl,
      failureUrl: normalizedFailureUrl,
      webhookUrl: normalizedWebhookUrl,
    };
    await this.prisma.$transaction(async (tx) => {
      await tx.platformSetting.upsert({ where: { key: 'payments.payu' }, create: { key: 'payments.payu', value: next as Prisma.InputJsonValue, updatedBy: userId }, update: { value: next as Prisma.InputJsonValue, updatedBy: userId } });
      await tx.auditLog.create({ data: { userId, action: 'payments.payu.configuration.update', entityType: 'PlatformSetting', entityId: 'payments.payu', newValues: { environment, enabled, merchantKeyConfigured: Boolean(encryptedMerchantKey), merchantSaltConfigured: Boolean(encryptedMerchantSalt), callbackUrlsConfigured: Boolean(normalizedSuccessUrl && normalizedFailureUrl), webhookUrlConfigured: Boolean(normalizedWebhookUrl) } as Prisma.InputJsonValue } });
    });
    return this.payuConfigurationStatus();
  }

  onModuleInit() {
    const configured = Number(process.env.OUTBOX_POLL_INTERVAL_MS ?? 3000);
    this.pollIntervalMs = Number.isSafeInteger(configured) && configured >= 500 && configured <= 60000 ? configured : 3000;
    this.scheduleOutboxPoll(0);
  }
  onModuleDestroy() {
    this.stopping = true;
    if (this.timer) clearTimeout(this.timer);
    return this.waitForPollToFinish();
  }

  private async waitForPollToFinish() {
    while (this.polling) await new Promise((resolve) => setTimeout(resolve, 25));
  }

  private scheduleOutboxPoll(delayMs: number) {
    if (this.stopping) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.processOutbox(), delayMs);
    this.timer.unref?.();
  }

  async products() {
    return this.prisma.product.findMany({ where: { isActive: true, slug: 'hrm' }, orderBy: { name: 'asc' }, include: { plans: { where: { key: { in: ['professional', 'enterprise'] }, isActive: true }, include: { prices: { where: { isActive: true, currency: 'INR', billingInterval: { in: ['MONTHLY', 'YEARLY'] } }, orderBy: [{ billingInterval: 'asc' }, { version: 'desc' }] } } } } });
  }

  async approvedPricing() {
    const catalog = await this.prisma.subscriptionPlan.findMany({ where: { key: { in: ['professional', 'enterprise'] }, isActive: true, product: { slug: 'hrm', isActive: true } }, include: { prices: { where: { isActive: true, currency: { in: ['INR', 'USD', 'AED', 'SAR'] } } } } });
    const regions: PricingRegion[] = ['IN', 'SA', 'AE', 'ROW'];
    const plans: PricingPlan[] = ['essential', 'complete-ai'];
    const cycles: PricingCycle[] = ['YEARLY', 'SIX_MONTHLY'];
    return {
      minimumEmployees: 10,
      taxInclusive: catalog.length > 0 && catalog.every((item) => getPricingRules(item.entitlements, 'INR').taxMode === 'INCLUSIVE'),
      plan2PurchaseAvailable: isPlan2SalesEnabled(),
      plans: plans.map((plan) => {
        const row = catalog.find((item) => item.key === (plan === 'essential' ? 'professional' : 'enterprise'));
        const prices = row?.prices ?? [];
        const pricing = row ? regions.flatMap((region) => cycles.flatMap((cycle) => {
          const currency = region === 'IN' ? 'INR' : region === 'SA' ? 'SAR' : region === 'AE' ? 'AED' : 'USD';
          const interval = cycle === 'YEARLY' ? 'YEARLY' : 'SIX_MONTHLY';
          const baseRow = prices.filter((price) => (price as any).pricingKind === 'BASE' && price.currency === currency && price.billingInterval === interval).sort((a, b) => b.version - a.version)[0];
          const addOnRow = prices.filter((price) => (price as any).pricingKind === 'ADD_ON' && price.currency === currency && price.billingInterval === interval).sort((a, b) => b.version - a.version)[0];
          if (!baseRow || !addOnRow) return [];
          const rules = getPricingRules(row.entitlements, currency);
          const minimumEmployees = Math.max(10, rules.minimumBillableEmployees);
          const months = cycle === 'YEARLY' ? 12 : 6;
          const minimumBreakdown = calculateBillingBreakdownMinor(0, baseRow.amountMinor, minimumEmployees, interval, rules);
          const monthlyTaxRules = { ...rules, minimumBillableEmployees: 0, includedEmployees: 0, discountBasisPoints: null, creditMinor: 0 };
          const monthlyBreakdown = calculateBillingBreakdownMinor(0, baseRow.amountMinor, 1, 'MONTHLY', monthlyTaxRules);
          return [{
            plan, region, currency, cycle, monthlyMinor: baseRow.amountMinor, months,
            amountForMinimumEmployeesMinor: minimumBreakdown.totalMinor,
            minimumEmployees: minimumBreakdown.billableEmployees,
            tax: {
              taxableMinor: monthlyBreakdown.taxableMinor,
              taxMinor: monthlyBreakdown.taxMinor,
              taxRateBasisPoints: monthlyBreakdown.taxRateBasisPoints,
              taxMode: monthlyBreakdown.taxMode,
              breakdownAvailable: monthlyBreakdown.taxRateBasisPoints !== null,
            },
            addOn: { plan, region, currency, cycle, monthlyMinor: addOnRow.amountMinor },
          }];
        })) : [];
        const salesApproved = plan === 'essential' || (row !== undefined && isCatalogPlanSalesEnabled(row));
        return { key: plan, name: plan === 'essential' ? 'Professional' : 'Enterprise', purchaseAvailable: salesApproved && pricing.length > 0, pricing };
      }),
    };
  }

  async adminProducts() {
    return this.prisma.product.findMany({ orderBy: { name: 'asc' }, include: { plans: { orderBy: { name: 'asc' }, include: { prices: { orderBy: [{ currency: 'asc' }, { billingInterval: 'asc' }, { version: 'desc' }] } } } } });
  }

  async adminDiscounts() {
    await (this.prisma as any).subscriptionDiscountRedemption?.updateMany({
      where: { status: 'RESERVED', reservationExpiresAt: { lte: new Date() } },
      data: { status: 'EXPIRED', reservationExpiresAt: null },
    });
    return (this.prisma as any).subscriptionDiscount.findMany({ orderBy: [{ createdAt: 'desc' }, { code: 'asc' }], include: { _count: { select: { redemptions: true } } } });
  }

  private async reserveDiscountForTransaction(
    tx: Prisma.TransactionClient,
    input: {
      discountId: string;
      orderId: string;
      customerId: string;
      organizationId?: string;
      discountMinor: number;
      originalTotalMinor: number;
      finalTotalMinor: number;
    },
  ) {
    const now = new Date();
    const discount = await (tx as any).subscriptionDiscount.findUnique({ where: { id: input.discountId } });
    if (!discount || !discount.isActive || now < discount.startsAt || now >= discount.expiresAt) {
      throw new ConflictException('DISCOUNT_RESERVATION_NOT_ELIGIBLE');
    }
    if (typeof (tx as any).$queryRaw === 'function') {
      await (tx as any).$queryRaw`SELECT "id" FROM "SubscriptionDiscount" WHERE "id" = ${input.discountId} FOR UPDATE`;
    }
    const live = { OR: [{ status: 'CONFIRMED' }, { status: 'RESERVED', reservationExpiresAt: { gt: now } }] };
    const globalUses = await (tx as any).subscriptionDiscountRedemption.count({ where: { discountId: input.discountId, ...live } });
    const organizationUses = input.organizationId
      ? await (tx as any).subscriptionDiscountRedemption.count({ where: { discountId: input.discountId, order: { organizationId: input.organizationId }, ...live } })
      : await (tx as any).subscriptionDiscountRedemption.count({ where: { discountId: input.discountId, customerId: input.customerId, ...live } });
    if ((discount.maxUses !== null && globalUses >= discount.maxUses) || organizationUses >= discount.maxUsesPerCustomer) {
      throw new ConflictException('DISCOUNT_USAGE_LIMIT_REACHED');
    }
    await (tx as any).subscriptionDiscountRedemption.updateMany({
      where: { status: 'RESERVED', reservationExpiresAt: { lte: now } },
      data: { status: 'EXPIRED', reservationExpiresAt: null },
    });
    await (tx as any).subscriptionDiscountRedemption.create({
      data: {
        discountId: input.discountId,
        orderId: input.orderId,
        customerId: input.customerId,
        discountMinor: input.discountMinor,
        originalTotalMinor: input.originalTotalMinor,
        finalTotalMinor: input.finalTotalMinor,
        status: 'RESERVED',
        reservationExpiresAt: new Date(now.getTime() + 30 * 60_000),
      },
    });
  }

  async saveDiscount(input: { id?: string; name: string; description?: string; code: string; discountType: 'PERCENTAGE' | 'FIXED_AMOUNT'; value: number; currency?: string; eligiblePlanKeys: string[]; eligibleCurrencies?: string[]; eligibleBillingCycles?: Array<'MONTHLY' | 'YEARLY' | 'SIX_MONTHLY' | 'ONE_TIME'>; minimumEmployees?: number; allowStacking?: boolean; startsAt: string; expiresAt: string; maxUses?: number; maxUsesPerCustomer: number; isActive: boolean; isFoundingOffer: boolean; foundingOfferApproved?: boolean }, actorId: string) {
    const name = input.name.trim();
    const code = input.code.trim().toUpperCase();
    const currency = input.currency?.trim().toUpperCase() || null;
    const eligiblePlanKeys = [...new Set(input.eligiblePlanKeys.map((key) => key.trim().toLowerCase()))];
    const eligibleCurrencies = input.eligibleCurrencies ?? [];
    const eligibleBillingCycles = input.eligibleBillingCycles ?? [];
    const minimumEmployees = input.minimumEmployees ?? 0;
    const startsAt = new Date(input.startsAt);
    const expiresAt = new Date(input.expiresAt);
    if (input.allowStacking === true) throw new BadRequestException('DISCOUNT_STACKING_NOT_SUPPORTED');
    if (!name || !/^[A-Z0-9_-]{3,40}$/.test(code) || !eligiblePlanKeys.length || eligiblePlanKeys.some((key) => !['professional', 'enterprise'].includes(key)) || eligibleCurrencies.some((item) => !['INR', 'USD', 'AED', 'SAR'].includes(item)) || eligibleBillingCycles.some((item) => !['MONTHLY', 'YEARLY', 'SIX_MONTHLY', 'ONE_TIME'].includes(item)) || !Number.isSafeInteger(minimumEmployees) || minimumEmployees < 0 || !Number.isSafeInteger(input.value) || input.value <= 0 || !Number.isFinite(startsAt.getTime()) || !Number.isFinite(expiresAt.getTime()) || expiresAt <= startsAt || !Number.isSafeInteger(input.maxUsesPerCustomer) || input.maxUsesPerCustomer < 1 || (input.maxUses !== undefined && (!Number.isSafeInteger(input.maxUses) || input.maxUses < 1))) throw new BadRequestException('INVALID_DISCOUNT_CONFIGURATION');
    if (input.discountType === 'PERCENTAGE' && (currency || input.value > 10_000)) throw new BadRequestException('PERCENTAGE_DISCOUNT_MUST_BE_BASIS_POINTS_WITHOUT_CURRENCY');
    if (input.discountType === 'FIXED_AMOUNT' && (!currency || !['INR', 'USD', 'AED', 'SAR'].includes(currency))) throw new BadRequestException('FIXED_DISCOUNT_REQUIRES_SUPPORTED_CURRENCY');
    const foundingOfferApproved = input.isFoundingOffer && input.foundingOfferApproved === true;
    const isActive = input.isActive && (!input.isFoundingOffer || foundingOfferApproved);
    const discountModel = (this.prisma as any).subscriptionDiscount;
    const data = { name, description: input.description?.trim() || null, code, discountType: input.discountType, value: input.value, currency, eligiblePlanKeys, eligibleCurrencies: [...new Set(eligibleCurrencies.map((item) => item.toUpperCase()))], eligibleBillingCycles: [...new Set(eligibleBillingCycles)], minimumEmployees, allowStacking: false, startsAt, expiresAt, maxUses: input.maxUses ?? null, maxUsesPerCustomer: input.maxUsesPerCustomer, isActive, isFoundingOffer: input.isFoundingOffer, foundingOfferApproved };
    const row = input.id ? await discountModel.update({ where: { id: input.id }, data }) : await discountModel.create({ data });
    await this.prisma.auditLog.create({ data: { userId: actorId, action: input.id ? 'platform.discount.update' : 'platform.discount.create', entityType: 'SubscriptionDiscount', entityId: row.id, newValues: { code, discountType: input.discountType, value: input.value, currency, eligiblePlanKeys, isActive, isFoundingOffer: input.isFoundingOffer, foundingOfferApproved } as Prisma.InputJsonValue } });
    return row;
  }

  async productPlans(slug: string) {
    if (slug !== 'hrm') throw new NotFoundException('PRODUCT_NOT_FOUND');
    const product = await this.prisma.product.findFirst({ where: { slug, isActive: true }, include: { plans: { where: { key: { in: ['professional', 'enterprise'] }, isActive: true }, include: { prices: { where: { isActive: true, currency: 'INR', billingInterval: { in: ['MONTHLY', 'YEARLY'] } }, orderBy: [{ billingInterval: 'asc' }, { version: 'desc' }] } } } } });
    if (!product) throw new NotFoundException('PRODUCT_NOT_FOUND');
    return product;
  }

  async workspaces(userId: string) {
    return this.prisma.organizationMembership.findMany({ where: { userId, isActive: true, organization: { status: 'ACTIVE', deletedAt: null } }, select: { organization: { select: { id: true, name: true, slug: true, tenantSubscription: { select: { status: true, startsAt: true, endsAt: true, plan: { select: { key: true, name: true } } } } } }, role: { select: { key: true, name: true } } } });
  }

  async createProduct(input: { slug: string; name: string; description?: string }, actorId: string) {
    const product = await this.prisma.product.create({ data: { slug: input.slug.trim().toLowerCase(), name: input.name.trim(), description: input.description } });
    await this.prisma.auditLog.create({ data: { userId: actorId, action: 'commerce.product.create', entityType: 'Product', entityId: product.id, newValues: { slug: product.slug, isActive: product.isActive } } });
    return product;
  }

  async createPlan(input: { productId: string; key: string; name: string; description?: string; amountMinor: number; currency: string; interval: 'MONTHLY' | 'YEARLY' | 'ONE_TIME'; entitlements?: Record<string, unknown> }, actorId: string) {
    if (!Number.isSafeInteger(input.amountMinor) || input.amountMinor < 0 || input.currency.toUpperCase() !== 'INR' || !['professional', 'enterprise'].includes(input.key.trim().toLowerCase()) || input.interval !== 'MONTHLY') throw new BadRequestException('Only monthly INR Professional and Enterprise plans can be configured');
    const currency = input.currency.toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) throw new BadRequestException('INVALID_CURRENCY');
    return this.prisma.$transaction(async (tx) => {
      const product = await tx.product.findUnique({ where: { id: input.productId } });
      if (!product) throw new NotFoundException('PRODUCT_NOT_FOUND');
      const entitlements = input.entitlements === undefined ? undefined : validatePlanEntitlements(input.entitlements);
      if (product.slug !== 'hrm') throw new BadRequestException('HRM_PRODUCT_REQUIRED');
      const key = input.key.trim().toLowerCase();
      const plan = await tx.subscriptionPlan.create({ data: { key, name: key === 'professional' ? 'Professional' : 'Enterprise', description: input.description, productId: product.id, entitlements, isActive: false } });
      const price = await tx.planPrice.create({ data: { planId: plan.id, billingInterval: 'MONTHLY', amountMinor: input.amountMinor, currency: 'INR', version: 1 } });
      await tx.auditLog.create({ data: { userId: actorId, action: 'commerce.plan.create', entityType: 'SubscriptionPlan', entityId: plan.id, newValues: { key: plan.key, productId: product.id, amountMinor: price.amountMinor, currency, interval: price.billingInterval } } });
      return { ...plan, prices: [price] };
    });
  }

  async createPrice(planId: string, input: { amountMinor: number; currency: string; interval: 'MONTHLY' | 'YEARLY' | 'SIX_MONTHLY'; pricingKind?: 'BASE' | 'ADD_ON' }, actorId: string) {
    const currency = input.currency.trim().toUpperCase();
    const pricingKind = input.pricingKind ?? 'BASE';
    if (!Number.isSafeInteger(input.amountMinor) || input.amountMinor <= 0 || !['INR', 'USD', 'AED', 'SAR'].includes(currency) || !['MONTHLY', 'YEARLY', 'SIX_MONTHLY'].includes(input.interval) || !['BASE', 'ADD_ON'].includes(pricingKind) || (input.interval !== 'YEARLY' && currency !== 'INR')) throw new BadRequestException('INVALID_PLAN_PRICE');
    if (input.interval === 'SIX_MONTHLY' && currency !== 'INR') throw new BadRequestException('INTERNATIONAL_BILLING_IS_ANNUAL_ONLY');
    try {
      return await this.prisma.$transaction(async (tx) => {
        const plan = await tx.subscriptionPlan.findUnique({ where: { id: planId }, include: { product: true } });
        if (!plan) throw new NotFoundException('PLAN_NOT_FOUND');
        if (plan.product?.slug !== 'hrm' || !['professional', 'enterprise'].includes(plan.key.toLowerCase())) throw new BadRequestException('Only HRM Professional and Enterprise plans can receive customer prices');
        const priceModel = tx.planPrice as any;
        const where = { planId, currency, billingInterval: input.interval, pricingKind };
        const existing = await priceModel.findMany({ where, orderBy: { version: 'desc' }, take: 1 });
        const version = (existing[0]?.version ?? 0) + 1;
        await priceModel.updateMany({ where: { ...where, isActive: true }, data: { isActive: false } });
        const price = await priceModel.create({ data: { planId, amountMinor: input.amountMinor, currency, billingInterval: input.interval, pricingKind, version } });
        await tx.auditLog.create({ data: { userId: actorId, action: 'commerce.plan.price.create', entityType: 'PlanPrice', entityId: price.id, newValues: { planId, amountMinor: price.amountMinor, currency, interval: price.billingInterval, pricingKind: input.pricingKind, version } } });
        return price;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException('A price version was created concurrently. Refresh the plan and try again.');
      throw error;
    }
  }

  async setProductStatus(id: string, isActive: boolean, actorId: string) {
    const product = await this.prisma.product.update({ where: { id }, data: { isActive } });
    await this.prisma.auditLog.create({ data: { userId: actorId, action: 'commerce.product.status', entityType: 'Product', entityId: id, newValues: { isActive } } });
    return product;
  }

  async updatePlan(id: string, data: { name?: string; description?: string; tierRank?: number; isActive?: boolean; entitlements?: Record<string, unknown> }, actorId: string) {
    const existing = await this.prisma.subscriptionPlan.findUnique({ where: { id }, include: { product: true } });
    if (!existing) throw new NotFoundException('PLAN_NOT_FOUND');
    const entitlements = data.entitlements === undefined ? existing.entitlements : validatePlanEntitlements(data.entitlements);
    const isActive = data.isActive ?? existing.isActive;
    if (isActive) {
      if (existing.product?.slug !== 'hrm' || !['professional', 'enterprise'].includes(existing.key.toLowerCase())) throw new BadRequestException('Only HRM Professional and Enterprise can be active customer plans');
      const count = await (this.prisma.planPrice as any).count({ where: { planId: id, isActive: true, amountMinor: { gt: 0 }, currency: { in: ['INR', 'USD', 'AED', 'SAR'] }, billingInterval: { in: ['YEARLY', 'SIX_MONTHLY'] }, pricingKind: 'BASE' } });
      assertSellablePlan(entitlements, count);
    }
    const plan = await this.prisma.subscriptionPlan.update({ where: { id }, data: { name: data.name, description: data.description, tierRank: data.tierRank, isActive, entitlements: entitlements === null ? Prisma.DbNull : entitlements as Prisma.InputJsonValue } });
    await this.prisma.auditLog.create({ data: { userId: actorId, action: 'commerce.plan.update', entityType: 'SubscriptionPlan', entityId: id, oldValues: { name: existing.name, description: existing.description, tierRank: existing.tierRank, isActive: existing.isActive, entitlements: existing.entitlements ?? {} } as Prisma.InputJsonValue, newValues: { name: plan.name, description: plan.description, tierRank: plan.tierRank, isActive: plan.isActive, entitlements: plan.entitlements ?? {} } as Prisma.InputJsonValue } });
    return plan;
  }

  async createOrder(input: NewOrder, idempotencyKey: string) {
    if (input.productSlug !== 'hrm' || input.currency.trim().toUpperCase() !== 'INR') throw new BadRequestException('APPROVED_INDIA_PRICING_REQUIRED');
    if (input.interval !== 'YEARLY') throw new BadRequestException('APPROVED_BILLING_CYCLE_REQUIRED');
    const plan = input.planKey.trim().toLowerCase();
    if (!['professional', 'enterprise'].includes(plan)) throw new BadRequestException('APPROVED_PLAN_REQUIRED');
    return this.createApprovedOrder({
      plan: plan === 'professional' ? 'essential' : 'complete-ai', billingCountry: 'IN', billingCycle: 'YEARLY', employeeCount: 10,
      organizationName: input.organizationName, organizationSlug: input.organizationSlug, ownerName: input.ownerName, ownerEmail: input.ownerEmail, discountCode: input.discountCode,
    }, idempotencyKey);
  }

  /** Creates a new-customer order from the approved schedule; no client supplied amount is accepted. */
  async createApprovedOrder(input: ApprovedOrder, idempotencyKey: string) {
    const key = idempotencyKey.trim();
    if (key.length < 8 || key.length > 120) throw new BadRequestException('INVALID_IDEMPOTENCY_KEY');
    const country = input.billingCountry.trim().toUpperCase();
    const region: PricingRegion = country === 'IN' ? 'IN' : country === 'SA' ? 'SA' : country === 'AE' ? 'AE' : 'ROW';
    if (input.plan === 'complete-ai' && !isPlan2SalesEnabled()) throw new ForbiddenException('PLAN_2_SALES_PENDING_OWNER_CLEARANCE');
    if (!/^[A-Z]{2}$/.test(country) || country !== 'IN') throw new BadRequestException('PAYU_CHECKOUT_SUPPORTS_CONFIRMED_INDIA_BILLING_ONLY');
    if (input.billingCycle === 'SIX_MONTHLY' && region !== 'IN') throw new BadRequestException('INTERNATIONAL_BILLING_IS_ANNUAL_ONLY');
    if (!Number.isSafeInteger(input.employeeCount) || input.employeeCount < 0) throw new BadRequestException('INVALID_EMPLOYEE_COUNT');

    const catalogPlanKey = input.plan === 'essential' ? 'professional' : 'enterprise';
    const plan = await this.prisma.subscriptionPlan.findFirst({
      where: { key: catalogPlanKey, isActive: true, product: { slug: 'hrm', isActive: true } },
      include: { product: true, prices: { where: { isActive: true, currency: { in: ['INR', 'USD', 'AED', 'SAR'] } }, orderBy: { version: 'desc' } } },
    });
    if (!plan?.product) throw new NotFoundException('APPROVED_PLAN_CATALOG_NOT_CONFIGURED');
    if (!isCatalogPlanSalesEnabled(plan)) throw new ForbiddenException('PLAN_2_SALES_PENDING_OWNER_CLEARANCE');
    const currency = region === 'IN' ? 'INR' : region === 'SA' ? 'SAR' : region === 'AE' ? 'AED' : 'USD';
    const interval = input.billingCycle === 'YEARLY' ? 'YEARLY' : 'SIX_MONTHLY';
    const basePrice = plan.prices.filter((item) => (item as any).pricingKind === 'BASE' && item.currency === currency && item.billingInterval === interval).sort((a, b) => b.version - a.version)[0];
    const addOnPrice = plan.prices.filter((item) => (item as any).pricingKind === 'ADD_ON' && item.currency === currency && item.billingInterval === interval).sort((a, b) => b.version - a.version)[0];
    if (!basePrice || !addOnPrice) throw new BadRequestException('APPROVED_PLAN_PRICING_NOT_CONFIGURED');
    const months = input.billingCycle === 'YEARLY' ? 12 : 6;
    const pricingRules = getPricingRules(plan.entitlements, currency);
    const minimumEmployees = Math.max(10, pricingRules.minimumBillableEmployees);
    if (input.employeeCount < minimumEmployees) throw new BadRequestException('MINIMUM_BILLABLE_EMPLOYEES_NOT_MET');
    const priceBreakdown = calculateBillingBreakdownMinor(0, basePrice.amountMinor, input.employeeCount, interval, pricingRules);
    const total = {
      currency,
      monthlyMinor: basePrice.amountMinor,
      months,
      employees: priceBreakdown.billableEmployees,
      amountMinor: priceBreakdown.totalMinor,
    };
    if (total.amountMinor > 2_147_483_647) throw new BadRequestException('SUBSCRIPTION_AMOUNT_EXCEEDS_SUPPORTED_RANGE');
    if (total.currency !== 'INR') throw new BadRequestException('PAYU_SUPPORTS_INR_ONLY');

    const request = { ...input, billingCountry: country, employeeCount: input.employeeCount, ownerEmail: input.ownerEmail.trim().toLowerCase() };
    const requestHash = createHash('sha256').update(JSON.stringify(request)).digest('hex');
    const existing = await this.prisma.commerceOrder.findUnique({ where: { idempotencyKey: key } });
    const accessSecret = process.env.ORDER_ACCESS_SECRET ?? process.env.JWT_SECRET;
    if (!accessSecret || accessSecret.length < 32) throw new BadRequestException('ORDER_ACCESS_SECRET_NOT_CONFIGURED');
    if (existing) {
      if ((existing.planSnapshot as { requestHash?: string }).requestHash !== requestHash) throw new ConflictException('IDEMPOTENCY_KEY_REUSED');
      const accessToken = createHmac('sha256', accessSecret).update(existing.id + ':' + key).digest('hex');
      return { orderId: existing.id, accessToken, status: existing.status, amountMinor: existing.amountMinor, currency: existing.currency };
    }

    const catalogPrice = basePrice;
    const email = request.ownerEmail;
    const account = await this.prisma.user.findUnique({ where: { email } });
    if (account) throw new ConflictException('OWNER_EMAIL_ALREADY_HAS_AN_ACCOUNT');
    const customer = await this.prisma.commerceCustomer.upsert({ where: { email }, create: { email, name: input.ownerName.trim() }, update: { name: input.ownerName.trim() } });
    const billableEmployees = total.employees;
    const originalAmountMinor = total.amountMinor;
    let discountMinor = 0;
    let discountSnapshot: Record<string, unknown> | null = null;
    let discountId: string | null = null;
    if (input.discountCode?.trim()) {
      const discountModel = (this.prisma as any).subscriptionDiscount;
      const discount = await discountModel.findUnique({ where: { code: input.discountCode.trim().toUpperCase() } });
      const now = new Date();
      if (!discount || !discount.isActive || now < discount.startsAt || now >= discount.expiresAt || !discount.eligiblePlanKeys.includes(plan.key) || (discount.eligibleCurrencies.length && !discount.eligibleCurrencies.includes(total.currency)) || (discount.eligibleBillingCycles.length && !discount.eligibleBillingCycles.includes(catalogPrice.billingInterval)) || input.employeeCount < discount.minimumEmployees || (discount.isFoundingOffer && !discount.foundingOfferApproved)) throw new BadRequestException('DISCOUNT_INVALID_OR_INELIGIBLE');
      if (discount.discountType === 'FIXED_AMOUNT' && discount.currency !== total.currency) throw new BadRequestException('DISCOUNT_CURRENCY_MISMATCH');
      await (this.prisma as any).subscriptionDiscountRedemption?.updateMany({ where: { status: 'RESERVED', reservationExpiresAt: { lte: now } }, data: { status: 'EXPIRED', reservationExpiresAt: null } });
      const live = { OR: [{ status: 'CONFIRMED' }, { status: 'RESERVED', reservationExpiresAt: { gt: now } }] };
      const globalUses = await (this.prisma as any).subscriptionDiscountRedemption.count({ where: { discountId: discount.id, ...live } });
      const customerUses = await (this.prisma as any).subscriptionDiscountRedemption.count({ where: { discountId: discount.id, customerId: customer.id, ...live } });
      if ((discount.maxUses !== null && globalUses >= discount.maxUses) || customerUses >= discount.maxUsesPerCustomer) throw new ConflictException('DISCOUNT_USAGE_LIMIT_REACHED');
      if (discount.discountType === 'PERCENTAGE' && (!Number.isSafeInteger(discount.value) || discount.value < 1 || discount.value > 10_000)) throw new BadRequestException('DISCOUNT_INVALID_OR_INELIGIBLE');
      const discountAmount = discount.discountType === 'PERCENTAGE'
        ? (BigInt(originalAmountMinor) * BigInt(discount.value) + 5_000n) / 10_000n
        : BigInt(discount.value);
      if (discountAmount > BigInt(Number.MAX_SAFE_INTEGER)) throw new BadRequestException('DISCOUNT_EXCEEDS_SAFE_INTEGER');
      discountMinor = Number(discountAmount);
      if (!Number.isSafeInteger(discountMinor) || discountMinor <= 0 || discountMinor >= originalAmountMinor) throw new BadRequestException('DISCOUNT_EXCEEDS_ORDER_TOTAL');
      discountId = discount.id;
      discountSnapshot = { id: discount.id, code: discount.code, name: discount.name, discountType: discount.discountType, value: discount.value, currency: discount.currency, discountMinor, originalAmountMinor, finalAmountMinor: originalAmountMinor - discountMinor, isFoundingOffer: discount.isFoundingOffer };
    }
    const finalAmountMinor = originalAmountMinor - discountMinor;
    const tax = taxInclusiveBreakdown(finalAmountMinor, pricingRules.taxRateBasisPoints);
    if (finalAmountMinor > 2_147_483_647) throw new BadRequestException('SUBSCRIPTION_AMOUNT_EXCEEDS_SUPPORTED_RANGE');
    const snapshot = {
      requestHash, planKey: plan.key, planName: input.plan === 'essential' ? 'Essential' : 'Complete + AI Reports',
      productSlug: plan.product.slug, billingInterval: catalogPrice.billingInterval,
      approvedPricing: true, pricingPlan: input.plan, region, billingCountry: country, currency: total.currency,
      billingCycle: input.billingCycle, termMonths: total.months, employeeCount: input.employeeCount,
      billableEmployees, minimumEmployees: 10, monthlyPerEmployeeMinor: total.monthlyMinor,
      amountMinor: finalAmountMinor, originalAmountMinor, discountMinor, discount: discountSnapshot, taxInclusive: pricingRules.taxMode === 'INCLUSIVE', taxMode: pricingRules.taxMode, taxSnapshot: tax,
      entitlements: plan.entitlements ?? {},
    };
    const id = randomUUID();
    const accessToken = createHmac('sha256', accessSecret).update(`${id}:${key}`).digest('hex');
    try {
      const created = await this.prisma.$transaction(async (tx) => {
        if (discountId) {
          const lockedDiscount = await (tx as any).subscriptionDiscount.findUnique({ where: { id: discountId } });
          const now = new Date();
          const live = { OR: [{ status: 'CONFIRMED' }, { status: 'RESERVED', reservationExpiresAt: { gt: now } }] };
          const uses = await (tx as any).subscriptionDiscountRedemption.count({ where: { discountId, ...live } });
          const customerUses = await (tx as any).subscriptionDiscountRedemption.count({ where: { discountId, customerId: customer.id, ...live } });
          if (!lockedDiscount || !lockedDiscount.isActive || now < lockedDiscount.startsAt || now >= lockedDiscount.expiresAt ||
            !lockedDiscount.eligiblePlanKeys.includes(plan.key) ||
            (lockedDiscount.eligibleCurrencies.length > 0 && !lockedDiscount.eligibleCurrencies.includes(total.currency)) ||
            (lockedDiscount.eligibleBillingCycles.length > 0 && !lockedDiscount.eligibleBillingCycles.includes(catalogPrice.billingInterval)) ||
            input.employeeCount < lockedDiscount.minimumEmployees ||
            (lockedDiscount.isFoundingOffer && !lockedDiscount.foundingOfferApproved) ||
            (lockedDiscount.maxUses !== null && uses >= lockedDiscount.maxUses) || customerUses >= lockedDiscount.maxUsesPerCustomer ||
            lockedDiscount.discountType !== discountSnapshot?.discountType || lockedDiscount.value !== discountSnapshot?.value) {
            throw new ConflictException('DISCOUNT_CHANGED_OR_USAGE_LIMIT_REACHED');
          }
        }
        const order = await (tx.commerceOrder as any).create({ data: { id, customerId: customer.id, productId: plan.product!.id, planId: plan.id, priceId: catalogPrice.id, organizationName: input.organizationName.trim(), organizationSlug: input.organizationSlug.trim().toLowerCase(), ownerName: input.ownerName.trim(), ownerEmail: email, planSnapshot: snapshot as Prisma.InputJsonValue, amountMinor: finalAmountMinor, discountCode: discountSnapshot ? String(discountSnapshot.code) : null, discountMinor, currency: total.currency, idempotencyKey: key, accessTokenHash: createHash('sha256').update(accessToken).digest('hex') } });
        await tx.commerceOrderItem.create({ data: { orderId: order.id, itemSnapshot: snapshot as Prisma.InputJsonValue, quantity: billableEmployees, unitAmountMinor: total.monthlyMinor * total.months, totalAmountMinor: finalAmountMinor, currency: total.currency } });
        if (discountId && discountSnapshot) await this.reserveDiscountForTransaction(tx, {
          discountId,
          orderId: order.id,
          customerId: customer.id,
          discountMinor,
          originalTotalMinor: originalAmountMinor,
          finalTotalMinor: finalAmountMinor,
        });
        return order;
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      return { orderId: created.id, accessToken, status: created.status, amountMinor: created.amountMinor, currency: created.currency, employeeCount: input.employeeCount, billableEmployees };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const duplicate = await this.prisma.commerceOrder.findUnique({ where: { idempotencyKey: key } });
        if (duplicate && (duplicate.planSnapshot as { requestHash?: string }).requestHash === requestHash) {
          const duplicateToken = createHmac('sha256', accessSecret).update(`${duplicate.id}:${key}`).digest('hex');
          return { orderId: duplicate.id, accessToken: duplicateToken, status: duplicate.status, amountMinor: duplicate.amountMinor, currency: duplicate.currency, employeeCount: input.employeeCount, billableEmployees };
        }
        throw new ConflictException('IDEMPOTENCY_KEY_REUSED');
      }
      throw error;
    }
  }

  async createSubscriptionCheckoutSession(
    user: { sub: string; email: string; orgId: string | null; role: string | null; permissions: string[] },
    input: { planKey: string; priceId: string; interval: 'MONTHLY' | 'YEARLY' | 'SIX_MONTHLY'; action: SubscriptionCheckoutAction; discountCode?: string },
    suppliedIdempotencyKey?: string,
  ) {
    if (input.planKey.trim().toLowerCase() === 'enterprise' && !isPlan2SalesEnabled()) throw new ForbiddenException('PLAN_2_SALES_PENDING_OWNER_CLEARANCE');
    if (!user.orgId || !['org_admin', 'hr_manager'].includes(user.role ?? '') || !user.permissions.includes('subscriptions.billing.manage')) {
      throw new ForbiddenException('SUBSCRIPTION_BILLING_PERMISSION_REQUIRED');
    }
    if (await this.effectivePaymentProviderMode() !== 'payu') {
      throw new BadRequestException('PAYU_SUBSCRIPTION_BILLING_NOT_CONFIGURED');
    }
    await this.payuConfiguration();
    const clientKey = suppliedIdempotencyKey?.trim() ?? '';
    if (clientKey.length < 8 || clientKey.length > 120) throw new BadRequestException('INVALID_IDEMPOTENCY_KEY');
    const organizationId = user.orgId;
    const [organization, actor, current] = await Promise.all([
      this.prisma.organization.findFirst({ where: { id: organizationId, deletedAt: null, status: 'ACTIVE' } }),
      this.prisma.user.findUnique({ where: { id: user.sub }, select: { firstName: true, lastName: true, email: true } }),
      this.prisma.tenantSubscription.findUnique({ where: { organizationId }, include: { plan: true, price: true } }),
    ]);
    if (!organization || !actor) throw new NotFoundException('ORGANIZATION_OR_BILLING_USER_NOT_FOUND');
    const settings = organization.settings && typeof organization.settings === 'object' && !Array.isArray(organization.settings)
      ? organization.settings as Record<string, unknown> : {};
    const billingSettings = settings.billing && typeof settings.billing === 'object' && !Array.isArray(settings.billing)
      ? settings.billing as Record<string, unknown> : {};
    const configuredCountry = typeof billingSettings.country === 'string' ? billingSettings.country : null;
    const configuredCurrency = typeof billingSettings.currency === 'string' ? billingSettings.currency : null;
    const lockedCurrency = current?.billingCurrency ?? current?.price?.currency ?? configuredCurrency;
    const countryFromCurrency: Record<string, string> = { INR: 'IN', SAR: 'SA', AED: 'AE' };
    const persistedCountry = current?.billingCountry ?? configuredCountry ?? (lockedCurrency ? countryFromCurrency[lockedCurrency.trim().toUpperCase()] : null);
    if (!persistedCountry) throw new BadRequestException('CONFIRMED_SUBSCRIPTION_BILLING_COUNTRY_REQUIRED');
    const persistedCurrency = lockedCurrency;
    if (!persistedCurrency) throw new BadRequestException('CONFIRMED_SUBSCRIPTION_BILLING_CURRENCY_REQUIRED');
    const normalizedCountry = persistedCountry.trim().toUpperCase();
    const normalizedCurrency = persistedCurrency.trim().toUpperCase();
    const expectedCurrency = normalizedCountry === 'IN' ? 'INR' : normalizedCountry === 'SA' ? 'SAR' : normalizedCountry === 'AE' ? 'AED' : 'USD';
    if (!/^[A-Z]{2}$/.test(normalizedCountry) || normalizedCurrency !== expectedCurrency) {
      throw new BadRequestException('SUBSCRIPTION_BILLING_COUNTRY_CURRENCY_MISMATCH');
    }
    const plan = await this.prisma.subscriptionPlan.findFirst({ where: { key: input.planKey, isActive: true, product: { slug: 'hrm', isActive: true } }, include: { product: true } });
    if (!plan) throw new NotFoundException('SUBSCRIPTION_PLAN_UNAVAILABLE');
    if (!isCatalogPlanSalesEnabled(plan)) throw new ForbiddenException('PLAN_2_SALES_PENDING_OWNER_CLEARANCE');
    const price = await this.prisma.planPrice.findFirst({ where: { id: input.priceId, planId: plan.id, isActive: true, pricingKind: 'BASE', currency: normalizedCurrency } });
    if (!price || price.amountMinor <= 0) throw new BadRequestException('ACTIVE_LOCKED_CURRENCY_PRICE_REQUIRED');
    if (price.currency !== 'INR') throw new BadRequestException('PAYU_SUPPORTS_INR_ONLY');
    if (price.billingInterval !== BillingInterval.YEARLY && (price.billingInterval as string) !== 'SIX_MONTHLY') throw new BadRequestException('SUPPORTED_BILLING_CYCLE_REQUIRED');
    if (price.billingInterval !== input.interval) throw new BadRequestException('SELECTED_PRICE_INTERVAL_MISMATCH');

    const billableUsers = await this.prisma.organizationMembership.count({ where: { organizationId, user: { deletedAt: null, platformRoleId: null } } });
    const configuredUserLimit = getConfiguredUserLimit(plan.entitlements);
    const currentEntitlements = current?.entitlements && typeof current.entitlements === 'object' && !Array.isArray(current.entitlements)
      ? current.entitlements as Record<string, unknown>
      : {};
    const purchasedCapacity = currentEntitlements.additionalUserCapacity;
    const userLimit = configuredUserLimit !== null && ['RENEW', 'UPGRADE', 'SWITCH_CYCLE'].includes(input.action) &&
      typeof purchasedCapacity === 'number' && Number.isSafeInteger(purchasedCapacity) && purchasedCapacity > 0
      ? configuredUserLimit + purchasedCapacity
      : configuredUserLimit;
    if (userLimit !== null && userLimit > 2_147_483_647) {
      throw new BadRequestException('PURCHASED_USER_CAPACITY_EXCEEDS_SUPPORTED_RANGE');
    }
    if (userLimit !== null && billableUsers > userLimit) throw new BadRequestException(`This workspace has ${billableUsers} registered users, above the ${userLimit}-seat limit. Remove memberships or select a plan with enough seats before checkout.`);
    const activeEmployeeCount = await this.prisma.employeeProfile.count({ where: { organizationId, deletedAt: null, employmentStatus: { notIn: ['TERMINATED', 'RESIGNED', 'RETIRED', 'INACTIVE'] } } });
    const pricingRules = getPricingRules(plan.entitlements, normalizedCurrency);
    const minimumEmployees = Math.max(10, pricingRules.minimumBillableEmployees);
    if (activeEmployeeCount < minimumEmployees) throw new BadRequestException('MINIMUM_BILLABLE_EMPLOYEES_NOT_MET');
    const billableEmployeeQuantity = getBillableEmployeeQuantity(activeEmployeeCount, pricingRules.minimumBillableEmployees);
    const employeeLimit = getConfiguredEmployeeLimit(plan.entitlements);
    if (employeeLimit !== null && activeEmployeeCount > employeeLimit) throw new BadRequestException(`This workspace has ${activeEmployeeCount} employees, above the ${employeeLimit}-employee limit. Remove or deactivate employee records before checkout.`);
    const perUserMonthlyFeeMinor = 0;
    const priceBreakdown = calculateBillingBreakdownMinor(0, price.amountMinor, activeEmployeeCount, price.billingInterval, pricingRules);
    let amountMinor = priceBreakdown.totalMinor;
    let upgradeProration: Record<string, unknown> | null = null;
    if (input.action === 'UPGRADE') {
      if (!current?.endsAt || current.endsAt <= new Date()) throw new ConflictException('UPGRADE_REQUIRES_AN_UNEXPIRED_SUBSCRIPTION_TERM');
      const currentEntitlementsForPrice = current.entitlements && typeof current.entitlements === 'object' && !Array.isArray(current.entitlements) ? current.entitlements : current.plan.entitlements;
      const currentCycle = current.price?.billingInterval as 'MONTHLY' | 'YEARLY' | 'SIX_MONTHLY' | undefined;
      if (!current.price || !currentCycle) throw new ConflictException('UPGRADE_REQUIRES_AN_ACTIVE_CATALOG_PRICE');
      const currentRules = getPricingRules(currentEntitlementsForPrice, current.price.currency);
      const currentTotal = current.price.pricingKind === 'BASE'
        ? calculateBillingTotalMinor(0, current.price.amountMinor, activeEmployeeCount, currentCycle, currentRules)
        : calculateBillingTotalMinor(current.price.amountMinor, getPerUserMonthlyFeeMinor(currentEntitlementsForPrice), activeEmployeeCount, currentCycle, currentRules);
      const months = price.billingInterval === 'YEARLY' ? 12 : (price.billingInterval as string) === 'SIX_MONTHLY' ? 6 : 1;
      const currentMonths = currentCycle === 'YEARLY' ? 12 : (currentCycle as string) === 'SIX_MONTHLY' ? 6 : 1;
      const now = new Date();
      const targetProrated = calculateProratedAmountMinor(priceBreakdown.totalMinor, 1, months, current.startsAt, current.endsAt, now).amountMinor;
      const currentCredit = calculateProratedAmountMinor(currentTotal, 1, currentMonths, current.startsAt, current.endsAt, now).amountMinor;
      amountMinor = targetProrated - currentCredit;
      if (amountMinor <= 0) throw new BadRequestException('UPGRADE_PRORATED_AMOUNT_MUST_BE_POSITIVE');
      upgradeProration = { targetCycleAmountMinor: priceBreakdown.totalMinor, targetProratedMinor: targetProrated, currentCycleAmountMinor: currentTotal, currentCreditMinor: currentCredit, termStartsAt: current.startsAt.toISOString(), termEndsAt: current.endsAt.toISOString(), calculatedAt: now.toISOString() };
    }

    let discountMinor = 0;
    let discountSnapshot: Record<string, unknown> | null = null;
    let discountId: string | null = null;
    if (input.discountCode?.trim()) {
      const discount = await (this.prisma as any).subscriptionDiscount.findUnique({ where: { code: input.discountCode.trim().toUpperCase() } });
      const now = new Date();
      if (!discount || !discount.isActive || now < discount.startsAt || now >= discount.expiresAt ||
        !discount.eligiblePlanKeys.includes(plan.key) || (discount.eligibleCurrencies.length && !discount.eligibleCurrencies.includes(price.currency)) ||
        (discount.eligibleBillingCycles.length && !discount.eligibleBillingCycles.includes(price.billingInterval)) ||
        activeEmployeeCount < discount.minimumEmployees ||
        (discount.isFoundingOffer && !discount.foundingOfferApproved)) {
        throw new BadRequestException('DISCOUNT_INVALID_OR_INELIGIBLE');
      }
      if (discount.discountType === 'FIXED_AMOUNT' && discount.currency !== price.currency) throw new BadRequestException('DISCOUNT_CURRENCY_MISMATCH');
      if (discount.discountType === 'PERCENTAGE' && (!Number.isSafeInteger(discount.value) || discount.value < 1 || discount.value > 10_000)) throw new BadRequestException('DISCOUNT_INVALID_OR_INELIGIBLE');
      await (this.prisma as any).subscriptionDiscountRedemption?.updateMany({ where: { status: 'RESERVED', reservationExpiresAt: { lte: now } }, data: { status: 'EXPIRED', reservationExpiresAt: null } });
      const live = { OR: [{ status: 'CONFIRMED' }, { status: 'RESERVED', reservationExpiresAt: { gt: now } }] };
      const globalUses = await (this.prisma as any).subscriptionDiscountRedemption.count({ where: { discountId: discount.id, ...live } });
      const organizationUses = await (this.prisma as any).subscriptionDiscountRedemption.count({ where: { discountId: discount.id, order: { organizationId }, ...live } });
      if ((discount.maxUses !== null && globalUses >= discount.maxUses) || organizationUses >= discount.maxUsesPerCustomer) {
        throw new ConflictException('DISCOUNT_USAGE_LIMIT_REACHED');
      }
      discountMinor = discount.discountType === 'PERCENTAGE'
        ? Number((BigInt(amountMinor) * BigInt(discount.value) + 5_000n) / 10_000n)
        : discount.value;
      if (!Number.isSafeInteger(discountMinor) || discountMinor <= 0 || discountMinor >= amountMinor) throw new BadRequestException('DISCOUNT_EXCEEDS_ORDER_TOTAL');
      discountId = discount.id;
      discountSnapshot = {
        id: discount.id, code: discount.code, name: discount.name, discountType: discount.discountType,
        value: discount.value, currency: discount.currency, discountMinor,
        originalAmountMinor: amountMinor, finalAmountMinor: amountMinor - discountMinor,
        isFoundingOffer: discount.isFoundingOffer, stackingPolicy: 'NO_STACKING',
      };
      amountMinor -= discountMinor;
    }

    const lifecycle = current ? getSubscriptionLifecycle(current) : null;
    const latestChange = current ? await findLatestPlanChange(this.prisma, organizationId, current.id) : null;
    const scheduledDowngrade = parseScheduledDowngrade(latestChange);
    if (input.action === 'SUBSCRIBE') {
      const allowed = !current ||
        current.status === SubscriptionStatus.CANCELLED ||
        (current.status === SubscriptionStatus.TRIAL && lifecycle?.effectiveStatus === 'EXPIRED') ||
        (current.status === SubscriptionStatus.TRIAL && !lifecycle?.accessRestricted);
      if (!allowed) throw new ConflictException('SUBSCRIBE_REQUIRES_NO_ACTIVE_PAID_SUBSCRIPTION_OR_AN_OPEN_TRIAL');
    } else if (input.action === 'RENEW') {
      const isScheduledTarget = Boolean(scheduledDowngrade && scheduledDowngrade.targetPlanId === plan.id && current?.endsAt?.getTime() === scheduledDowngrade.effectiveAt.getTime());
      if (current?.plan.key === 'enterprise' && plan.id !== current.planId) {
        throw new ConflictException('ENTERPRISE_DOWNGRADE_NOT_ALLOWED');
      }
      const renewable = Boolean(current && lifecycle && ['ACTIVE', 'PAST_DUE'].includes(lifecycle.effectiveStatus) && (current.planId === plan.id || isScheduledTarget) && current.endsAt);
      if (!renewable) throw new ConflictException('RENEWAL_REQUIRES_THE_CURRENT_PLAN_AND_AN_EXPIRING_OR_OVERDUE_SUBSCRIPTION');
      if (isScheduledTarget && scheduledDowngrade!.seatLimit !== null && billableUsers > scheduledDowngrade!.seatLimit) throw new BadRequestException(`This workspace has ${billableUsers} registered users, above the ${scheduledDowngrade!.targetPlanName} limit of ${scheduledDowngrade!.seatLimit}. Remove memberships before renewal. No users will be deleted automatically.`);
      if (isScheduledTarget && scheduledDowngrade!.employeeLimit !== null && activeEmployeeCount > scheduledDowngrade!.employeeLimit) throw new BadRequestException(`This workspace has ${activeEmployeeCount} employees, above the ${scheduledDowngrade!.targetPlanName} limit of ${scheduledDowngrade!.employeeLimit}. Reduce employee records before renewal.`);
      if (!isScheduledTarget && current?.price?.billingInterval !== price.billingInterval) throw new BadRequestException('RENEWAL_REQUIRES_THE_CURRENT_BILLING_INTERVAL');
    } else if (input.action === 'SWITCH_CYCLE') {
      if (!current || !lifecycle || lifecycle.effectiveStatus !== 'ACTIVE' || current.status !== SubscriptionStatus.ACTIVE) {
        throw new ConflictException('BILLING_CYCLE_SWITCH_REQUIRES_AN_ACTIVE_SUBSCRIPTION');
      }
      if (plan.id !== current.planId || !current.price || current.price.currency !== price.currency || current.price.billingInterval === price.billingInterval) {
        throw new BadRequestException('BILLING_CYCLE_SWITCH_REQUIRES_THE_CURRENT_PLAN_AND_A_DIFFERENT_BILLING_INTERVAL');
      }
    } else {
      if (!current || !lifecycle || lifecycle.effectiveStatus !== 'ACTIVE' || current.status !== SubscriptionStatus.ACTIVE) {
        throw new ConflictException('UPGRADE_REQUIRES_AN_ACTIVE_SUBSCRIPTION');
      }
      if (plan.tierRank <= current.plan.tierRank) throw new BadRequestException('SELECT_A_HIGHER_RANKED_PLAN_TO_UPGRADE');
      if (!current.price || current.price.billingInterval !== price.billingInterval || current.price.currency !== price.currency) {
        throw new BadRequestException('UPGRADE_REQUIRES_A_MATCHING_CURRENT_BILLING_CYCLE_AND_CURRENCY');
      }
    }

    const idempotencyKey = `subscription:${organizationId}:${createHash('sha256').update(clientKey).digest('hex').slice(0, 48)}`;
    const requestHash = createHash('sha256').update(JSON.stringify({ organizationId, planId: plan.id, priceId: price.id, action: input.action, amountMinor, originalAmountMinor: discountSnapshot?.originalAmountMinor ?? amountMinor, discountId, billableUsers, activeEmployeeCount, billableEmployees: billableEmployeeQuantity, currentSubscriptionId: current?.id ?? null })).digest('hex');
    const secret = process.env.ORDER_ACCESS_SECRET ?? process.env.JWT_SECRET;
    if (!secret || secret.length < 32) throw new BadRequestException('ORDER_ACCESS_SECRET_NOT_CONFIGURED');

    const existingOrder = await this.prisma.commerceOrder.findUnique({ where: { idempotencyKey } });
    if (existingOrder) {
      if (existingOrder.organizationId !== organizationId || (existingOrder.planSnapshot as { requestHash?: string }).requestHash !== requestHash) throw new ConflictException('IDEMPOTENCY_KEY_REUSED');
      const accessToken = createHmac('sha256', secret).update(`${existingOrder.id}:${idempotencyKey}`).digest('hex');
      const paymentSession = await this.createPaymentSession(existingOrder.id, accessToken);
      return { orderId: existingOrder.id, accessToken, action: input.action, paymentSession };
    }

    const orderId = randomUUID();
    const token = createHmac('sha256', secret).update(`${orderId}:${idempotencyKey}`).digest('hex');
    const snapshot = {
      requestHash, purpose: 'ORGANIZATION_SUBSCRIPTION', action: input.action,
      organizationId, subscriptionId: current?.id ?? null, currentPlanId: current?.planId ?? null, currentPriceId: current?.priceId ?? null,
      planId: plan.id, planKey: plan.key, planName: plan.name, priceId: price.id,
      amountMinor, originalAmountMinor: discountSnapshot?.originalAmountMinor ?? amountMinor, discountMinor, discount: discountSnapshot,
      catalogAmountMinor: price.amountMinor, currentCycleAmountMinor: current?.price?.amountMinor ?? null,
      pricingFormulaVersion: 3, billableUsers, activeEmployeeCount, billableEmployees: billableEmployeeQuantity, employeeLimit, perUserMonthlyFeeMinor,
      pricingBreakdown: priceBreakdown, upgradeProration,
      currency: price.currency, billingInterval: price.billingInterval,
      scheduledChangeEventId: input.action === 'RENEW' && scheduledDowngrade?.targetPlanId === plan.id ? scheduledDowngrade.eventId : null,
      entitlements: (() => {
        const target = plan.entitlements && typeof plan.entitlements === 'object' && !Array.isArray(plan.entitlements)
          ? { ...(plan.entitlements as Record<string, unknown>) }
          : {};
        const currentEntitlements = current?.entitlements && typeof current.entitlements === 'object' && !Array.isArray(current.entitlements)
          ? current.entitlements as Record<string, unknown>
          : {};
        const purchasedCapacity = currentEntitlements.additionalUserCapacity;
        if (typeof purchasedCapacity === 'number' && Number.isSafeInteger(purchasedCapacity) && purchasedCapacity > 0) {
          const targetLimit = getConfiguredUserLimit(target);
          if (targetLimit === null || targetLimit + purchasedCapacity > 2_147_483_647) {
            throw new ConflictException('PURCHASED_USER_CAPACITY_CANNOT_BE_APPLIED_TO_TARGET_PLAN');
          }
          target.maxUsers = targetLimit + purchasedCapacity;
          target.additionalUserCapacity = purchasedCapacity;
        }
        return target;
      })(), tierRank: plan.tierRank,
      initiatedByUserId: user.sub,
    } as Prisma.InputJsonValue;
    const customer = await this.prisma.commerceCustomer.upsert({ where: { email: actor.email }, create: { email: actor.email, name: `${actor.firstName} ${actor.lastName}`.trim() || actor.email }, update: { name: `${actor.firstName} ${actor.lastName}`.trim() || actor.email } });
    let order;
    try {
      order = await this.prisma.$transaction(async (tx) => {
        if (discountId) {
          const lockedDiscount = await (tx as any).subscriptionDiscount.findUnique({ where: { id: discountId } });
          const now = new Date();
          const live = { OR: [{ status: 'CONFIRMED' }, { status: 'RESERVED', reservationExpiresAt: { gt: now } }] };
          const globalUses = await (tx as any).subscriptionDiscountRedemption.count({ where: { discountId, ...live } });
          const organizationUses = await (tx as any).subscriptionDiscountRedemption.count({ where: { discountId, order: { organizationId }, ...live } });
          if (!lockedDiscount || !lockedDiscount.isActive || now < lockedDiscount.startsAt || now >= lockedDiscount.expiresAt ||
            !lockedDiscount.eligiblePlanKeys.includes(plan.key) ||
            (lockedDiscount.eligibleCurrencies.length > 0 && !lockedDiscount.eligibleCurrencies.includes(price.currency)) ||
            (lockedDiscount.eligibleBillingCycles.length > 0 && !lockedDiscount.eligibleBillingCycles.includes(price.billingInterval)) ||
            activeEmployeeCount < lockedDiscount.minimumEmployees ||
            (lockedDiscount.isFoundingOffer && !lockedDiscount.foundingOfferApproved) ||
            (lockedDiscount.maxUses !== null && globalUses >= lockedDiscount.maxUses) ||
            organizationUses >= lockedDiscount.maxUsesPerCustomer ||
            lockedDiscount.discountType !== discountSnapshot?.discountType || lockedDiscount.value !== discountSnapshot?.value) {
            throw new ConflictException('DISCOUNT_CHANGED_OR_USAGE_LIMIT_REACHED');
          }
        }
        const created = await tx.commerceOrder.create({ data: {
          id: orderId, customerId: customer.id, productId: plan.product!.id, planId: plan.id, priceId: price.id,
          organizationId, organizationName: organization.name, organizationSlug: organization.slug,
          ownerName: `${actor.firstName} ${actor.lastName}`.trim() || actor.email, ownerEmail: actor.email,
          planSnapshot: snapshot, amountMinor, discountCode: discountSnapshot ? String(discountSnapshot.code) : null,
          discountMinor, currency: price.currency,
          idempotencyKey, accessTokenHash: createHash('sha256').update(token).digest('hex'),
        } });
        await tx.commerceOrderItem.create({ data: { orderId: created.id, itemSnapshot: snapshot, quantity: 1, unitAmountMinor: amountMinor, totalAmountMinor: amountMinor, currency: price.currency } });
        if (discountId && discountSnapshot) {
          await this.reserveDiscountForTransaction(tx, {
            discountId,
            orderId: created.id,
            customerId: customer.id,
            organizationId,
            discountMinor,
            originalTotalMinor: discountSnapshot.originalAmountMinor as number,
            finalTotalMinor: amountMinor,
          });
        }
        return created;
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const duplicate = await this.prisma.commerceOrder.findFirst({ where: { organizationId, status: CommerceOrderStatus.PENDING_PAYMENT }, orderBy: { createdAt: 'desc' } });
        if (duplicate && (duplicate.planSnapshot as { requestHash?: string }).requestHash === requestHash) {
          const duplicateToken = createHmac('sha256', secret).update(`${duplicate.id}:${duplicate.idempotencyKey}`).digest('hex');
          return { orderId: duplicate.id, accessToken: duplicateToken, action: input.action, paymentSession: await this.createPaymentSession(duplicate.id, duplicateToken) };
        }
        throw new ConflictException('A subscription payment is already pending for this organization');
      }
      throw error;
    }
    const paymentSession = await this.createPaymentSession(order.id, token);
    return { orderId: order.id, accessToken: token, action: input.action, paymentSession };
  }

  async createAdditionalUserCheckoutSession(
    user: { sub: string; email: string; orgId: string | null; role: string | null; permissions: string[] },
    quantity: number,
    suppliedIdempotencyKey?: string,
    capacityType: 'USER' | 'EMPLOYEE' = 'USER',
  ) {
    if (!user.orgId || !['org_admin', 'hr_manager'].includes(user.role ?? '') || !user.permissions.includes('subscriptions.billing.manage')) {
      throw new ForbiddenException('SUBSCRIPTION_BILLING_PERMISSION_REQUIRED');
    }
    if (await this.effectivePaymentProviderMode() !== 'payu') {
      throw new BadRequestException('PAYU_SUBSCRIPTION_BILLING_NOT_CONFIGURED');
    }
    await this.payuConfiguration();
    const clientKey = suppliedIdempotencyKey?.trim() ?? '';
    if (clientKey.length < 8 || clientKey.length > 120) throw new BadRequestException('INVALID_IDEMPOTENCY_KEY');
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 2_147_483_647) {
      throw new BadRequestException('ADDITIONAL_USER_QUANTITY_INVALID');
    }

    const organizationId = user.orgId;
    const [organization, actor, current] = await Promise.all([
      this.prisma.organization.findFirst({ where: { id: organizationId, deletedAt: null, status: 'ACTIVE' } }),
      this.prisma.user.findUnique({ where: { id: user.sub }, select: { firstName: true, lastName: true, email: true } }),
      this.prisma.tenantSubscription.findUnique({
        where: { organizationId },
        include: { plan: { include: { product: true } }, price: true },
      }),
    ]);
    if (!organization || !actor) throw new NotFoundException('ORGANIZATION_OR_BILLING_USER_NOT_FOUND');
    const lifecycle = current ? getSubscriptionLifecycle(current) : null;
    if (!current || current.status !== SubscriptionStatus.ACTIVE || lifecycle?.effectiveStatus !== 'ACTIVE' ||
      !current.price || !current.plan.isActive || !current.plan.product || !current.plan.product.isActive ||
      !['professional', 'enterprise'].includes(current.plan.key)) {
      throw new ConflictException('ADDITIONAL_USER_PURCHASE_REQUIRES_AN_ACTIVE_PROFESSIONAL_OR_ENTERPRISE_SUBSCRIPTION');
    }
    const productId = current.plan.product.id;
    if (!['INR', 'USD', 'SAR', 'AED'].includes(current.price.currency) ||
      (current.price.billingInterval !== BillingInterval.MONTHLY && current.price.billingInterval !== BillingInterval.YEARLY && (current.price.billingInterval as string) !== 'SIX_MONTHLY')) {
      throw new BadRequestException('ADDITIONAL_USER_PRICE_REQUIRES_AN_ACTIVE_SUPPORTED_BILLING_CYCLE');
    }
    if (current.price.currency !== 'INR') throw new BadRequestException('PAYU_SUPPORTS_INR_ONLY');
    if (!current.startsAt || !current.endsAt || current.endsAt <= new Date()) throw new ConflictException('ADDITIONAL_USER_PURCHASE_REQUIRES_A_FUTURE_SUBSCRIPTION_TERM');

    const entitlements = current.entitlements && typeof current.entitlements === 'object' && !Array.isArray(current.entitlements)
      ? current.entitlements as Record<string, unknown>
      : current.plan.entitlements && typeof current.plan.entitlements === 'object' && !Array.isArray(current.plan.entitlements)
        ? current.plan.entitlements as Record<string, unknown>
        : {};
    const currentLimit = capacityType === 'EMPLOYEE' ? getConfiguredEmployeeLimit(entitlements) : getConfiguredUserLimit(entitlements);
    const purchaseKey = capacityType === 'EMPLOYEE' ? 'additionalEmployeeCapacity' : 'additionalUserCapacity';
    const capacityName = capacityType === 'EMPLOYEE' ? 'EMPLOYEE' : 'USER';
    const purchasedCapacity = typeof entitlements[purchaseKey] === 'number' && Number.isSafeInteger(entitlements[purchaseKey]) ? entitlements[purchaseKey] as number : 0;
    if (currentLimit === null) throw new BadRequestException(`ADDITIONAL_${capacityName}_CAPACITY_LIMIT_UNAVAILABLE`);
    const totalCapacity = currentLimit === null ? null : currentLimit + purchasedCapacity;
    if (totalCapacity === null || totalCapacity + quantity > 2_147_483_647) {
      throw new BadRequestException(`ADDITIONAL_${capacityName}_CAPACITY_LIMIT_UNAVAILABLE_OR_EXCEEDED`);
    }
    const activeEmployees = capacityType === 'EMPLOYEE' ? await this.prisma.employeeProfile.count({ where: { organizationId, deletedAt: null, employmentStatus: { notIn: ['TERMINATED', 'RESIGNED', 'RETIRED', 'INACTIVE'] } } }) : null;
    if (capacityType === 'EMPLOYEE' && activeEmployees !== null && activeEmployees > currentLimit + purchasedCapacity) throw new ConflictException('CURRENT_EMPLOYEE_USAGE_EXCEEDS_PURCHASED_CAPACITY');
    const interval = current.price.billingInterval as 'MONTHLY' | 'YEARLY' | 'SIX_MONTHLY';
    const addOnPrice = await (this.prisma.planPrice as any).findFirst({
      where: { planId: current.planId, isActive: true, currency: current.price.currency, billingInterval: interval, pricingKind: 'ADD_ON', amountMinor: { gt: 0 } },
      orderBy: { version: 'desc' },
    });
    if (!addOnPrice) throw new BadRequestException('ADDITIONAL_USER_PRICE_NOT_CONFIGURED_FOR_LOCKED_CURRENCY_AND_CYCLE');
    const periodMonths = interval === 'YEARLY' ? 12 : interval === 'SIX_MONTHLY' ? 6 : 1;
    const calculatedAt = new Date();
    const proration = calculateProratedAmountMinor(addOnPrice.amountMinor, quantity, periodMonths, current.startsAt, current.endsAt, calculatedAt);
    const unitAmountMinor = calculateProratedAmountMinor(addOnPrice.amountMinor, 1, periodMonths, current.startsAt, current.endsAt, calculatedAt).amountMinor;
    const pricingRules = getPricingRules(entitlements, current.price?.currency);
    const taxRateBasisPoints = pricingRules.taxRateBasisPoints ?? 0;
    const taxMinor = taxRateBasisPoints === 0 ? 0 : pricingRules.taxMode === 'INCLUSIVE'
      ? proration.amountMinor - Number((BigInt(proration.amountMinor) * 10_000n + BigInt(10_000 + taxRateBasisPoints) / 2n) / BigInt(10_000 + taxRateBasisPoints))
      : Number((BigInt(proration.amountMinor) * BigInt(taxRateBasisPoints) + 5_000n) / 10_000n);
    const amountMinor = pricingRules.taxMode === 'INCLUSIVE' ? proration.amountMinor : proration.amountMinor + taxMinor;
    if (amountMinor <= 0 || amountMinor > 2_147_483_647 || unitAmountMinor > 2_147_483_647) throw new BadRequestException('ADDITIONAL_USER_PRORATED_AMOUNT_OUT_OF_RANGE');
    const secret = process.env.ORDER_ACCESS_SECRET ?? process.env.JWT_SECRET;
    if (!secret || secret.length < 32) throw new BadRequestException('ORDER_ACCESS_SECRET_NOT_CONFIGURED');

    const requestHash = createHash('sha256').update(JSON.stringify({
      organizationId, subscriptionId: current.id, planId: current.planId, priceId: current.priceId, capacityType,
      quantity, addOnPriceId: addOnPrice.id, perUserMonthlyFeeMinor: addOnPrice.amountMinor, interval, amountMinor,
      startsAt: current.startsAt, endsAt: current.endsAt, calculatedAt,
    })).digest('hex');
    const idempotencyKey = `subscription-addon:${organizationId}:${createHash('sha256').update(clientKey).digest('hex').slice(0, 48)}`;
    const existingOrder = await this.prisma.commerceOrder.findUnique({ where: { idempotencyKey } });
    if (existingOrder) {
      if (existingOrder.organizationId !== organizationId ||
        (existingOrder.planSnapshot as { requestHash?: string }).requestHash !== requestHash) {
        throw new ConflictException('IDEMPOTENCY_KEY_REUSED');
      }
      const accessToken = createHmac('sha256', secret).update(`${existingOrder.id}:${idempotencyKey}`).digest('hex');
      return {
        orderId: existingOrder.id,
        accessToken,
        quantity,
        paymentSession: await this.createPaymentSession(existingOrder.id, accessToken),
      };
    }

    const snapshot = {
      requestHash,
      purpose: capacityType === 'EMPLOYEE' ? 'ADDITIONAL_EMPLOYEE_CAPACITY' : 'ADDITIONAL_USER_CAPACITY',
      capacityType,
      organizationId,
      subscriptionId: current.id,
      planId: current.planId,
      planKey: current.plan.key,
      planName: current.plan.name,
      priceId: current.priceId,
      quantity,
      activeEmployeesAtCheckout: activeEmployees,
      currentPurchasedCapacity: purchasedCapacity,
      currentUserLimit: currentLimit,
      perUserMonthlyFeeMinor: addOnPrice.amountMinor,
      addOnPriceId: addOnPrice.id,
      unitAmountMinor,
      proratedSubtotalMinor: proration.amountMinor,
      taxMode: pricingRules.taxMode,
      taxRateBasisPoints,
      taxMinor,
      amountMinor,
      currency: current.price.currency,
      billingInterval: interval,
      originalSeatCount: capacityType === 'EMPLOYEE' ? currentLimit + purchasedCapacity : currentLimit,
      newSeatCount: (capacityType === 'EMPLOYEE' ? currentLimit + purchasedCapacity : currentLimit) + quantity,
      prorationPeriod: { startsAt: current.startsAt.toISOString(), endsAt: current.endsAt.toISOString(), remainingMilliseconds: proration.remainingMilliseconds, periodMilliseconds: proration.periodMilliseconds, rounding: proration.rounding },
      calculatedAt: calculatedAt.toISOString(),
      initiatedByUserId: user.sub,
    } as Prisma.InputJsonValue;
    const orderId = randomUUID();
    const accessToken = createHmac('sha256', secret).update(`${orderId}:${idempotencyKey}`).digest('hex');
    const customer = await this.prisma.commerceCustomer.upsert({
      where: { email: actor.email },
      create: { email: actor.email, name: `${actor.firstName} ${actor.lastName}`.trim() || actor.email },
      update: { name: `${actor.firstName} ${actor.lastName}`.trim() || actor.email },
    });
    let order;
    try {
      order = await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw<Array<{ id: string }>>`
          SELECT "id" FROM "TenantSubscription"
          WHERE "organizationId" = ${organizationId}
          FOR UPDATE
        `;
        const pendingOrders = await tx.commerceOrder.findMany({ where: { organizationId, status: CommerceOrderStatus.PENDING_PAYMENT }, select: { planSnapshot: true } });
        if (pendingOrders.some((pending) => ['ADDITIONAL_USER_CAPACITY', 'ADDITIONAL_EMPLOYEE_CAPACITY'].includes((pending.planSnapshot as { purpose?: string }).purpose ?? '')) ) {
          throw new ConflictException('AN_ADDITIONAL_CAPACITY_PAYMENT_IS_ALREADY_PENDING');
        }
        const lockedSubscription = await tx.tenantSubscription.findUnique({ where: { organizationId }, select: { id: true, updatedAt: true, status: true, planId: true, priceId: true } });
        if (!lockedSubscription || lockedSubscription.id !== current!.id || lockedSubscription.updatedAt.getTime() !== current!.updatedAt.getTime() || lockedSubscription.status !== SubscriptionStatus.ACTIVE || lockedSubscription.planId !== current!.planId || lockedSubscription.priceId !== current!.priceId) {
          throw new ConflictException('ADDITIONAL_USER_SUBSCRIPTION_CHANGED_RETRY_CHECKOUT');
        }
        const created = await tx.commerceOrder.create({ data: {
          id: orderId,
          customerId: customer.id,
          productId,
          planId: current.planId,
          priceId: current.priceId!,
          organizationId,
          organizationName: organization.name,
          organizationSlug: organization.slug,
          ownerName: `${actor.firstName} ${actor.lastName}`.trim() || actor.email,
          ownerEmail: actor.email,
          planSnapshot: snapshot,
          amountMinor,
          currency: current.price!.currency,
          idempotencyKey,
          accessTokenHash: createHash('sha256').update(accessToken).digest('hex'),
        } });
        await tx.commerceOrderItem.create({ data: {
          orderId: created.id,
          itemSnapshot: snapshot,
          quantity,
          unitAmountMinor,
          totalAmountMinor: amountMinor,
          currency: current.price!.currency,
        } });
        return created;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const duplicate = await this.prisma.commerceOrder.findUnique({ where: { idempotencyKey } });
        if (duplicate && duplicate.organizationId === organizationId &&
          (duplicate.planSnapshot as { requestHash?: string }).requestHash === requestHash) {
          const duplicateToken = createHmac('sha256', secret).update(`${duplicate.id}:${idempotencyKey}`).digest('hex');
          return {
            orderId: duplicate.id,
            accessToken: duplicateToken,
            quantity,
            paymentSession: await this.createPaymentSession(duplicate.id, duplicateToken),
          };
        }
      }
      throw error;
    }
    return {
      orderId: order.id,
      accessToken,
      quantity,
      paymentSession: await this.createPaymentSession(order.id, accessToken),
    };
  }

  async createPaymentSession(orderId: string, accessToken: string) {
    const order = await this.prisma.commerceOrder.findUnique({ where: { id: orderId } });
    if (!order) throw new NotFoundException('ORDER_NOT_FOUND');
    if (createHash('sha256').update(accessToken).digest('hex') !== order.accessTokenHash) throw new UnauthorizedException();
    if (order.status !== CommerceOrderStatus.PENDING_PAYMENT) throw new ConflictException('ORDER_NOT_PAYABLE');
    const planSnapshot = order.planSnapshot as { planKey?: string } | null;
    if (planSnapshot?.planKey?.toLowerCase() === 'enterprise' && !isPlan2SalesEnabled()) throw new ForbiddenException('PLAN_2_SALES_PENDING_OWNER_CLEARANCE');
    const mode = await this.effectivePaymentProviderMode();
    if (order.organizationId && mode !== 'payu') throw new BadRequestException('PAYU_REQUIRED_FOR_SUBSCRIPTION_PAYMENT');
    if (mode === 'disabled') throw new BadRequestException('PAYMENT_PROVIDER_DISABLED');
    if (mode === 'payu') return this.createPayuPaymentSession(order);
    if (mode !== 'sandbox' || process.env.NODE_ENV === 'production') throw new BadRequestException('SANDBOX_PAYMENTS_DISABLED');
    const previous = await this.prisma.commercePayment.findFirst({ where: { orderId, provider: 'sandbox', status: CommercePaymentStatus.PENDING } });
    if (previous) return { provider: 'sandbox', paymentId: previous.providerPaymentId, checkoutUrl: previous.checkoutUrl, amountMinor: previous.amountMinor, currency: previous.currency };
    const paymentId = `sandbox_${randomUUID()}`;
    const base = (process.env.PUBLIC_APP_URL ?? 'http://localhost:3000').replace(/\/$/, '');
    const payment = await this.prisma.commercePayment.create({ data: { orderId, provider: 'sandbox', providerPaymentId: paymentId, checkoutUrl: `${base}/checkout/sandbox?paymentId=${encodeURIComponent(paymentId)}`, amountMinor: order.amountMinor, currency: order.currency, status: CommercePaymentStatus.PENDING } });
    return { provider: 'sandbox', paymentId: payment.providerPaymentId, checkoutUrl: payment.checkoutUrl, amountMinor: payment.amountMinor, currency: payment.currency };
  }

  async createAiTokenPurchasePayment(input: { purchaseId: string; amountMinor: number; currency: string; organizationName: string; ownerName: string; ownerEmail: string }) {
    if (!await this.isAiTokenPaymentReady()) throw new BadRequestException('AI_TOKEN_PURCHASE_PAYMENT_UNAVAILABLE');
    const config = await this.payuConfiguration();
    if (input.currency !== 'INR') throw new BadRequestException('PAYU_SUPPORTS_INR_ONLY');
    const purchases = await this.prisma.$queryRaw<Array<{ providerPaymentId: string | null; status: string }>>`SELECT "providerPaymentId", "status" FROM "AiTokenPurchase" WHERE "id" = ${input.purchaseId} LIMIT 1`;
    const purchase = purchases[0];
    if (!purchase || purchase.status !== 'PENDING') throw new ConflictException('AI_TOKEN_PURCHASE_NOT_PAYABLE');
    const paymentId = purchase.providerPaymentId ?? randomBytes(12).toString('hex');
    if (!purchase.providerPaymentId) await this.prisma.$executeRaw`UPDATE "AiTokenPurchase" SET "providerPaymentId" = ${paymentId} WHERE "id" = ${input.purchaseId} AND "status" = 'PENDING' AND "providerPaymentId" IS NULL`;
    const [firstName = '', ...lastName] = input.ownerName.trim().split(/\s+/);
    const fields: Record<string, string> = {
      key: config.merchantKey,
      txnid: paymentId,
      amount: minorToPayuAmount(input.amountMinor),
      productinfo: `People Pilot Ally AI tokens - ${input.organizationName}`.slice(0, 100),
      firstname: firstName.slice(0, 60),
      lastname: lastName.join(' ').slice(0, 60),
      email: input.ownerEmail,
      udf1: `ai-token:${input.purchaseId}`,
      udf2: '', udf3: '', udf4: '', udf5: '',
      surl: config.successUrl,
      furl: config.failureUrl,
    };
    fields.hash = payuRequestHash(fields, config.merchantSalt);
    return { provider: 'payu', paymentId, checkoutUrl: config.paymentUrl, amountMinor: input.amountMinor, currency: input.currency, fields };
  }

  private async createPayuPaymentSession(order: { id: string; orderId?: never; amountMinor: number; currency: string; ownerName: string; ownerEmail: string; organizationName: string }) {
    const config = await this.payuConfiguration();
    if (order.currency !== 'INR') throw new BadRequestException('PAYU_SUPPORTS_INR_ONLY');
    const previous = await this.prisma.commercePayment.findFirst({ where: { orderId: order.id, provider: 'payu', status: { in: [CommercePaymentStatus.CREATED, CommercePaymentStatus.PENDING] } } });
    const paymentId = previous?.providerPaymentId ?? randomBytes(12).toString('hex');
    if (!previous) await this.prisma.commercePayment.create({ data: { orderId: order.id, provider: 'payu', providerPaymentId: paymentId, checkoutUrl: config.paymentUrl, amountMinor: order.amountMinor, currency: order.currency, status: CommercePaymentStatus.PENDING } });
    const [firstName = '', ...lastName] = order.ownerName.trim().split(/\s+/);
    const fields: Record<string, string> = {
      key: config.merchantKey,
      txnid: paymentId,
      amount: minorToPayuAmount(order.amountMinor),
      productinfo: `People Pilot ${order.organizationName}`.slice(0, 100),
      firstname: firstName.slice(0, 60),
      lastname: lastName.join(' ').slice(0, 60),
      email: order.ownerEmail,
      udf1: order.id,
      udf2: '', udf3: '', udf4: '', udf5: '',
      surl: config.successUrl,
      furl: config.failureUrl,
    };
    fields.hash = payuRequestHash(fields, config.merchantSalt);
    return { provider: 'payu', paymentId, checkoutUrl: config.paymentUrl, amountMinor: order.amountMinor, currency: order.currency, fields };
  }

  async completeSandboxPayment(paymentId: string, status: 'SUCCEEDED' | 'FAILED' | 'CANCELLED') {
    if (await this.effectivePaymentProviderMode() !== 'sandbox' || process.env.NODE_ENV === 'production') throw new NotFoundException();
    const payment = await this.prisma.commercePayment.findUnique({ where: { providerPaymentId: paymentId } });
    if (!payment) throw new NotFoundException('PAYMENT_NOT_FOUND');
    const event: PaymentEvent = { eventId: `sandbox_${randomUUID()}`, paymentId, orderId: payment.orderId, status, amountMinor: payment.amountMinor, currency: payment.currency };
    const body = Buffer.from(JSON.stringify(event));
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const secret = process.env.PAYMENT_WEBHOOK_SECRET;
    if (!secret || secret.length < 32) throw new BadRequestException('SANDBOX_WEBHOOK_SECRET_NOT_CONFIGURED');
    const signature = createHmac('sha256', secret).update(timestamp).update('.').update(body).digest('hex');
    return this.processWebhook('sandbox', body, timestamp, signature);
  }

  private async verifyPayuTransaction(transactionId: string, expectedAmountMinor: number, expectedPayuReference?: string) {
    const config = await this.payuConfiguration();
    const command = 'verify_payment';
    const hash = payuCommandHash(config.merchantKey, command, transactionId, config.merchantSalt);
    const body = new URLSearchParams({ key: config.merchantKey, command, var1: transactionId, hash });
    let response: Response;
    try {
      response = await fetch(config.verifyPaymentUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body,
        signal: AbortSignal.timeout(10000),
      });
    } catch {
      throw new BadGatewayException('PAYU_VERIFICATION_UNAVAILABLE');
    }
    if (!response.ok) throw new BadGatewayException('PAYU_VERIFICATION_UNAVAILABLE');
    let result: any;
    try { result = await response.json(); } catch { throw new BadGatewayException('PAYU_VERIFICATION_INVALID_RESPONSE'); }
    if (String(result?.status) !== '1') throw new BadGatewayException('PAYU_VERIFICATION_REJECTED');
    const detail = result?.transaction_details?.[transactionId];
    if (!detail || detail.txnid !== transactionId || payuAmountToMinor(detail.amount) !== expectedAmountMinor) {
      throw new BadGatewayException('PAYU_VERIFICATION_MISMATCH');
    }
    if (expectedPayuReference && detail.mihpayid && String(detail.mihpayid) !== expectedPayuReference) {
      throw new BadGatewayException('PAYU_VERIFICATION_MISMATCH');
    }
    const status = String(detail.status ?? '').toLowerCase();
    const unmapped = String(detail.unmappedstatus ?? '').toLowerCase();
    if (status === 'success' && unmapped === 'captured') return { status: 'SUCCEEDED' as const, providerReference: String(detail.mihpayid ?? '') };
    if (status === 'cancelled' || status === 'canceled' || unmapped === 'cancelled' || unmapped === 'canceled') return { status: 'CANCELLED' as const, providerReference: String(detail.mihpayid ?? '') };
    if (status === 'failure' || status === 'failed') return { status: 'FAILED' as const, providerReference: String(detail.mihpayid ?? '') };
    if (status === 'pending' || status === 'initiated' || (status === 'success' && unmapped !== 'captured')) return { status: 'PENDING' as const, providerReference: String(detail.mihpayid ?? '') };
    throw new BadGatewayException('PAYU_VERIFICATION_STATUS_UNKNOWN');
  }

  private async applyVerifiedAdditionalUserOrder(
    tx: Prisma.TransactionClient,
    order: Prisma.CommerceOrderGetPayload<Prisma.CommerceOrderDefaultArgs>,
  ) {
    const snapshot = order.planSnapshot as Partial<AdditionalUserCheckoutSnapshot> & {
      requestHash?: string;
      currentUserLimit?: number;
    };
    const isEmployeeCapacity = snapshot.purpose === 'ADDITIONAL_EMPLOYEE_CAPACITY';
    if ((snapshot.purpose !== 'ADDITIONAL_USER_CAPACITY' && snapshot.purpose !== 'ADDITIONAL_EMPLOYEE_CAPACITY') || !order.organizationId ||
      order.organizationId !== snapshot.organizationId || !snapshot.subscriptionId ||
      !snapshot.planId || !snapshot.priceId || !snapshot.addOnPriceId || !snapshot.billingInterval ||
      typeof snapshot.quantity !== 'number' || !Number.isSafeInteger(snapshot.quantity) || snapshot.quantity < 1 ||
      typeof snapshot.perUserMonthlyFeeMinor !== 'number' || !Number.isSafeInteger(snapshot.perUserMonthlyFeeMinor) || snapshot.perUserMonthlyFeeMinor <= 0 ||
      typeof snapshot.unitAmountMinor !== 'number' || !Number.isSafeInteger(snapshot.unitAmountMinor) || snapshot.unitAmountMinor <= 0 ||
      (snapshot.proratedSubtotalMinor !== undefined && (!Number.isSafeInteger(snapshot.proratedSubtotalMinor) || snapshot.proratedSubtotalMinor <= 0)) ||
      (snapshot.taxMode !== undefined && snapshot.taxMode !== 'INCLUSIVE' && snapshot.taxMode !== 'EXCLUSIVE') || (snapshot.taxRateBasisPoints !== undefined && (!Number.isSafeInteger(snapshot.taxRateBasisPoints) || snapshot.taxRateBasisPoints < 0)) || (snapshot.taxMinor !== undefined && (!Number.isSafeInteger(snapshot.taxMinor) || snapshot.taxMinor < 0)) ||
      typeof snapshot.amountMinor !== 'number' || !Number.isSafeInteger(snapshot.amountMinor) || snapshot.amountMinor <= 0 ||
      typeof snapshot.originalSeatCount !== 'number' || !Number.isSafeInteger(snapshot.originalSeatCount) ||
      snapshot.newSeatCount !== snapshot.originalSeatCount + snapshot.quantity ||
      !snapshot.prorationPeriod || !Number.isFinite(Date.parse(snapshot.prorationPeriod.startsAt)) ||
      !Number.isFinite(Date.parse(snapshot.prorationPeriod.endsAt)) ||
      typeof snapshot.calculatedAt !== 'string' || !Number.isFinite(Date.parse(snapshot.calculatedAt)) ||
      order.planId !== snapshot.planId || order.priceId !== snapshot.priceId ||
      order.amountMinor !== snapshot.amountMinor || order.currency !== snapshot.currency ||
      order.amountMinor <= 0) {
      throw new ConflictException('ADDITIONAL_USER_ORDER_SNAPSHOT_INVALID');
    }

    const months = snapshot.billingInterval === 'YEARLY' ? 12 : snapshot.billingInterval === 'SIX_MONTHLY' ? 6 : 1;
    const periodStart = new Date(snapshot.prorationPeriod.startsAt);
    const periodEnd = new Date(snapshot.prorationPeriod.endsAt);
    const calculatedAt = new Date(snapshot.calculatedAt);
    const expected = calculateProratedAmountMinor(snapshot.perUserMonthlyFeeMinor, snapshot.quantity, months, periodStart, periodEnd, calculatedAt);
    const expectedUnit = calculateProratedAmountMinor(snapshot.perUserMonthlyFeeMinor, 1, months, periodStart, periodEnd, calculatedAt);
    const taxMode = snapshot.taxMode ?? 'EXCLUSIVE';
    const taxRateBasisPoints = snapshot.taxRateBasisPoints ?? 0;
    const expectedTax = taxRateBasisPoints ? taxMode === 'INCLUSIVE'
      ? expected.amountMinor - Number((BigInt(expected.amountMinor) * 10_000n + BigInt(10_000 + taxRateBasisPoints) / 2n) / BigInt(10_000 + taxRateBasisPoints))
      : Number((BigInt(expected.amountMinor) * BigInt(taxRateBasisPoints) + 5_000n) / 10_000n) : 0;
    const expectedTotal = taxMode === 'INCLUSIVE' ? expected.amountMinor : expected.amountMinor + expectedTax;
    if (expected.amountMinor !== (snapshot.proratedSubtotalMinor ?? expected.amountMinor) || expectedTotal !== snapshot.amountMinor || expectedTax !== (snapshot.taxMinor ?? 0) || expectedUnit.amountMinor !== snapshot.unitAmountMinor ||
      expected.remainingMilliseconds !== snapshot.prorationPeriod.remainingMilliseconds || expected.periodMilliseconds !== snapshot.prorationPeriod.periodMilliseconds) {
      throw new ConflictException('ADDITIONAL_USER_ORDER_AMOUNT_MISMATCH');
    }
    await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "TenantSubscription"
      WHERE "organizationId" = ${order.organizationId}
      FOR UPDATE
    `;
    const current = await tx.tenantSubscription.findUnique({
      where: { organizationId: order.organizationId },
      include: { plan: { include: { product: true } }, price: true },
    });
    const lifecycle = current ? getSubscriptionLifecycle(current) : null;
    if (!current || current.id !== snapshot.subscriptionId || current.planId !== snapshot.planId ||
      current.priceId !== snapshot.priceId || current.status !== SubscriptionStatus.ACTIVE ||
      lifecycle?.effectiveStatus !== 'ACTIVE' || !current.price ||
      current.price.currency !== snapshot.currency ||
      current.price.billingInterval !== snapshot.billingInterval ||
      !['professional', 'enterprise'].includes(current.plan.key) ||
      !current.plan.isActive || !current.plan.product?.isActive) {
      throw new ConflictException('ADDITIONAL_USER_SUBSCRIPTION_CHANGED');
    }

    const stored = current.entitlements ?? current.plan.entitlements;
    const entitlements = stored && typeof stored === 'object' && !Array.isArray(stored)
      ? stored as Record<string, unknown>
      : {};
    const capacityType = isEmployeeCapacity ? 'EMPLOYEE' : 'USER';
    const purchaseKey = isEmployeeCapacity ? 'additionalEmployeeCapacity' : 'additionalUserCapacity';
    const currentLimit = isEmployeeCapacity ? getConfiguredEmployeeLimit(entitlements) : getConfiguredUserLimit(entitlements);
    const currentPurchase = entitlements[purchaseKey] ?? 0;
    const comparisonLimit = isEmployeeCapacity && currentLimit !== null ? currentLimit + (typeof currentPurchase === 'number' ? currentPurchase : 0) : currentLimit;
    if (currentLimit === null || !Number.isSafeInteger(currentPurchase) ||
      typeof currentPurchase !== 'number' || currentPurchase < 0 ||
      comparisonLimit !== snapshot.originalSeatCount ||
      comparisonLimit + snapshot.quantity > 2_147_483_647 ||
      currentPurchase + snapshot.quantity > 2_147_483_647) {
      throw new ConflictException('ADDITIONAL_USER_CAPACITY_CHANGED');
    }
    const nextEntitlements = (isEmployeeCapacity
      ? { ...entitlements, additionalEmployeeCapacity: currentPurchase + snapshot.quantity }
      : { ...entitlements, maxUsers: currentLimit + snapshot.quantity, additionalUserCapacity: currentPurchase + snapshot.quantity }) as Prisma.InputJsonValue;
    const updated = await tx.tenantSubscription.updateMany({
      where: {
        id: current.id,
        planId: snapshot.planId,
        priceId: snapshot.priceId,
        updatedAt: current.updatedAt,
      },
      data: { entitlements: nextEntitlements },
    });
    if (updated.count !== 1) throw new ConflictException('ADDITIONAL_USER_CAPACITY_CHANGED_RETRY_PAYMENT_CONFIRMATION');

    await tx.tenantSubscriptionEvent.create({ data: {
      organizationId: order.organizationId,
      subscriptionId: current.id,
      actorId: snapshot.initiatedByUserId,
      action: isEmployeeCapacity ? 'subscription.addon_employees.payment_verified' : 'subscription.addon_users.payment_verified',
      oldValues: isEmployeeCapacity ? { maxEmployees: currentLimit, additionalEmployeeCapacity: currentPurchase } as Prisma.InputJsonValue : { maxUsers: currentLimit, additionalUserCapacity: currentPurchase } as Prisma.InputJsonValue,
      newValues: {
        capacityType,
        capacityLimit: comparisonLimit + snapshot.quantity,
        additionalEmployeeCapacity: isEmployeeCapacity ? currentPurchase + snapshot.quantity : undefined,
        additionalUserCapacity: isEmployeeCapacity ? undefined : currentPurchase + snapshot.quantity,
        maxUsers: isEmployeeCapacity ? undefined : currentLimit + snapshot.quantity,
        quantity: snapshot.quantity,
        originalSeatCount: currentLimit,
        newSeatCount: currentLimit + snapshot.quantity,
        unitRateMinor: snapshot.perUserMonthlyFeeMinor,
        amountMinor: snapshot.amountMinor,
        proratedSubtotalMinor: snapshot.proratedSubtotalMinor,
        taxMode: snapshot.taxMode,
        taxRateBasisPoints: snapshot.taxRateBasisPoints,
        taxMinor: snapshot.taxMinor,
        currency: snapshot.currency,
        billingInterval: snapshot.billingInterval,
        prorationPeriod: snapshot.prorationPeriod,
        calculatedAt: snapshot.calculatedAt,
        orderId: order.id,
      } as Prisma.InputJsonValue,
    } });
    await tx.auditLog.create({ data: {
      userId: snapshot.initiatedByUserId,
      organizationId: order.organizationId,
      action: isEmployeeCapacity ? 'subscription.addon_employees.payment_verified' : 'subscription.addon_users.payment_verified',
      entityType: 'TenantSubscription',
      entityId: current.id,
      oldValues: isEmployeeCapacity ? { maxEmployees: currentLimit, additionalEmployeeCapacity: currentPurchase } as Prisma.InputJsonValue : { maxUsers: currentLimit, additionalUserCapacity: currentPurchase } as Prisma.InputJsonValue,
      newValues: {
        capacityType,
        capacityLimit: comparisonLimit + snapshot.quantity,
        additionalEmployeeCapacity: isEmployeeCapacity ? currentPurchase + snapshot.quantity : undefined,
        additionalUserCapacity: isEmployeeCapacity ? undefined : currentPurchase + snapshot.quantity,
        maxUsers: isEmployeeCapacity ? undefined : currentLimit + snapshot.quantity,
        quantity: snapshot.quantity,
        amountMinor: snapshot.amountMinor,
        currency: snapshot.currency,
        orderId: order.id,
      } as Prisma.InputJsonValue,
    } });
    return { maxUsers: currentLimit + snapshot.quantity };
  }

  private async applyVerifiedSubscriptionOrder(
    tx: Prisma.TransactionClient,
    order: Prisma.CommerceOrderGetPayload<Prisma.CommerceOrderDefaultArgs>,
  ) {
    const snapshot = order.planSnapshot as {
      purpose?: string; action?: SubscriptionCheckoutAction; organizationId?: string; subscriptionId?: string | null;
      scheduledChangeEventId?: string | null;
      currentPlanId?: string | null; currentPriceId?: string | null; planId?: string; priceId?: string;
      pricingFormulaVersion?: number; amountMinor?: number; originalAmountMinor?: number; discountMinor?: number; discount?: Record<string, unknown> | null; catalogAmountMinor?: number; currentCycleAmountMinor?: number | null; billableUsers?: number; billableEmployees?: number; employeeLimit?: number | null; perUserMonthlyFeeMinor?: number; pricingBreakdown?: unknown; upgradeProration?: Record<string, unknown> | null;
      currency?: string; billingInterval?: BillingInterval; entitlements?: Prisma.InputJsonValue; initiatedByUserId?: string;
    };
    const usesEmployeeBillingFormula = (snapshot.pricingFormulaVersion ?? 0) >= 2;
    const billingQuantity = usesEmployeeBillingFormula ? snapshot.billableEmployees : snapshot.billableUsers;
    if (snapshot.purpose !== 'ORGANIZATION_SUBSCRIPTION' || !order.organizationId || order.organizationId !== snapshot.organizationId ||
      !snapshot.planId || !snapshot.priceId || !snapshot.action || !snapshot.billingInterval ||
      order.planId !== snapshot.planId || order.priceId !== snapshot.priceId || order.amountMinor !== snapshot.amountMinor ||
      order.currency !== snapshot.currency || order.amountMinor <= 0) {
      throw new ConflictException('SUBSCRIPTION_ORDER_SNAPSHOT_INVALID');
    }
    const catalogPrice = await tx.planPrice.findUnique({ where: { id: snapshot.priceId } });
    const targetPlanRecord = await tx.subscriptionPlan.findUnique({ where: { id: snapshot.planId } });
    const snapshotPricingRules = getPricingRules(snapshot.entitlements, snapshot.currency);
    const expectedCycleAmount = catalogPriceAmount(snapshot.catalogAmountMinor, billingQuantity, snapshot.billingInterval, snapshotPricingRules);
    const upgrade = snapshot.upgradeProration;
    const originalExpectedAmount = snapshot.action === 'UPGRADE'
      ? Boolean(upgrade?.targetCycleAmountMinor === expectedCycleAmount && Number.isSafeInteger(upgrade?.targetProratedMinor) && Number.isSafeInteger(upgrade?.currentCreditMinor))
        ? (upgrade?.targetProratedMinor as number) - (upgrade?.currentCreditMinor as number)
        : null
      : expectedCycleAmount;
    const discountMinor = snapshot.discountMinor ?? 0;
    const expectedAmountMatches = Number.isSafeInteger(originalExpectedAmount) &&
      originalExpectedAmount! - discountMinor === snapshot.amountMinor &&
      (discountMinor === 0 || snapshot.originalAmountMinor === originalExpectedAmount);
    if (targetPlanRecord?.key?.toLowerCase() === 'enterprise' && !isCatalogPlanSalesEnabled(targetPlanRecord)) throw new ConflictException('PLAN_2_SALES_PENDING_OWNER_CLEARANCE');
    if (!catalogPrice || catalogPrice.planId !== snapshot.planId || catalogPrice.amountMinor !== snapshot.catalogAmountMinor ||
      catalogPrice.currency !== snapshot.currency || catalogPrice.billingInterval !== snapshot.billingInterval ||
      !targetPlanRecord ||
      JSON.stringify(getPricingRules(targetPlanRecord.entitlements, snapshot.currency)) !== JSON.stringify(snapshotPricingRules) ||
      !Number.isSafeInteger(billingQuantity) || billingQuantity! < (usesEmployeeBillingFormula ? snapshotPricingRules.minimumBillableEmployees : 0) ||
      !['MONTHLY', 'YEARLY', 'SIX_MONTHLY'].includes(snapshot.billingInterval) ||
      !expectedAmountMatches) {
      throw new ConflictException('SUBSCRIPTION_ORDER_CATALOG_MISMATCH');
    }
    const employeeCount = await tx.employeeProfile.count({ where: { organizationId: order.organizationId, deletedAt: null, employmentStatus: { notIn: ['TERMINATED', 'RESIGNED', 'RETIRED', 'INACTIVE'] } } });
    const employeeLimit = getConfiguredEmployeeLimit(snapshot.entitlements);
    if (employeeLimit !== null && employeeCount > employeeLimit) throw new ConflictException('SUBSCRIPTION_EMPLOYEE_LIMIT_EXCEEDED');
    const current = await tx.tenantSubscription.findUnique({ where: { organizationId: order.organizationId }, include: { plan: true, price: true } });
    if ((current?.id ?? null) !== (snapshot.subscriptionId ?? null)) throw new ConflictException('SUBSCRIPTION_CHANGED_WHILE_PAYMENT_WAS_PENDING');
    if (snapshot.action === 'RENEW' && current?.plan.key === 'enterprise' && snapshot.planId !== current.planId) {
      throw new ConflictException('ENTERPRISE_DOWNGRADE_NOT_ALLOWED');
    }

    const now = new Date();
    let startsAt = now;
    let endsAt: Date | null = addBillingInterval(now, snapshot.billingInterval);
    if (snapshot.action === 'RENEW') {
      const latest = current ? await findLatestPlanChange(tx, order.organizationId, current.id) : null;
      const pendingDowngrade = parseScheduledDowngrade(latest);
      const applyingDowngrade = Boolean(pendingDowngrade && snapshot.scheduledChangeEventId === pendingDowngrade.eventId && pendingDowngrade.targetPlanId === snapshot.planId && pendingDowngrade.targetPriceId === snapshot.priceId && current?.endsAt?.getTime() === pendingDowngrade.effectiveAt.getTime());
      if (!current || (!applyingDowngrade && current.planId !== snapshot.planId) || current.price?.billingInterval !== snapshot.billingInterval || current.price.currency !== snapshot.currency) {
        throw new ConflictException('SUBSCRIPTION_RENEWAL_TARGET_CHANGED');
      }
      if (applyingDowngrade) {
        const users = await tx.organizationMembership.count({ where: { organizationId: order.organizationId, user: { deletedAt: null, platformRoleId: null } } });
        if (pendingDowngrade!.seatLimit !== null && users > pendingDowngrade!.seatLimit) throw new ConflictException(`Downgrade renewal blocked: ${users} registered users exceed the ${pendingDowngrade!.targetPlanName} limit of ${pendingDowngrade!.seatLimit}. Remove memberships and renew again. No users or data were deleted.`);
      }
      startsAt = current.endsAt && current.endsAt > now ? current.endsAt : now;
      endsAt = addBillingInterval(startsAt, snapshot.billingInterval);
    } else if (snapshot.action === 'UPGRADE') {
      if (!current || current.planId !== snapshot.currentPlanId || current.priceId !== snapshot.currentPriceId ||
        !current.price) {
        throw new ConflictException('SUBSCRIPTION_UPGRADE_TARGET_CHANGED');
      }
      const targetPlan = await tx.subscriptionPlan.findUnique({ where: { id: snapshot.planId } });
      if (!targetPlan || targetPlan.tierRank <= current.plan.tierRank) throw new ConflictException('SUBSCRIPTION_UPGRADE_RANK_CHANGED');
      startsAt = current.startsAt;
      endsAt = current.endsAt;
    } else if (snapshot.action === 'SWITCH_CYCLE') {
      if (!current || current.planId !== snapshot.currentPlanId || current.priceId !== snapshot.currentPriceId || current.planId !== snapshot.planId || !current.price || current.price.billingInterval === snapshot.billingInterval || current.price.currency !== snapshot.currency || snapshot.amountMinor !== catalogPriceAmount(snapshot.catalogAmountMinor, billingQuantity, snapshot.billingInterval, snapshotPricingRules)) {
        throw new ConflictException('SUBSCRIPTION_BILLING_CYCLE_TARGET_CHANGED');
      }
      startsAt = now;
      endsAt = addBillingInterval(now, snapshot.billingInterval);
    } else if (current && current.status !== SubscriptionStatus.TRIAL && current.status !== SubscriptionStatus.CANCELLED) {
      throw new ConflictException('SUBSCRIPTION_CANNOT_BE_CONVERTED');
    }

    const nextEntitlements = snapshot.entitlements && typeof snapshot.entitlements === 'object' && !Array.isArray(snapshot.entitlements)
      ? { ...(snapshot.entitlements as Record<string, unknown>) }
      : {};
    const priorEntitlements = current?.entitlements && typeof current.entitlements === 'object' && !Array.isArray(current.entitlements)
      ? current.entitlements as Record<string, unknown>
      : {};
    const purchasedCapacity = priorEntitlements.additionalUserCapacity;
    if (typeof purchasedCapacity === 'number' && Number.isSafeInteger(purchasedCapacity) && purchasedCapacity > 0) {
      const baseUserLimit = getConfiguredUserLimit(nextEntitlements);
      if (baseUserLimit === null || baseUserLimit + purchasedCapacity > 2_147_483_647) {
        throw new ConflictException('PURCHASED_USER_CAPACITY_CANNOT_BE_APPLIED_TO_TARGET_PLAN');
      }
      nextEntitlements.maxUsers = baseUserLimit + purchasedCapacity;
      nextEntitlements.additionalUserCapacity = purchasedCapacity;
    }
    if (snapshot.action === 'RENEW' && current?.scheduledEmployeeCapacity !== null && current?.scheduledEmployeeCapacity !== undefined && current.scheduledEmployeeCapacityAt) {
      if (current.endsAt?.getTime() !== current.scheduledEmployeeCapacityAt.getTime()) {
        throw new ConflictException('SCHEDULED_EMPLOYEE_CAPACITY_RENEWAL_DATE_MISMATCH');
      }
      if (employeeCount > current.scheduledEmployeeCapacity) {
        throw new ConflictException(`SCHEDULED_EMPLOYEE_CAPACITY_RENEWAL_BLOCKED: ${employeeCount} active employees exceed requested capacity ${current.scheduledEmployeeCapacity}`);
      }
      const baseEmployeeLimit = getConfiguredEmployeeLimit(nextEntitlements);
      if (baseEmployeeLimit === null || current.scheduledEmployeeCapacity < baseEmployeeLimit) {
        throw new ConflictException('SCHEDULED_EMPLOYEE_CAPACITY_CANNOT_BE_BELOW_PLAN_BASE');
      }
      nextEntitlements.additionalEmployeeCapacity = current.scheduledEmployeeCapacity - baseEmployeeLimit;
      nextEntitlements.maxEmployees = current.scheduledEmployeeCapacity;
    }
    const nextValues = {
      planId: snapshot.planId,
      priceId: snapshot.priceId,
      status: SubscriptionStatus.ACTIVE,
      startsAt,
      endsAt,
      trialEndsAt: null,
      suspensionReason: null,
      scheduledEmployeeCapacity: snapshot.action === 'RENEW' && current?.scheduledEmployeeCapacity != null ? null : current?.scheduledEmployeeCapacity,
      scheduledEmployeeCapacityAt: snapshot.action === 'RENEW' && current?.scheduledEmployeeCapacity != null ? null : current?.scheduledEmployeeCapacityAt,
      entitlements: nextEntitlements as Prisma.InputJsonValue,
    };
    const subscription = current
      ? await tx.tenantSubscription.update({ where: { id: current.id }, data: nextValues })
      : await tx.tenantSubscription.create({ data: { organizationId: order.organizationId, ...nextValues } });
    await tx.tenantSubscriptionEvent.create({ data: {
      organizationId: order.organizationId,
      subscriptionId: subscription.id,
      actorId: snapshot.initiatedByUserId,
      action: `subscription.${snapshot.action!.toLowerCase()}.payment_verified`,
      oldValues: current ? { planId: current.planId, priceId: current.priceId, status: current.status, startsAt: current.startsAt.toISOString(), endsAt: current.endsAt?.toISOString() ?? null } as Prisma.InputJsonValue : undefined,
      newValues: { planId: subscription.planId, priceId: subscription.priceId, status: subscription.status, startsAt: subscription.startsAt.toISOString(), endsAt: subscription.endsAt?.toISOString() ?? null, amountMinor: order.amountMinor, currency: order.currency } as Prisma.InputJsonValue,
    } });
    if (snapshot.action === 'RENEW' && snapshot.scheduledChangeEventId) await tx.tenantSubscriptionEvent.create({ data: { organizationId: order.organizationId, subscriptionId: subscription.id, actorId: snapshot.initiatedByUserId, action: 'subscription.downgrade.applied', oldValues: { scheduledEventId: snapshot.scheduledChangeEventId }, newValues: { planId: snapshot.planId, effectiveAt: startsAt.toISOString() } } });
    if (snapshot.action === 'RENEW' && current?.scheduledEmployeeCapacity != null) {
      await tx.tenantSubscriptionEvent.create({ data: {
        organizationId: order.organizationId,
        subscriptionId: subscription.id,
        actorId: snapshot.initiatedByUserId,
        action: 'subscription.employee_capacity_reduction.applied',
        oldValues: { scheduledEmployeeCapacity: current.scheduledEmployeeCapacity } as Prisma.InputJsonValue,
        newValues: { employeeCapacity: current.scheduledEmployeeCapacity, effectiveAt: endsAt?.toISOString() ?? startsAt.toISOString(), activeEmployees: employeeCount } as Prisma.InputJsonValue,
      } });
    }
    await tx.auditLog.create({ data: {
      userId: snapshot.initiatedByUserId,
      organizationId: order.organizationId,
      action: `subscription.${snapshot.action!.toLowerCase()}.payment_verified`,
      entityType: 'TenantSubscription', entityId: subscription.id,
      oldValues: current ? { planId: current.planId, status: current.status } as Prisma.InputJsonValue : undefined,
      newValues: { planId: subscription.planId, priceId: subscription.priceId, status: subscription.status, verifiedOrderId: order.id } as Prisma.InputJsonValue,
    } });
    return subscription;
  }

  private async createVerifiedInvoice(tx: Prisma.TransactionClient, order: Prisma.CommerceOrderGetPayload<object>) {
    const snapshot = order.planSnapshot && typeof order.planSnapshot === 'object' && !Array.isArray(order.planSnapshot)
      ? order.planSnapshot as Record<string, unknown>
      : {};
    const issuedAt = new Date();
    const invoiceNumber = `PP-${issuedAt.getUTCFullYear()}-${order.id}`;
    await tx.commerceInvoice.upsert({
      where: { orderId: order.id },
      update: {},
      create: {
        orderId: order.id,
        invoiceNumber,
        amountMinor: order.amountMinor,
        currency: order.currency,
        issuedAt,
        snapshot: {
          organizationName: order.organizationName,
          organizationId: order.organizationId,
          ownerEmail: order.ownerEmail,
          planName: snapshot.planName ?? snapshot.planKey ?? 'Subscription',
          quantity: snapshot.billableEmployees ?? snapshot.billableUsers ?? snapshot.quantity ?? 1,
          billingCountry: snapshot.billingCountry ?? null,
          billingCycle: snapshot.billingCycle ?? snapshot.billingInterval ?? null,
          taxInclusive: snapshot.taxInclusive ?? false,
          taxSnapshot: snapshot.taxSnapshot ?? null,
          priceSnapshot: snapshot,
        } as Prisma.InputJsonValue,
      },
    });
  }

  async processPayuNotification(fields: PayuFields) {
    const config = await this.payuConfiguration();
    const transactionId = typeof fields.txnid === 'string' ? fields.txnid : '';
    const suppliedHash = typeof fields.hash === 'string' ? fields.hash : '';
    const callbackStatus = typeof fields.status === 'string' ? fields.status.toLowerCase() : '';
    if (!transactionId || !suppliedHash || !['success', 'failure', 'pending', 'cancelled', 'canceled'].includes(callbackStatus) || fields.key !== config.merchantKey ||
      !safelyMatchesPayuHash(payuResponseHash(fields, config.merchantSalt), suppliedHash)) {
      throw new UnauthorizedException('INVALID_PAYU_RESPONSE');
    }
    if (typeof fields.udf1 === 'string' && fields.udf1.startsWith('ai-token:')) return this.processAiTokenPayuNotification(fields, transactionId);
    const payment = await this.prisma.commercePayment.findUnique({ where: { providerPaymentId: transactionId }, include: { order: true } });
    if (!payment || payment.provider !== 'payu' ||
      !['INR', 'USD', 'AED', 'SAR'].includes(payment.currency) ||
      payment.order.currency !== payment.currency ||
      fields.udf1 !== payment.orderId || payuAmountToMinor(fields.amount) !== payment.amountMinor || payment.amountMinor !== payment.order.amountMinor) {
      throw new BadRequestException('PAYU_TRANSACTION_MISMATCH');
    }
    if (isPlan2Order(payment.order.planSnapshot) && !isPlan2SalesEnabled()) throw new ForbiddenException('PLAN_2_SALES_PENDING_OWNER_CLEARANCE');
    const callbackReference = fields.mihpayid === undefined ? undefined : String(fields.mihpayid);
    const verified = await this.verifyPayuTransaction(transactionId, payment.amountMinor, callbackReference);
    const eventId = `${transactionId}:${verified.status}`;
    const payloadHash = createHash('sha256').update(JSON.stringify(fields)).digest('hex');
    try {
      await this.prisma.$transaction(async (tx) => {
        const event = await tx.paymentWebhookEvent.create({ data: { provider: 'payu', providerEventId: eventId, orderId: payment.orderId, eventType: verified.status, payloadHash } });
        const current = await tx.commercePayment.findUnique({ where: { id: payment.id }, select: { status: true } });
        if (current?.status !== CommercePaymentStatus.SUCCEEDED) {
          const paymentStatus = verified.status === 'SUCCEEDED' ? CommercePaymentStatus.SUCCEEDED : verified.status === 'FAILED' ? CommercePaymentStatus.FAILED : verified.status === 'CANCELLED' ? CommercePaymentStatus.CANCELLED : CommercePaymentStatus.PENDING;
          await tx.commercePayment.update({ where: { id: payment.id }, data: { status: paymentStatus, verifiedAt: verified.status === 'SUCCEEDED' ? new Date() : null } });
          if (verified.status === 'SUCCEEDED') {
            await this.createVerifiedInvoice(tx, payment.order);
            if (payment.order.organizationId) {
              const purpose = (payment.order.planSnapshot as { purpose?: string } | null)?.purpose;
              if (purpose === 'ADDITIONAL_USER_CAPACITY' || purpose === 'ADDITIONAL_EMPLOYEE_CAPACITY') {
                await this.applyVerifiedAdditionalUserOrder(tx, payment.order);
              } else {
                await this.applyVerifiedSubscriptionOrder(tx, payment.order);
              }
              await tx.commerceOrder.update({ where: { id: payment.orderId }, data: { status: CommerceOrderStatus.COMPLETED } });
            } else {
              await tx.commerceOrder.updateMany({ where: { id: payment.orderId, status: { in: [CommerceOrderStatus.PENDING_PAYMENT, CommerceOrderStatus.PAYMENT_FAILED] } }, data: { status: CommerceOrderStatus.PAID } });
              await tx.commerceOutbox.createMany({ data: [{ orderId: payment.orderId, eventType: 'PAID_ORDER_PROVISIONING' }], skipDuplicates: true });
            }
            await (tx as any).subscriptionDiscountRedemption?.updateMany({ where: { orderId: payment.orderId, status: 'RESERVED' }, data: { status: 'CONFIRMED', confirmedAt: new Date(), reservationExpiresAt: null } });
          } else if (verified.status === 'FAILED' || verified.status === 'PENDING' || verified.status === 'CANCELLED') {
            if (verified.status === 'FAILED') await tx.commerceOrder.update({ where: { id: payment.orderId }, data: { status: CommerceOrderStatus.PAYMENT_FAILED } });
            if (verified.status === 'CANCELLED') await tx.commerceOrder.update({ where: { id: payment.orderId }, data: { status: CommerceOrderStatus.CANCELLED } });
            if (verified.status === 'FAILED') await (tx as any).subscriptionDiscountRedemption?.updateMany({ where: { orderId: payment.orderId, status: 'RESERVED' }, data: { status: 'RELEASED', reservationExpiresAt: null } });
            if (verified.status === 'CANCELLED') await (tx as any).subscriptionDiscountRedemption?.updateMany({ where: { orderId: payment.orderId, status: 'RESERVED' }, data: { status: 'CANCELLED', reservationExpiresAt: null } });
          }
        }
        await tx.paymentWebhookEvent.update({ where: { id: event.id }, data: { processedAt: new Date() } });
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return { accepted: true, duplicate: true, status: verified.status, transactionId };
      throw error;
    }
    return { accepted: true, duplicate: false, status: verified.status, transactionId };
  }

  private async processAiTokenPayuNotification(fields: PayuFields, transactionId: string) {
    const purchaseId = String(fields.udf1).slice('ai-token:'.length);
    const purchases = await this.prisma.$queryRaw<Array<{ id: string; organizationId: string; userId: string; tokens: number; amountMinor: number; currency: string; status: string; providerPaymentId: string | null }>>`SELECT "id", "organizationId", "userId", "tokens", "amountMinor", "currency", "status", "providerPaymentId" FROM "AiTokenPurchase" WHERE "id" = ${purchaseId} LIMIT 1`;
    const purchase = purchases[0];
    if (!purchase || purchase.providerPaymentId !== transactionId || purchase.currency !== 'INR' ||
      payuAmountToMinor(fields.amount) !== purchase.amountMinor) throw new BadRequestException('PAYU_TRANSACTION_MISMATCH');
    const reference = fields.mihpayid === undefined ? undefined : String(fields.mihpayid);
    const verified = await this.verifyPayuTransaction(transactionId, purchase.amountMinor, reference);
    if (verified.status === 'PENDING') return { status: 'PENDING' as const, transactionId };
    await this.prisma.$transaction(async (tx) => {
      const changed = await tx.$executeRaw`UPDATE "AiTokenPurchase" SET "status" = ${verified.status}, "verifiedAt" = ${verified.status === 'SUCCEEDED' ? new Date() : null} WHERE "id" = ${purchase.id} AND "status" = 'PENDING'`;
      if (changed !== 1 || verified.status !== 'SUCCEEDED') return;
      const wallets = await tx.$queryRaw<Array<{ balance: number }>>`INSERT INTO "AiTokenWallet" ("organizationId", "balance", "updatedAt") VALUES (${purchase.organizationId}, ${purchase.tokens}, NOW()) ON CONFLICT ("organizationId") DO UPDATE SET "balance" = "AiTokenWallet"."balance" + EXCLUDED."balance", "updatedAt" = NOW() RETURNING "balance"`;
      const balance = wallets[0]!.balance;
      await tx.$executeRaw`INSERT INTO "AiTokenTransaction" ("id", "organizationId", "userId", "purchaseId", "kind", "amount", "balanceAfter", "idempotencyKey", "createdAt") VALUES (${randomUUID()}, ${purchase.organizationId}, ${purchase.userId}, ${purchase.id}, 'PURCHASE', ${purchase.tokens}, ${balance}, ${`purchase:${purchase.id}`}, NOW())`;
      await tx.auditLog.create({ data: { organizationId: purchase.organizationId, userId: purchase.userId, action: 'ai.tokens.purchase.verified', entityType: 'AiTokenPurchase', entityId: purchase.id, newValues: { tokens: purchase.tokens, amountMinor: purchase.amountMinor, currency: purchase.currency } } });
    });
    return { status: verified.status, transactionId };
  }

  async processWebhook(provider: string, rawBody: Buffer, timestamp: string, signature: string) {
    const secret = process.env.PAYMENT_WEBHOOK_SECRET;
    const epoch = Number(timestamp);
    if (!secret || secret.length < 32 || !Number.isInteger(epoch) || Math.abs(Date.now() / 1000 - epoch) > 300) throw new UnauthorizedException('INVALID_WEBHOOK');
    const expected = createHmac('sha256', secret).update(timestamp).update('.').update(rawBody).digest();
    let supplied: Buffer;
    try { supplied = Buffer.from(signature, 'hex'); } catch { throw new UnauthorizedException('INVALID_WEBHOOK'); }
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) throw new UnauthorizedException('INVALID_WEBHOOK');
    let event: PaymentEvent;
    try { event = JSON.parse(rawBody.toString('utf8')) as PaymentEvent; } catch { throw new BadRequestException('INVALID_WEBHOOK_BODY'); }
    if (!event || typeof event !== 'object' || typeof event.eventId !== 'string' || !event.eventId || typeof event.paymentId !== 'string' || !event.paymentId || typeof event.orderId !== 'string' || !event.orderId || typeof event.currency !== 'string' || !/^[A-Z]{3}$/i.test(event.currency) || !Number.isSafeInteger(event.amountMinor) || !['SUCCEEDED', 'FAILED', 'CANCELLED'].includes(event.status)) throw new BadRequestException('INVALID_WEBHOOK_BODY');
    const payment = await this.prisma.commercePayment.findUnique({ where: { providerPaymentId: event.paymentId }, include: { order: true } });
    if (!payment || payment.orderId !== event.orderId || payment.provider !== provider || payment.amountMinor !== event.amountMinor || payment.currency !== event.currency.toUpperCase() || payment.order.amountMinor !== event.amountMinor || payment.order.currency !== event.currency.toUpperCase()) throw new BadRequestException('PAYMENT_MISMATCH');
    if (isPlan2Order(payment.order.planSnapshot) && !isPlan2SalesEnabled()) throw new ForbiddenException('PLAN_2_SALES_PENDING_OWNER_CLEARANCE');
    const payloadHash = createHash('sha256').update(rawBody).digest('hex');
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.paymentWebhookEvent.create({ data: { provider, providerEventId: event.eventId, orderId: event.orderId, eventType: event.status, payloadHash } });
        if (payment.order.status !== CommerceOrderStatus.PENDING_PAYMENT && !(payment.order.status === CommerceOrderStatus.PAID && event.status === 'SUCCEEDED')) {
          await tx.paymentWebhookEvent.update({ where: { provider_providerEventId: { provider, providerEventId: event.eventId } }, data: { processedAt: new Date() } });
          return;
        }
        if (event.status === 'SUCCEEDED') {
          await tx.commercePayment.update({ where: { id: payment.id }, data: { status: CommercePaymentStatus.SUCCEEDED, verifiedAt: new Date() } });
          await this.createVerifiedInvoice(tx, payment.order);
          await tx.commerceOrder.update({ where: { id: payment.orderId }, data: { status: CommerceOrderStatus.PAID } });
          await tx.commerceOutbox.createMany({ data: [{ orderId: payment.orderId, eventType: 'PAID_ORDER_PROVISIONING' }], skipDuplicates: true });
          await (tx as any).subscriptionDiscountRedemption?.updateMany({ where: { orderId: payment.orderId, status: 'RESERVED' }, data: { status: 'CONFIRMED', confirmedAt: new Date(), reservationExpiresAt: null } });
        } else {
          const paymentStatus = event.status === 'FAILED' ? CommercePaymentStatus.FAILED : CommercePaymentStatus.CANCELLED;
          await tx.commercePayment.update({ where: { id: payment.id }, data: { status: paymentStatus } });
          await tx.commerceOrder.update({ where: { id: payment.orderId }, data: { status: event.status === 'FAILED' ? CommerceOrderStatus.PAYMENT_FAILED : CommerceOrderStatus.CANCELLED } });
          await (tx as any).subscriptionDiscountRedemption?.updateMany({ where: { orderId: payment.orderId, status: 'RESERVED' }, data: { status: event.status === 'FAILED' ? 'RELEASED' : 'CANCELLED', reservationExpiresAt: null } });
        }
        await tx.paymentWebhookEvent.update({ where: { provider_providerEventId: { provider, providerEventId: event.eventId } }, data: { processedAt: new Date() } });
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return { accepted: true, duplicate: true };
      throw error;
    }
    return { accepted: true, duplicate: false };
  }

  async getOrder(orderId: string, accessToken: string) {
    const order = await this.prisma.commerceOrder.findUnique({ where: { id: orderId }, include: { payments: { select: { provider: true, status: true, amountMinor: true, currency: true, verifiedAt: true, createdAt: true } }, outboxEvents: { select: { status: true, attempts: true, lastError: true, updatedAt: true } } } });
    if (!order) throw new NotFoundException('ORDER_NOT_FOUND');
    const expected = Buffer.from(order.accessTokenHash, 'hex');
    const supplied = Buffer.from(createHash('sha256').update(accessToken).digest('hex'), 'hex');
    if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) throw new UnauthorizedException();
    const provisioning = await this.prisma.provisioningRequest.findUnique({
      where: { orderId },
      select: {
        status: true,
        organization: { select: {
          id: true, name: true, slug: true, status: true,
          tenantSubscription: { select: {
            status: true, startsAt: true, endsAt: true,
            plan: { select: { key: true, name: true } },
          } },
        } },
      },
    });
    return { id: order.id, status: order.status, amountMinor: order.amountMinor, currency: order.currency, plan: order.planSnapshot, createdAt: order.createdAt, payments: order.payments.map(({ provider, status, amountMinor, currency, verifiedAt, createdAt }) => ({ provider, status, amountMinor, currency, verifiedAt, createdAt })), provisioning: { request: provisioning?.status ?? null, jobs: order.outboxEvents.map(({ status, attempts, lastError, updatedAt }) => ({ status, attempts, lastError, updatedAt })), organization: provisioning?.organization ?? null } };
  }

  async sandboxPaymentStatus(paymentId: string) {
    const tokenPurchases = await this.prisma.$queryRaw<Array<{ id: string; providerPaymentId: string; status: string; amountMinor: number; currency: string; verifiedAt: Date | null }>>`SELECT "id", "providerPaymentId", "status", "amountMinor", "currency", "verifiedAt" FROM "AiTokenPurchase" WHERE "providerPaymentId" = ${paymentId} LIMIT 1`;
    const tokenPurchase = tokenPurchases[0];
    if (tokenPurchase) return { paymentId: tokenPurchase.providerPaymentId, orderId: tokenPurchase.id, provider: 'payu', amountMinor: tokenPurchase.amountMinor, currency: tokenPurchase.currency, verifiedAt: tokenPurchase.verifiedAt, paymentStatus: tokenPurchase.status, orderStatus: tokenPurchase.status, organizationName: 'Ally AI tokens', planName: null, subscriptionPayment: false, aiTokenPurchase: true };
    const payment = await this.prisma.commercePayment.findUnique({ where: { providerPaymentId: paymentId }, include: { order: { select: { status: true, organizationId: true, organizationName: true, planSnapshot: true } } } });
    if (!payment) throw new NotFoundException('PAYMENT_NOT_FOUND');
    const snapshot = payment.order.planSnapshot as { planName?: string; purpose?: string; quantity?: number; action?: string } | null;
    return {
      paymentId: payment.providerPaymentId,
      orderId: payment.orderId,
      provider: payment.provider,
      amountMinor: payment.amountMinor,
      currency: payment.currency,
      verifiedAt: payment.verifiedAt,
      paymentStatus: payment.status,
      orderStatus: payment.order.status,
      organizationName: payment.order.organizationName,
      planName: snapshot?.planName ?? null,
      subscriptionPayment: Boolean(payment.order.organizationId),
      subscriptionAction: snapshot?.action ?? null,
      additionalUserPurchase: snapshot?.purpose === 'ADDITIONAL_USER_CAPACITY',
      additionalUsers: snapshot?.purpose === 'ADDITIONAL_USER_CAPACITY' ? snapshot.quantity ?? null : null,
    };
  }

  async processOutbox() {
    if (this.polling || this.stopping) return;
    this.polling = true;
    let pollSucceeded = false;
    let pollStage: OutboxPollStage = 'query_claim';
    try {
      // Claim the oldest eligible job in one PostgreSQL statement. SKIP LOCKED
      // lets multiple API instances poll safely without competing for an
      // interactive transaction connection or claiming the same row.
      const claimed = await this.prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        WITH candidate AS MATERIALIZED (
          SELECT "id"
          FROM "CommerceOutbox"
          WHERE (
            ("status" IN (${OutboxStatus.PENDING}::"OutboxStatus", ${OutboxStatus.RETRY_WAIT}::"OutboxStatus") AND "nextAttemptAt" <= NOW())
            OR ("status" = ${OutboxStatus.PROCESSING}::"OutboxStatus" AND "lockedAt" < ${new Date(Date.now() - 5 * 60 * 1000)})
          )
          ORDER BY "createdAt" ASC
          LIMIT 1
          FOR UPDATE SKIP LOCKED
        )
        UPDATE "CommerceOutbox" AS outbox
        SET "status" = ${OutboxStatus.PROCESSING}::"OutboxStatus",
            "lockedAt" = NOW(),
            "attempts" = outbox."attempts" + 1
        FROM candidate
        WHERE outbox."id" = candidate."id"
        RETURNING outbox."id"
      `);
      pollStage = 'fetch';
      const job = claimed[0]
        ? await this.prisma.commerceOutbox.findUnique({ where: { id: claimed[0].id }, include: { order: { include: { plan: true } } } })
        : null;
      if (this.lastPollFailure) {
        this.logger.log(JSON.stringify({ event: 'commerce.outbox.poll.recovered' }));
        this.lastPollFailure = undefined;
      }
      this.consecutivePollFailures = 0;
      if (!job) {
        pollSucceeded = true;
        return;
      }
      try {
        if (job.order.status !== CommerceOrderStatus.PAID && job.order.status !== CommerceOrderStatus.PROVISIONING) throw new Error('ORDER_NOT_VERIFIED_PAID');
        await this.prisma.commerceOrder.updateMany({ where: { id: job.orderId, status: CommerceOrderStatus.PAID }, data: { status: CommerceOrderStatus.PROVISIONING } });
        const commercial = job.order.planSnapshot as { entitlements?: Record<string, unknown>; approvedPricing?: boolean; billingCountry?: string; currency?: string; billingCycle?: string; termMonths?: number; employeeCount?: number; billableEmployees?: number };
        await this.provisioning.provision({ orderId: job.orderId, organizationName: job.order.organizationName, organizationSlug: job.order.organizationSlug, ownerEmail: job.order.ownerEmail, ownerName: job.order.ownerName, planKey: job.order.plan.key, priceId: job.order.priceId, entitlements: commercial.entitlements, commercial: commercial.approvedPricing ? { billingCountry: commercial.billingCountry!, currency: commercial.currency!, billingCycle: commercial.billingCycle!, termMonths: commercial.termMonths!, employeeCount: commercial.employeeCount!, billableEmployees: commercial.billableEmployees! } : undefined }, `paid-order-${job.orderId}`);
        await this.sendOnboardingEmails(job.order);
        await this.prisma.$transaction([
          this.prisma.commerceOrder.update({ where: { id: job.orderId }, data: { status: CommerceOrderStatus.COMPLETED } }),
          this.prisma.commerceOutbox.update({ where: { id: job.id }, data: { status: OutboxStatus.COMPLETED, completedAt: new Date(), lockedAt: null, lastError: null } }),
        ]);
      } catch (error) {
        const attempts = job.attempts;
        const terminal = attempts >= 8;
        const rawCode = error instanceof Error ? error.message : '';
        const message = /^[A-Z][A-Z0-9_]{2,79}$/.test(rawCode) ? rawCode : 'PROVISIONING_FAILED';
        const backoff = Math.min(3600, 5 * (2 ** Math.min(attempts, 9))) * (0.8 + Math.random() * 0.4);
        await this.prisma.$transaction([
          this.prisma.commerceOutbox.update({ where: { id: job.id }, data: { status: terminal ? OutboxStatus.DEAD_LETTER : OutboxStatus.RETRY_WAIT, nextAttemptAt: new Date(Date.now() + backoff * 1000), lockedAt: null, lastError: message } }),
          this.prisma.commerceOrder.updateMany({ where: { id: job.orderId, status: CommerceOrderStatus.PROVISIONING }, data: { status: terminal ? CommerceOrderStatus.PROVISIONING_FAILED : CommerceOrderStatus.PAID } }),
        ]);
        this.logger.error(`Provisioning job ${job.id} ${terminal ? 'dead-lettered' : 'scheduled for retry'} (${message})`);
      }
      pollSucceeded = true;
    } catch (error) {
      this.consecutivePollFailures += 1;
      const errorCode = error instanceof Prisma.PrismaClientKnownRequestError ? error.code : undefined;
      const missingTable = errorCode === 'P2021' || (error instanceof Error && /CommerceOutbox.*does not exist|relation .*CommerceOutbox.*does not exist/i.test(error.message));
      const reason = missingTable ? 'required_table_missing' : 'database_poll_failed';
      if (reason !== this.lastPollFailure) {
        this.lastPollFailure = reason;
        this.logger.error(JSON.stringify({
          event: 'commerce.outbox.poll.failed',
          reason,
          stage: pollStage,
          ...outboxPollErrorDiagnostics(error),
          action: missingTable ? 'Apply pending Prisma migrations before processing commerce events.' : undefined,
        }));
      }
    } finally {
      this.polling = false;
      if (!this.stopping) {
        const delay = pollSucceeded
          ? this.pollIntervalMs
          : Math.min(60000, this.pollIntervalMs * (2 ** Math.min(this.consecutivePollFailures - 1, 5)));
        this.scheduleOutboxPoll(delay);
      }
    }
  }

  async adminOrders() {
    const orders = await this.prisma.commerceOrder.findMany({ orderBy: { createdAt: 'desc' }, take: 200, select: {
      id: true, ownerEmail: true, organizationName: true, planSnapshot: true, amountMinor: true, currency: true, status: true, createdAt: true,
      customer: { select: { email: true, name: true } },
      payments: { select: { provider: true, providerPaymentId: true, status: true, amountMinor: true, currency: true, verifiedAt: true, createdAt: true } },
      webhookEvents: { select: { providerEventId: true, eventType: true, receivedAt: true } },
      outboxEvents: { select: { id: true, status: true, attempts: true, lastError: true, updatedAt: true } },
      emailAttempts: { select: { id: true, kind: true, status: true, attempts: true, lastError: true, createdAt: true } },
    } });
    const notifications = orders.length ? await this.prisma.emailNotification.findMany({ where: { category: 'COMMERCE', relatedEntityType: 'CommerceOrder', relatedEntityId: { in: orders.map((order) => order.id) } }, orderBy: { createdAt: 'desc' }, select: { id: true, relatedEntityId: true, category: true, status: true, attempts: true, failureReason: true, createdAt: true, sentAt: true, providerMessageId: true } }) : [];
    return orders.map((order) => ({ ...order, emailAttempts: [...notifications.filter((notification) => notification.relatedEntityId === order.id).map((notification) => ({ id: notification.id, kind: notification.category, status: notification.status, attempts: notification.attempts, lastError: notification.failureReason, createdAt: notification.createdAt, sentAt: notification.sentAt, providerMessageId: notification.providerMessageId })), ...order.emailAttempts] }));
  }
  async adminPayments() { return this.prisma.commercePayment.findMany({ orderBy: { createdAt: 'desc' }, take: 200, select: { id: true, orderId: true, provider: true, providerPaymentId: true, status: true, amountMinor: true, currency: true, verifiedAt: true, createdAt: true } }); }

  async devMailbox(email: string) {
    if (process.env.NODE_ENV === 'production') throw new NotFoundException();
    return this.developmentMailbox.filter((message) => message.recipient === email.toLowerCase()).map(({ recipient, subject, createdAt }) => ({ recipient, subject, createdAt }));
  }

  private async queueTransactionalEmail(input: { recipient: string; subject: string; message: string; actionUrl?: string; employeeName?: string; idempotencyKey: string; relatedEntityType: string; relatedEntityId: string; orderId?: string; retryFailed?: boolean }) {
    if (!this.email) throw new Error('CENTRAL_EMAIL_SERVICE_UNAVAILABLE');
    const notification = await this.email.enqueue(this.prisma, { recipient: input.recipient, category: 'COMMERCE', templateKey: 'transactional_notice', data: { subject: input.subject, message: input.message, ...(input.actionUrl ? { actionUrl: input.actionUrl, actionLabel: 'Set up your account' } : {}), ...(input.employeeName ? { employeeName: input.employeeName } : {}) }, idempotencyKey: input.idempotencyKey, relatedEntityType: input.relatedEntityType, relatedEntityId: input.relatedEntityId, retryFailed: input.retryFailed });
    const status = notification?.status ?? 'DISABLED';
    return { status, queued: ['PENDING', 'PROCESSING', 'RETRYING', 'SENT', 'DELIVERED'].includes(status), sent: status === 'SENT' || status === 'DELIVERED' };
  }

  private async sendOnboardingEmails(order: { id: string; ownerEmail: string }) {
    try {
      await this.queueTransactionalEmail({ recipient: order.ownerEmail, subject: `Payment confirmed for order ${order.id}`, message: 'Your payment was confirmed. A Platform Admin will prepare your organization account.', idempotencyKey: `commerce:${order.id}:ORDER_CONFIRMATION`, relatedEntityType: 'CommerceOrder', relatedEntityId: order.id, orderId: order.id });
    } catch {
      this.logger.warn(JSON.stringify({ event: 'commerce.email.enqueue_failed', kind: 'ORDER_CONFIRMATION', orderId: order.id }));
    }
  }
  async retryOutbox(id: string, actorId: string) {
    const event = await this.prisma.commerceOutbox.findUnique({ where: { id }, include: { order: { include: { payments: true } } } });
    if (!event || event.status !== OutboxStatus.DEAD_LETTER || !event.order.payments.some((p) => p.status === CommercePaymentStatus.SUCCEEDED && p.verifiedAt)) throw new ConflictException('JOB_NOT_RETRYABLE_OR_PAYMENT_UNVERIFIED');
    await this.prisma.$transaction([
      this.prisma.commerceOutbox.update({ where: { id }, data: { status: OutboxStatus.RETRY_WAIT, attempts: 0, nextAttemptAt: new Date(), lockedAt: null, lastError: null } }),
      this.prisma.commerceOrder.update({ where: { id: event.orderId }, data: { status: CommerceOrderStatus.PAID } }),
      this.prisma.auditLog.create({ data: { userId: actorId, action: 'commerce.provisioning.retry', entityType: 'CommerceOutbox', entityId: id, newValues: { orderId: event.orderId, paymentVerificationRequired: true } } }),
    ]);
    return { accepted: true };
  }

  async sendManualWorkspaceInvitation(input: { organizationName: string; organizationId: string; invitationId: string; recipient: string; token: string; actorId: string }) {
    let activationUrl: string | undefined;
    try {
      const configured = process.env.PUBLIC_APP_URL?.trim();
      const appUrl = configured || (process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test' ? 'http://localhost:3000' : null);
      if (!appUrl) throw new Error('PUBLIC_APP_URL_NOT_CONFIGURED');
      const parsed = new URL(appUrl);
      if (process.env.NODE_ENV === 'production' && parsed.protocol !== 'https:') throw new Error('INSECURE_PUBLIC_APP_URL');
      const activation = new URL('/activate', parsed);
      activation.searchParams.set('token', input.token);
      activationUrl = activation.toString();
    } catch { /* safe failure is recorded below */ }
    let deliveryStatus = 'FAILED';
    if (activationUrl) {
      try {
        const tokenHash = createHash('sha256').update(input.token).digest('hex');
        const result = await this.queueTransactionalEmail({ recipient: input.recipient, subject: `Set up your ${input.organizationName} workspace`, message: `You have been invited as the Organization Admin for ${input.organizationName}. This secure link expires in 7 days.`, actionUrl: activationUrl, idempotencyKey: `commerce:invitation:${input.invitationId}:${tokenHash}`, relatedEntityType: 'OrganizationInvitation', relatedEntityId: input.invitationId, retryFailed: true });
        deliveryStatus = result.status;
      } catch { deliveryStatus = 'FAILED'; }
    }
    const queued = ['PENDING', 'PROCESSING', 'RETRYING', 'SENT', 'DELIVERED'].includes(deliveryStatus);
    const status = queued ? deliveryStatus : 'FAILED';
    await this.prisma.auditLog.create({ data: { userId: input.actorId, organizationId: input.organizationId, action: queued ? 'account.workspace_invitation.queued' : 'account.workspace_invitation.failed', entityType: 'OrganizationInvitation', entityId: input.invitationId, newValues: { delivery: status } } });
    return { status, queued, sent: deliveryStatus === 'SENT' || deliveryStatus === 'DELIVERED' };
  }

  async sendEmployeeWelcomeInvitation(input: { organizationName: string; recipient: string; employeeName: string; token: string }) {
    const configured = process.env.PUBLIC_APP_URL?.trim();
    const appUrl = configured || (process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test' ? 'http://localhost:3000' : null);
    if (!appUrl) return { status: 'FAILED' as const, queued: false, sent: false };
    try {
      const parsed = new URL(appUrl);
      if (process.env.NODE_ENV === 'production' && parsed.protocol !== 'https:') throw new Error('INSECURE_PUBLIC_APP_URL');
      const activationUrl = new URL('/activate', parsed);
      activationUrl.hash = new URLSearchParams({ token: input.token }).toString();
      const idempotency = createHash('sha256').update(input.token).digest('hex');
      const result = await this.queueTransactionalEmail({ recipient: input.recipient, subject: `Welcome to ${input.organizationName}`, message: `Hello ${input.employeeName}, your employee account for ${input.organizationName} is ready. Use this single-use link to set your password.`, employeeName: input.employeeName, actionUrl: activationUrl.toString(), idempotencyKey: `commerce:employee-invitation:${idempotency}`, relatedEntityType: 'EmployeeInvitation', relatedEntityId: idempotency });
      return { status: result.status, queued: result.queued, sent: result.sent };
    } catch {
      this.logger.warn('Employee invitation could not be queued');
      return { status: 'FAILED' as const, queued: false, sent: false };
    }
  }
  async sendProvisioningWelcomeEmail(input: { orderId: string; organizationId: string; adminUserId: string; actorId: string; organizationName: string; loginEmail: string }) {
    const order = await this.prisma.commerceOrder.findUnique({ where: { id: input.orderId }, include: { payments: true } });
    if (!order || order.status !== CommerceOrderStatus.COMPLETED || !order.payments.some((payment) => payment.status === CommercePaymentStatus.SUCCEEDED && payment.verifiedAt)) throw new ConflictException('ORDER_NOT_COMPLETED_OR_PAYMENT_UNVERIFIED');
    const loginUrl = process.env.PUBLIC_APP_URL ? new URL('/login', process.env.PUBLIC_APP_URL).toString() : undefined;
    let deliveryStatus = 'FAILED';
    try {
      const result = await this.queueTransactionalEmail({ recipient: input.loginEmail, subject: `Your People Pilot account for ${input.organizationName}`, message: `Your organization workspace is ready. Sign in${loginUrl ? ` at ${loginUrl}` : ''}. A separate secure password setup email was sent.`, idempotencyKey: `commerce:${input.orderId}:MANUAL_WELCOME:${input.adminUserId}`, relatedEntityType: 'CommerceOrder', relatedEntityId: input.orderId, orderId: input.orderId, retryFailed: true });
      deliveryStatus = result.status;
    } catch {
      deliveryStatus = 'FAILED';
    }
    const queued = ['PENDING', 'PROCESSING', 'RETRYING', 'SENT', 'DELIVERED'].includes(deliveryStatus);
    const status = queued ? 'QUEUED' : 'FAILED';
    await this.prisma.auditLog.create({ data: { userId: input.actorId, organizationId: input.organizationId, action: queued ? 'account.welcome_email.queued' : 'account.welcome_email.failed', entityType: 'User', entityId: input.adminUserId, newValues: { orderId: order.id, emailStatus: status, setupInstructionsIncluded: queued } } });
    return { status: queued && (deliveryStatus === 'SENT' || deliveryStatus === 'DELIVERED') ? deliveryStatus : status, queued, sent: deliveryStatus === 'SENT' || deliveryStatus === 'DELIVERED' };
  }

  async retryConfirmationEmail(orderId: string, actorId: string) {
    const order = await this.prisma.commerceOrder.findUnique({ where: { id: orderId }, include: { payments: true } });
    if (!order || (order.status !== CommerceOrderStatus.PAID && order.status !== CommerceOrderStatus.PROVISIONING && order.status !== CommerceOrderStatus.PROVISIONING_FAILED && order.status !== CommerceOrderStatus.COMPLETED) || !order.payments.some((p) => p.status === CommercePaymentStatus.SUCCEEDED && p.verifiedAt)) throw new ConflictException('ORDER_NOT_PAID_OR_PAYMENT_UNVERIFIED');
    await this.prisma.auditLog.create({ data: { userId: actorId, action: 'commerce.confirmation_email.retry', entityType: 'CommerceOrder', entityId: orderId, newValues: { verifiedPaymentRequired: true } } });
    try {
      const result = await this.queueTransactionalEmail({ recipient: order.ownerEmail, subject: `Payment confirmed for order ${order.id}`, message: `Your payment was confirmed. Workspace provisioning status: ${order.status}.`, idempotencyKey: `commerce:${order.id}:ORDER_CONFIRMATION`, relatedEntityType: 'CommerceOrder', relatedEntityId: order.id, orderId, retryFailed: true });
      return { queued: result.queued, sent: false, status: result.status };
    } catch {
      throw new ConflictException('EMAIL_QUEUE_UNAVAILABLE');
    }
  }
}
