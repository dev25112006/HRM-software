export const STANDARD_DEPARTMENT_ALIASES = new Map<string, string>([
  ['operations', 'Operations'],
  ['marketing', 'Marketing'],
  ['sales', 'Sales'],
  ['finance & accounting', 'Finance & Accounting'],
  ['finance', 'Finance & Accounting'],
  ['accounting', 'Finance & Accounting'],
  ['human resources (hr)', 'Human Resources (HR)'],
  ['human resources', 'Human Resources (HR)'],
  ['hr', 'Human Resources (HR)'],
  ['information technology (it)', 'Information Technology (IT)'],
  ['information technology', 'Information Technology (IT)'],
  ['it', 'Information Technology (IT)'],
]);

export function standardDepartmentLabel(name: string): string | null {
  return STANDARD_DEPARTMENT_ALIASES.get(name.trim().toLowerCase()) ?? null;
}
