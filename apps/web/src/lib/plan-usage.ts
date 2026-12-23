export type PlanUsage = { billableUsers: number; employeeCount: number };
export type PlanLimits = { maxUsers?: unknown; maxEmployees?: unknown; employeeLimit?: unknown };

function finiteLimit(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

export function exceededPlanUsage(usage: PlanUsage, limits: PlanLimits) {
  const userLimit = finiteLimit(limits.maxUsers);
  const employeeLimit = finiteLimit(limits.maxEmployees) ?? finiteLimit(limits.employeeLimit);
  return {
    users: userLimit !== null && usage.billableUsers > userLimit ? userLimit : null,
    employees: employeeLimit !== null && usage.employeeCount > employeeLimit ? employeeLimit : null,
  };
}
