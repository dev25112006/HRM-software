export const STANDARD_DEPARTMENTS = [
  'Operations',
  'Marketing',
  'Sales',
  'Finance & Accounting',
  'Human Resources (HR)',
  'Information Technology (IT)',
] as const;

const aliases: Record<(typeof STANDARD_DEPARTMENTS)[number], string[]> = {
  Operations: ['operations'],
  Marketing: ['marketing'],
  Sales: ['sales'],
  'Finance & Accounting': ['finance & accounting', 'finance', 'accounting'],
  'Human Resources (HR)': ['human resources (hr)', 'human resources', 'hr'],
  'Information Technology (IT)': ['information technology (it)', 'information technology', 'it'],
};

/** Preserves tenant IDs, normalizes familiar names, and keeps custom departments visible. */
export function standardDepartmentOptions(rows: { id: string; name: string }[]): { id: string; name: string }[] {
  const normalizedRows = rows.map((row) => ({ ...row, normalized: row.name.trim().toLocaleLowerCase() }));
  const standard = STANDARD_DEPARTMENTS.flatMap((name) => {
    const match = normalizedRows.find((row) => aliases[name].includes(row.normalized));
    return match ? [{ id: match.id, name }] : [];
  });
  const standardIds = new Set(standard.map(({ id }) => id));
  const custom = normalizedRows.filter((row) => !standardIds.has(row.id)).map(({ id, name }) => ({ id, name: name.trim() }));
  return [...standard, ...custom];
}
