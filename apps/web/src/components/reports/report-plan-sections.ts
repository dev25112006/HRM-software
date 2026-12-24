const BASIC_REPORT_MODULES: ReadonlyArray<readonly [section: string, module: string]> = [
  ['workforce', 'employees'],
  ['attendance', 'attendance'],
  ['leave', 'leave'],
  ['documents', 'documents'],
  ['helpdesk', 'employee-helpdesk'],
  ['onboarding', 'onboarding-offboarding'],
];

export function basicReportSections(planModules: string[] | null) {
  if (planModules === null) return BASIC_REPORT_MODULES.map(([section]) => section);
  return BASIC_REPORT_MODULES.filter(([, module]) => planModules.includes(module)).map(([section]) => section);
}
