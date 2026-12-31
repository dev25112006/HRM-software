import { SearchCategory } from './global-search.dto';

const CATEGORY_WORDS: Record<SearchCategory, string[]> = {
  employees: ['employee', 'employees', 'staff', 'profile', 'profiles'],
  attendance: ['attendance', 'attendances', 'present', 'absent', 'late', 'halfday', 'shift', 'shifts', 'punch'],
  leave: ['leave', 'leaves', 'vacation', 'pto', 'absence'],
  payroll: ['payroll', 'payslip', 'payslips', 'salary', 'salaries', 'wage', 'wages'],
  recruitment: ['candidate', 'candidates', 'recruitment', 'hiring', 'job', 'jobs', 'opening', 'openings', 'application', 'applications'],
  documents: ['document', 'documents', 'file', 'files', 'agreement', 'agreements', 'policy', 'policies'],
  projects: ['project', 'projects', 'task', 'tasks', 'work'],
  vendors: ['vendor', 'vendors', 'supplier', 'suppliers', 'contract', 'contracts'],
  assets: ['asset', 'assets', 'laptop', 'equipment'],
  helpdesk: ['helpdesk', 'ticket', 'tickets', 'support'],
  training: ['training', 'course', 'courses', 'enrollment', 'enrollments'],
  lifecycle: ['onboarding', 'offboarding', 'lifecycle'],
  settings: ['organization', 'organisation', 'settings', 'company'],
  subscription: ['subscription', 'subscriptions', 'billing', 'plan'],
  organizations: ['organization', 'organizations', 'organisation', 'organisations'],
  platform_users: ['platform user', 'platform users', 'admin', 'admins'],
  audit_logs: ['audit', 'audits', 'audit log', 'audit logs'],
  departments: ['department', 'departments'],
  designations: ['designation', 'designations', 'role', 'roles'],
};

const STATUS_MAP: Record<string, Partial<Record<SearchCategory, string[]>>> = {
  pending: { leave: ['PENDING'], helpdesk: ['PENDING'], lifecycle: ['PENDING_APPROVAL'], training: ['ASSIGNED'], recruitment: ['APPLIED'] },
  approved: { leave: ['APPROVED'], payroll: ['APPROVED'] },
  rejected: { leave: ['REJECTED'], recruitment: ['REJECTED'] },
  cancelled: { leave: ['CANCELLED'], lifecycle: ['CANCELLED'], projects: ['CANCELLED'] },
  canceled: { leave: ['CANCELLED'], lifecycle: ['CANCELLED'], projects: ['CANCELLED'] },
  completed: { projects: ['COMPLETED'], training: ['COMPLETED'], lifecycle: ['COMPLETED'] },
  complete: { projects: ['COMPLETED'], training: ['COMPLETED'], lifecycle: ['COMPLETED'] },
  open: { helpdesk: ['OPEN'], recruitment: ['OPEN'] },
  resolved: { helpdesk: ['RESOLVED'] },
  closed: { helpdesk: ['CLOSED'] },
  late: { attendance: ['LATE'] },
  absent: { attendance: ['ABSENT'] },
  present: { attendance: ['PRESENT'] },
  'half-day': { attendance: ['HALF_DAY'] },
  halfday: { attendance: ['HALF_DAY'] },
  finalized: { payroll: ['FINALIZED'] },
  finalised: { payroll: ['FINALIZED'] },
  draft: { payroll: ['DRAFT'], recruitment: ['DRAFT'] },
  selected: { recruitment: ['SELECTED'] },
  hired: { recruitment: ['HIRED'] },
  available: { assets: ['AVAILABLE'] },
  assigned: { assets: ['ASSIGNED'], training: ['ASSIGNED'] },
  maintenance: { assets: ['UNDER_MAINTENANCE'] },
  retired: { assets: ['RETIRED'] },
  active: { employees: ['ACTIVE'], vendors: ['ACTIVE'], assets: ['AVAILABLE'] },
  inactive: { employees: ['INACTIVE'], vendors: ['INACTIVE'] },
  onhold: { vendors: ['ON_HOLD'] },
};

const FILLER = new Set(['a', 'an', 'and', 'for', 'in', 'of', 'the', 'to', 'my', 'me', 'today', 'yesterday', 'last', 'this']);

export type InterpretedSearch = {
  terms: string[];
  categories: SearchCategory[];
  statuses: Partial<Record<SearchCategory, string[]>>;
  date: 'today' | 'yesterday' | null;
  shiftRequested: boolean;
};

export function interpretGlobalSearch(input: string): InterpretedSearch {
  const tokens = input.toLocaleLowerCase().match(/[\p{L}\p{N}@._-]+/gu) ?? [];
  const categories = new Set<SearchCategory>();
  const statuses: Partial<Record<SearchCategory, string[]>> = {};
  const consumed = new Set<string>();
  let date: InterpretedSearch['date'] = null;
  for (const token of tokens) {
    if (token === 'today' || token === 'yesterday') { date = token; consumed.add(token); }
    for (const category of Object.keys(CATEGORY_WORDS) as SearchCategory[]) {
      if (CATEGORY_WORDS[category].includes(token)) {
        categories.add(category);
        if (!['laptop', 'equipment', 'agreement', 'agreements', 'policy', 'policies', 'contract', 'contracts'].includes(token)) consumed.add(token);
      }
    }
    const status = STATUS_MAP[token];
    if (status) {
      consumed.add(token);
      for (const [category, values] of Object.entries(status) as [SearchCategory, string[]][]) {
        statuses[category] = [...new Set([...(statuses[category] ?? []), ...values])];
      }
    }
  }
  const terms = tokens.filter((token) => !consumed.has(token) && !FILLER.has(token));
  return { terms, categories: [...categories], statuses, date, shiftRequested: tokens.some((token) => token === 'shift' || token === 'shifts') };
}

export function keywordMatchScore(title: string, query: string): number {
  const normalizedTitle = title.toLocaleLowerCase();
  const normalizedQuery = query.toLocaleLowerCase().trim();
  if (!normalizedQuery) return 0;
  if (normalizedTitle === normalizedQuery) return 3;
  if (normalizedTitle.startsWith(normalizedQuery)) return 2;
  if (normalizedTitle.includes(normalizedQuery)) return 1;
  return 0;
}
