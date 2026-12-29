export function canManageRecruitment(role: string | null | undefined, permissions: readonly string[]): boolean {
  return (role === 'org_admin' || role === 'hr_manager') && permissions.includes('recruitment.manage.job-openings');
}
