export type StatutoryScheme = 'PF' | 'ESI' | 'PT' | 'TDS';
export type RuleClassification = 'OFFICIAL' | 'SYNTHETIC_TEST_ONLY';

export interface StatutoryRuleVersion {
  id: string;
  organizationId: string;
  scheme: StatutoryScheme;
  jurisdiction: string;
  sourceUrl: string;
  effectiveFrom: Date;
  effectiveTo: Date | null;
  classification: RuleClassification;
  verifiedAt: Date | null;
  verifiedById: string | null;
  rules: unknown;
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
  const candidates = scoped.filter((item) => item.classification === (syntheticAllowed ? 'SYNTHETIC_TEST_ONLY' : 'OFFICIAL'));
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
  return selected;
}

export interface StatutoryCalculationInput {
  gross: number;
  components: Record<string, number>;
  periodMonths?: number;
  annualizedTaxableEarnings?: number;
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
      const declaredAnnualTaxable = input.annualizedTaxableEarnings ?? rules.annualizedTaxableEarnings;
      const annualTaxable = declaredAnnualTaxable == null ? round(gross * 12) : finiteNonNegative(declaredAnnualTaxable, 'TDS annualized taxable earnings');
      employee.TDS = round(annualTaxable * finiteNonNegative(rules.flatRate, 'TDS flat rate') / 100 / 12 * months);
    }
  }
  return { employeeContributions: employee, employerContributions: employer };
}
