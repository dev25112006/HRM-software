import { createHash } from 'node:crypto';

export type StatutoryScheme = 'PF' | 'ESI' | 'PT' | 'TDS';
export type RuleClassification = 'OFFICIAL' | 'SYNTHETIC_TEST_ONLY';

export interface StatutoryRuleVersion {
  id: string;
  organizationId: string;
  scheme: StatutoryScheme;
  jurisdiction: string;
  taxYear?: string;
  sourceUrl: string;
  effectiveFrom: Date;
  effectiveTo: Date | null;
  classification: RuleClassification;
  verifiedAt: Date | null;
  verifiedById: string | null;
  rules: unknown;
  status?: 'DRAFT' | 'PENDING_REVIEW' | 'APPROVED' | 'ACTIVE' | 'EXPIRED' | 'RETIRED';
  retiredAt?: Date | null;
}

export interface RuleSelectionContext {
  organizationId: string;
  scheme: StatutoryScheme;
  jurisdiction: string;
  periodStart: Date;
  periodEnd: Date;
  syntheticOrganization: boolean;
  execution: 'test' | 'non_test' | 'production';
}

export class StatutoryRuleError extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.entries(value as Record<string, unknown>).sort(([left], [right]) => left.localeCompare(right)).map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(',')}}`;
  return JSON.stringify(value) ?? 'null';
}

export function statutoryRuleFingerprint(version: Pick<StatutoryRuleVersion, 'id' | 'organizationId' | 'scheme' | 'jurisdiction' | 'taxYear' | 'effectiveFrom' | 'effectiveTo' | 'classification' | 'sourceUrl' | 'verifiedAt' | 'verifiedById' | 'status' | 'rules'>): string {
  return createHash('sha256').update(canonicalJson({ id: version.id, organizationId: version.organizationId, scheme: version.scheme, jurisdiction: version.jurisdiction, taxYear: version.taxYear ?? null, effectiveFrom: version.effectiveFrom.toISOString().slice(0, 10), effectiveTo: version.effectiveTo?.toISOString().slice(0, 10) ?? null, classification: version.classification, sourceUrl: version.sourceUrl, verifiedAt: version.verifiedAt?.toISOString() ?? null, verifiedById: version.verifiedById, status: version.status ?? null, rules: version.rules })).digest('hex');
}

function dateOnly(value: Date): number {
  return Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate());
}

export function selectStatutoryRuleVersion(versions: StatutoryRuleVersion[], context: RuleSelectionContext): StatutoryRuleVersion {
  if (context.execution === 'production' && versions.some((item) => item.classification === 'SYNTHETIC_TEST_ONLY')) {
    throw new StatutoryRuleError('SYNTHETIC_RULES_FORBIDDEN_IN_PRODUCTION', 'Production payroll cannot use synthetic statutory rules.');
  }
  const scoped = versions.filter((item) => item.organizationId === context.organizationId && item.scheme === context.scheme && item.jurisdiction === context.jurisdiction);
  const syntheticAllowed = context.execution === 'test' && context.syntheticOrganization;
  if (!syntheticAllowed && scoped.some((item) => item.classification === 'SYNTHETIC_TEST_ONLY')) {
    throw new StatutoryRuleError('SYNTHETIC_RULES_FORBIDDEN', 'Synthetic statutory rules require a designated synthetic organization in test execution.');
  }
  const candidates = scoped.filter((item) => item.classification === (syntheticAllowed ? 'SYNTHETIC_TEST_ONLY' : 'OFFICIAL')
    && (item.status === undefined || item.status === 'ACTIVE' || (item.status === 'EXPIRED' && item.effectiveTo !== null && dateOnly(context.periodEnd) <= dateOnly(item.effectiveTo))
      || (item.status === 'RETIRED' && item.retiredAt instanceof Date && dateOnly(context.periodEnd) < dateOnly(item.retiredAt))));
  const start = dateOnly(context.periodStart);
  const end = dateOnly(context.periodEnd);
  const intersecting = candidates.filter((item) => dateOnly(item.effectiveFrom) <= end && (item.effectiveTo === null || dateOnly(item.effectiveTo) >= start));
  if (intersecting.length > 1) throw new StatutoryRuleError('OVERLAPPING_RULE_VERSIONS', `Overlapping ${context.scheme} rule versions intersect this payroll period.`);
  const active = candidates.filter((item) => dateOnly(item.effectiveFrom) <= start && (item.effectiveTo === null || dateOnly(item.effectiveTo) >= end));
  if (!active.length) {
    const past = candidates.some((item) => item.effectiveTo && dateOnly(item.effectiveTo) < start);
    const future = candidates.some((item) => dateOnly(item.effectiveFrom) > end);
    const code = past ? 'EXPIRED_RULE_VERSION' : future ? 'FUTURE_RULE_VERSION' : 'MISSING_RULE_VERSION';
    throw new StatutoryRuleError(code, `No effective ${context.scheme} rule version covers this payroll period.`);
  }
  const selected = active[0]!;
  if (selected.classification === 'OFFICIAL' && (!selected.verifiedAt || !selected.verifiedById || !selected.sourceUrl.trim())) {
    throw new StatutoryRuleError('OFFICIAL_RULE_UNVERIFIED', `Official ${context.scheme} rule version is not verified.`);
  }
  if (selected.scheme === 'TDS' && selected.classification === 'OFFICIAL') {
    const rules = objectRules(selected.rules);
    if (!Array.isArray(rules.taxConfigurations) || rules.flatRate !== undefined) throw new StatutoryRuleError('INVALID_RULE', 'Official TDS rules require explicit regime and tax-year configurations with progressive slabs.');
    if (!rules.taxConfigurations.length || rules.taxConfigurations.some((raw) => { const config = objectRules(raw); return typeof config.regime !== 'string' || typeof config.taxYear !== 'string' || typeof config.taxYearStart !== 'string' || !Number.isInteger(config.periodsPerYear); })) throw new StatutoryRuleError('INVALID_RULE', 'Every official TDS configuration requires regime, tax year, tax-year start and periods per year.');
  }
  return selected;
}

export interface StatutoryCalculationInput {
  gross: number;
  components: Record<string, number>;
  periodMonths?: number;
  annualizedTaxableEarnings?: number;
  taxRegime?: string;
  taxYear?: string;
  declarations?: Record<string, number | null | undefined>;
  completedPeriods?: number;
  previouslyWithheldTds?: number;
}

export interface StatutoryCalculation {
  employeeContributions: Record<StatutoryScheme, number>;
  employerContributions: Record<StatutoryScheme, number>;
}

function finiteNonNegative(value: unknown, label: string): number {
  const number = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(number) || number < 0) throw new StatutoryRuleError('INVALID_RULE_OR_INPUT', `${label} must be a finite non-negative number.`);
  return number;
}

function round(value: number): number { return Math.round((value + Number.EPSILON) * 100) / 100; }
function objectRules(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new StatutoryRuleError('INVALID_RULE', 'Statutory rule payload must be an object.');
  return value as Record<string, unknown>;
}

function calculateProgressiveTax(rules: Record<string, unknown>, input: StatutoryCalculationInput): number {
  const configurations = rules.taxConfigurations;
  if (!Array.isArray(configurations)) {
    if (rules.flatRate === undefined) throw new StatutoryRuleError('INVALID_RULE', 'TDS requires an explicit regime configuration with progressive slabs.');
    const annualTaxable = input.annualizedTaxableEarnings ?? rules.annualizedTaxableEarnings;
    const annual = annualTaxable == null ? round(input.gross * 12) : finiteNonNegative(annualTaxable, 'TDS annualized taxable earnings');
    return round(annual * finiteNonNegative(rules.flatRate, 'TDS flat rate') / 100 / 12 * (input.periodMonths ?? 1));
  }
  const matched = configurations.map((item) => objectRules(item)).filter((item) => item.regime === input.taxRegime && (input.taxYear === undefined || item.taxYear === input.taxYear));
  if (matched.length !== 1) throw new StatutoryRuleError('TDS_CONFIGURATION_UNAVAILABLE', 'Exactly one approved TDS configuration must match the employee regime and tax year.');
  const config = matched[0]!;
  const periodsPerYear = finiteNonNegative(config.periodsPerYear, 'TDS periods per year');
  if (!Number.isInteger(periodsPerYear) || periodsPerYear < 1) throw new StatutoryRuleError('INVALID_RULE', 'TDS periods per year must be a positive integer.');
  const taxYearStart = typeof config.taxYearStart === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(config.taxYearStart) ? new Date(`${config.taxYearStart}T00:00:00.000Z`) : new Date(Number.NaN);
  if (!Number.isFinite(taxYearStart.getTime()) || taxYearStart.toISOString().slice(0, 10) !== config.taxYearStart) throw new StatutoryRuleError('INVALID_RULE', 'TDS tax-year start must be configured as a valid ISO date.');
  const annualValue = input.annualizedTaxableEarnings ?? rules.annualizedTaxableEarnings;
  let taxable = annualValue == null ? round(input.gross * 12) : finiteNonNegative(annualValue, 'TDS annualized taxable earnings');
  const caps = config.deductionCaps && typeof config.deductionCaps === 'object' && !Array.isArray(config.deductionCaps) ? config.deductionCaps as Record<string, unknown> : {};
  for (const [key, raw] of Object.entries(input.declarations ?? {})) {
    if (raw == null) continue;
    const declared = finiteNonNegative(raw, `TDS declaration ${key}`);
    if (Object.hasOwn(caps, key)) taxable -= Math.min(declared, finiteNonNegative(caps[key], `TDS deduction cap ${key}`));
  }
  taxable = Math.max(0, taxable);
  if (!Array.isArray(config.slabs) || !config.slabs.length) throw new StatutoryRuleError('INVALID_RULE', 'TDS progressive tax slabs are required.');
  const sorted = config.slabs.map((raw) => objectRules(raw)).sort((left, right) => finiteNonNegative(left.minimumIncome, 'TDS slab minimum') - finiteNonNegative(right.minimumIncome, 'TDS slab minimum'));
  let annualTax = 0;
  for (let index = 0; index < sorted.length; index += 1) {
    const slab = sorted[index]!;
    const lower = finiteNonNegative(slab.minimumIncome, 'TDS slab minimum');
    const upper = slab.maximumIncome == null ? Number.POSITIVE_INFINITY : finiteNonNegative(slab.maximumIncome, 'TDS slab maximum');
    if (upper <= lower || (index > 0 && lower !== finiteNonNegative(sorted[index - 1]!.maximumIncome, 'TDS prior slab maximum'))) throw new StatutoryRuleError('INVALID_RULE', 'TDS slabs must be contiguous and strictly increasing.');
    annualTax += Math.max(0, Math.min(taxable, upper) - lower) * finiteNonNegative(slab.rate, 'TDS slab rate') / 100;
  }
  annualTax = Math.max(0, annualTax - finiteNonNegative(config.rebate ?? 0, 'TDS rebate'));
  const prior = finiteNonNegative(input.previouslyWithheldTds ?? 0, 'Previously withheld TDS');
  const completed = finiteNonNegative(input.completedPeriods ?? 0, 'Completed TDS periods');
  if (!Number.isInteger(completed) || completed >= periodsPerYear) throw new StatutoryRuleError('INVALID_RULE_OR_INPUT', 'Completed TDS periods must be a whole number below the configured periods per year.');
  return round(Math.max(0, annualTax - prior) / Math.max(1, periodsPerYear - completed));
}

export function calculateStatutoryDeductions(selected: Partial<Record<StatutoryScheme, StatutoryRuleVersion>>, input: StatutoryCalculationInput): StatutoryCalculation {
  const gross = finiteNonNegative(input.gross, 'Gross salary');
  const months = finiteNonNegative(input.periodMonths ?? 1, 'Period months');
  const employee: Record<StatutoryScheme, number> = { PF: 0, ESI: 0, PT: 0, TDS: 0 };
  const employer: Record<StatutoryScheme, number> = { PF: 0, ESI: 0, PT: 0, TDS: 0 };
  for (const scheme of ['PF', 'ESI', 'PT', 'TDS'] as const) {
    const version = selected[scheme];
    if (!version) continue;
    const rules = objectRules(version.rules);
    if (scheme === 'PF') {
      const componentCodes = Array.isArray(rules.wageComponents) ? rules.wageComponents : ['BASIC', 'DA'];
      const wages = componentCodes.reduce((sum, code) => sum + finiteNonNegative(input.components[String(code)] ?? 0, `PF component ${String(code)}`), 0);
      const base = Math.min(wages, finiteNonNegative(rules.wageCap, 'PF wage cap'));
      employee.PF = round(base * finiteNonNegative(rules.employeeRate, 'PF employee rate') / 100);
      employer.PF = round(base * finiteNonNegative(rules.employerRate, 'PF employer rate') / 100);
    } else if (scheme === 'ESI') {
      if (gross <= finiteNonNegative(rules.grossEligibilityThreshold, 'ESI threshold')) {
        employee.ESI = round(gross * finiteNonNegative(rules.employeeRate, 'ESI employee rate') / 100);
        employer.ESI = round(gross * finiteNonNegative(rules.employerRate, 'ESI employer rate') / 100);
      }
    } else if (scheme === 'PT') {
      const slabs = rules.slabs;
      if (!Array.isArray(slabs)) throw new StatutoryRuleError('INVALID_RULE', 'PT slabs are required.');
      const matches = slabs.filter((value) => {
        const slab = objectRules(value);
        return gross >= finiteNonNegative(slab.minimumGross, 'PT slab minimum') && (slab.maximumGross == null || gross <= finiteNonNegative(slab.maximumGross, 'PT slab maximum'));
      });
      if (matches.length !== 1) throw new StatutoryRuleError('INVALID_RULE', 'PT gross salary must match exactly one slab.');
      employee.PT = round(finiteNonNegative(objectRules(matches[0]).amount, 'PT amount'));
    } else {
      employee.TDS = calculateProgressiveTax(rules, input) * months;
    }
  }
  return { employeeContributions: employee, employerContributions: employer };
}
