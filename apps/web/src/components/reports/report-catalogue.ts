export type ReportDataSection =
  | 'workforce'
  | 'attendance'
  | 'leave'
  | 'payroll'
  | 'recruitment'
  | 'onboarding'
  | 'offboarding'
  | 'engagement'
  | 'projects'
  | 'assets'
  | 'helpdesk'
  | 'training';

export type ReportDefinition = {
  id: string;
  title: string;
  description: string;
  section: ReportDataSection;
  exportId: string;
  dataKey: string;
  permission: string;
  module: string;
  sensitivity?: 'payroll';
};

export type ReportCategory = {
  id: string;
  title: string;
  description: string;
  reportIds: string[];
  dataSections: ReportDataSection[];
  permission: string;
  module: string;
  icon: 'workforce' | 'attendance' | 'leave' | 'payroll' | 'department' | 'lifecycle' | 'recruitment' | 'offboarding' | 'performance' | 'training' | 'assets' | 'helpdesk' | 'engagement' | 'projects';
  unavailableReports?: string[];
};

const define = (
  id: string,
  title: string,
  description: string,
  section: ReportDataSection,
  exportId: string,
  dataKey: string,
  permission: string,
  module: string,
  sensitivity?: ReportDefinition['sensitivity'],
): ReportDefinition => ({ id, title, description, section, exportId, dataKey, permission, module, ...(sensitivity ? { sensitivity } : {}) });

export const REPORT_DEFINITIONS: readonly ReportDefinition[] = [
  define('workforce.headcount', 'Employee Headcount Report', 'Current employee counts and employment status.', 'workforce', 'headcount', 'byStatus', 'employees.view', 'employees'),
  define('workforce.directory', 'Employee Directory Report', 'Employee ID, separate first and last names, department, designation and employment status.', 'workforce', 'directory', 'rows', 'employees.view', 'employees'),
  define('workforce.status', 'Employee Status Report', 'Active and inactive employees by their recorded employment status.', 'workforce', 'employee-status', 'byStatus', 'employees.view', 'employees'),
  define('workforce.type', 'Employment Type Report', 'Employee counts by recorded employment type.', 'workforce', 'employment-type', 'byEmploymentType', 'employees.view', 'employees'),

  define('attendance.daily', 'Daily Attendance Report', 'Daily attendance with date, time-only punches and working hours.', 'attendance', 'daily-register', 'history', 'attendance.view', 'attendance'),
  define('attendance.monthly', 'Monthly Attendance Summary', 'Attendance status counts across the selected reporting period.', 'attendance', 'monthly-summary', 'trendByStatus', 'attendance.view', 'attendance'),
  define('attendance.late', 'Late Arrival Report', 'Attendance records classified as late in the selected period.', 'attendance', 'late-arrivals', 'history', 'attendance.view', 'attendance'),
  define('attendance.early', 'Early Departure Report', 'Attendance records classified as early departure.', 'attendance', 'early-departures', 'history', 'attendance.view', 'attendance'),
  define('attendance.absence', 'Absence Report', 'Attendance records classified as absent.', 'attendance', 'absenteeism', 'history', 'attendance.view', 'attendance'),
  define('attendance.status', 'Attendance Status Distribution', 'Recorded attendance statuses for the selected period.', 'attendance', 'status-summary', 'byStatus', 'attendance.view', 'attendance'),

  define('leave.summary', 'Leave Summary Report', 'Leave requests grouped by approval status.', 'leave', 'status', 'byStatus', 'leave.view', 'leave'),
  define('leave.balance', 'Employee Leave Balance Report', 'Available and used leave day totals from leave balances.', 'leave', 'balances', 'balanceSummary', 'leave.view', 'leave'),
  define('leave.utilization', 'Leave Utilization Report', 'Leave request counts and requested days by leave type.', 'leave', 'type', 'byType', 'leave.view', 'leave'),
  define('leave.pending', 'Leave Approval Pending Report', 'Leave requests awaiting an approval decision.', 'leave', 'leave-register', 'recentApplications', 'leave.view', 'leave'),
  define('leave.trend', 'Leave Utilization Trend', 'Monthly leave request and day totals by type.', 'leave', 'monthly-trends', 'byMonthAndType', 'leave.view', 'leave'),

  define('payroll.register', 'Payroll Register Report', 'Finalized employee payroll rows with period, gross earnings, deductions, net pay and currency.', 'payroll', 'register', 'rows', 'payroll.view', 'payroll', 'payroll'),
  define('payroll.monthly', 'Monthly Payroll Summary', 'Finalized gross, deduction and net totals grouped by payroll period.', 'payroll', 'monthly-cost', 'byMonth', 'payroll.view', 'payroll', 'payroll'),
  define('payroll.structure', 'Department Payroll Cost Report', 'Finalized department gross, deductions and net grouped by currency.', 'payroll', 'department-cost', 'byDepartment', 'payroll.view', 'payroll', 'payroll'),
  define('payroll.period-status', 'Payroll Period Status', 'Payroll periods by their recorded workflow status.', 'payroll', 'period-status', 'byStatus', 'payroll.view', 'payroll', 'payroll'),

  define('department.employees', 'Department-wise Employee Report', 'Employee distribution by department.', 'workforce', 'department', 'byDepartment', 'employees.view', 'employees'),
  define('department.designations', 'Designation-wise Employee Report', 'Employee distribution by designation.', 'workforce', 'designation', 'byDesignation', 'employees.view', 'employees'),
  define('department.attendance', 'Department Attendance Report', 'Attendance records grouped by department.', 'attendance', 'department', 'byDepartment', 'attendance.view', 'attendance'),
  define('department.leave', 'Department Leave Analysis', 'Leave request volume and days grouped by department.', 'leave', 'department', 'byDepartment', 'leave.view', 'leave'),

  define('lifecycle.joiners', 'New Joiners Report', 'Employees whose recorded hire date falls in the selected period.', 'workforce', 'joiners', 'joinersByMonth', 'employees.view', 'employees'),
  define('lifecycle.joiner-register', 'Recent Joiners Register', 'Recent joiners with employee and organizational fields.', 'workforce', 'joiner-register', 'recentJoiners', 'employees.view', 'employees'),
  define('lifecycle.probation', 'Probation Status Report', 'Employees with configured probation end dates in the selected period.', 'workforce', 'probation-status', 'probationRows', 'employees.view', 'employees'),
  define('lifecycle.confirmation', 'Confirmation Due Report', 'Active employees with a probation end date and no recorded confirmation date.', 'workforce', 'confirmation-due', 'confirmationDueRows', 'employees.view', 'employees'),
  define('lifecycle.tenure', 'Employee Tenure Report', 'Active employee counts grouped into tenure bands calculated from hire dates.', 'workforce', 'tenure', 'tenureByBand', 'employees.view', 'employees'),

  define('recruitment.pipeline', 'Recruitment Pipeline Report', 'Applications grouped by current recruitment stage.', 'recruitment', 'pipeline', 'applicationsByStage', 'recruitment.view.dashboard', 'recruitment'),
  define('recruitment.hiring', 'Hiring Summary Report', 'Job opening and interview counts from recruitment records.', 'recruitment', 'hiring-activity', 'hiringActivity', 'recruitment.view.dashboard', 'recruitment'),
  define('recruitment.applications', 'Candidate Application Register', 'Application references, job, stage, source and application dates.', 'recruitment', 'application-register', 'applicationRows', 'recruitment.view.dashboard', 'recruitment'),
  define('recruitment.openings', 'Job Opening Status Report', 'Job openings grouped by their recorded status.', 'recruitment', 'opening-status', 'jobsByStatus', 'recruitment.view.dashboard', 'recruitment'),
  define('recruitment.trend', 'Application Trend Report', 'Applications received by month.', 'recruitment', 'application-trend', 'applicationsByMonth', 'recruitment.view.dashboard', 'recruitment'),
  define('onboarding.status', 'Onboarding Progress Report', 'Onboarding cases grouped by workflow status.', 'onboarding', 'status', 'byStatus', 'lifecycle.view', 'onboarding-offboarding'),
  define('onboarding.tasks', 'Onboarding Pending Tasks Report', 'Required onboarding tasks grouped by their current status.', 'onboarding', 'task-status', 'requiredTasksByStatus', 'lifecycle.view', 'onboarding-offboarding'),

  define('offboarding.exits', 'Exit Summary Report', 'Offboarding cases by status and recorded effective date.', 'offboarding', 'case-register', 'rows', 'lifecycle.view', 'onboarding-offboarding'),
  define('offboarding.separation-register', 'Employee Separation Report', 'Employee exits by their recorded profile exit date.', 'offboarding', 'employee-separation', 'separationRows', 'lifecycle.view', 'onboarding-offboarding'),
  define('offboarding.attrition', 'Separation Trend Report', 'Recorded employment end dates grouped by month; this is a count, not an attrition rate.', 'offboarding', 'separation-trend', 'separationsByMonth', 'lifecycle.view', 'onboarding-offboarding'),
  define('offboarding.clearance', 'Exit Clearance Report', 'Required offboarding tasks grouped by recorded status.', 'offboarding', 'clearance-status', 'requiredTasksByStatus', 'lifecycle.view', 'onboarding-offboarding'),
  define('offboarding.pending', 'Pending Exit Clearance Report', 'Count of required offboarding tasks that are not completed.', 'offboarding', 'pending-clearance', 'pendingTasks', 'lifecycle.view', 'onboarding-offboarding'),

  define('training.participation', 'Training Participation Report', 'Training enrollment and department participation records.', 'training', 'department', 'byDepartment', 'training.manage', 'training-development'),
  define('training.completion', 'Training Completion Report', 'Training enrollments grouped by their recorded completion status.', 'training', 'completion', 'byStatus', 'training.manage', 'training-development'),
  define('training.skills', 'Employee Skill Development Report', 'Training programs and enrollment outcomes recorded for employees.', 'training', 'programs', 'rows', 'training.manage', 'training-development'),
  define('training.effectiveness', 'Training Effectiveness Summary', 'Completed enrollments and completion rate from recorded enrollment states.', 'training', 'completion-summary', 'trainingSummary', 'training.manage', 'training-development'),

  define('assets.allocation', 'Employee Asset Allocation Report', 'Asset assignments currently recorded in the organization.', 'assets', 'active-assignments', 'activeAssignments', 'assets.manage', 'asset-management'),
  define('assets.pending-return', 'Asset Return Pending Report', 'Assets with an active, unreturned assignment.', 'assets', 'active-assignments', 'activeAssignments', 'assets.manage', 'asset-management'),
  define('assets.inventory', 'Asset Inventory Summary', 'Assets grouped by recorded status and category.', 'assets', 'status', 'byStatus', 'assets.manage', 'asset-management'),
  define('assets.history', 'Asset Assignment History', 'Paginated asset assignment and return details.', 'assets', 'assignment-history', 'historyRows', 'assets.manage', 'asset-management'),

  define('helpdesk.summary', 'Helpdesk Ticket Summary', 'Tickets grouped by recorded status and priority.', 'helpdesk', 'status', 'byStatus', 'helpdesk.manage', 'employee-helpdesk'),
  define('helpdesk.resolution', 'Ticket Resolution Time Report', 'Average resolution duration from tickets with recorded resolution timestamps.', 'helpdesk', 'register', 'rows', 'helpdesk.manage', 'employee-helpdesk'),
  define('helpdesk.pending', 'Pending Ticket Report', 'Open and pending support tickets.', 'helpdesk', 'register', 'rows', 'helpdesk.manage', 'employee-helpdesk'),
  define('helpdesk.department', 'Department-wise Support Analysis', 'Support ticket counts by department and category.', 'helpdesk', 'category', 'byCategory', 'helpdesk.manage', 'employee-helpdesk'),
  define('helpdesk.priority', 'Ticket Priority Report', 'Tickets grouped by recorded priority.', 'helpdesk', 'priority', 'byPriority', 'helpdesk.manage', 'employee-helpdesk'),

  define('engagement.summary', 'Employee Engagement Summary', 'Engagement communication activity grouped by status.', 'engagement', 'status', 'byStatus', 'engagement.view', 'employee-engagement'),
  define('engagement.trend', 'Employee Engagement Trends', 'Published engagement communication activity by month.', 'engagement', 'trend', 'createdByMonth', 'engagement.view', 'employee-engagement'),

  define('projects.progress', 'Project Progress Report', 'Project and task status counts.', 'projects', 'project-status', 'byProjectStatus', 'projects.view', 'projects'),
  define('projects.tasks', 'Task Completion Report', 'Project tasks grouped by recorded workflow status.', 'projects', 'task-status', 'byTaskStatus', 'projects.view', 'projects'),
  define('projects.overdue', 'Overdue Tasks Report', 'Uncompleted tasks whose recorded due date has passed.', 'projects', 'overdue-tasks', 'overdueRows', 'projects.view', 'projects'),
  define('projects.workload', 'Employee Workload Summary', 'Task assignment counts returned by the project reporting API.', 'projects', 'tasks', 'rows', 'projects.view', 'projects'),
] as const;

export const REPORT_CATEGORIES: readonly ReportCategory[] = [
  { id: 'workforce', title: 'Workforce & Employee Analytics', description: 'Employee directory, headcount and employment mix.', reportIds: ['workforce.headcount', 'workforce.directory', 'workforce.status', 'workforce.type'], dataSections: ['workforce'], permission: 'employees.view', module: 'employees', icon: 'workforce' },
  { id: 'attendance', title: 'Attendance & Time Management', description: 'Daily attendance records, punctuality and status trends.', reportIds: ['attendance.daily', 'attendance.monthly', 'attendance.late', 'attendance.early', 'attendance.absence', 'attendance.status'], dataSections: ['attendance'], permission: 'attendance.view', module: 'attendance', icon: 'attendance' },
  { id: 'leave', title: 'Leave & Absence Management', description: 'Leave requests, balance, utilization and approval activity.', reportIds: ['leave.summary', 'leave.balance', 'leave.utilization', 'leave.pending', 'leave.trend'], dataSections: ['leave'], permission: 'leave.view', module: 'leave', icon: 'leave' },
  { id: 'payroll', title: 'Payroll & Compensation', description: 'Finalized payroll totals and period workflow summaries.', reportIds: ['payroll.register', 'payroll.monthly', 'payroll.structure', 'payroll.period-status'], dataSections: ['payroll'], permission: 'payroll.view', module: 'payroll', icon: 'payroll' },
  { id: 'departments', title: 'Department & Designation Analytics', description: 'Employee, attendance and leave comparisons by organizational dimensions.', reportIds: ['department.employees', 'department.designations', 'department.attendance', 'department.leave'], dataSections: ['workforce', 'attendance', 'leave'], permission: 'employees.view', module: 'employees', icon: 'department' },
  { id: 'lifecycle', title: 'Employee Lifecycle', description: 'Joining, probation, confirmation and tenure records.', reportIds: ['lifecycle.joiners', 'lifecycle.joiner-register', 'lifecycle.probation', 'lifecycle.confirmation', 'lifecycle.tenure'], dataSections: ['workforce'], permission: 'employees.view', module: 'employees', icon: 'lifecycle' },
  { id: 'recruitment-onboarding', title: 'Recruitment & Onboarding', description: 'Hiring pipeline, applications and onboarding workflow status.', reportIds: ['recruitment.pipeline', 'recruitment.hiring', 'recruitment.applications', 'recruitment.openings', 'recruitment.trend', 'onboarding.status', 'onboarding.tasks'], dataSections: ['recruitment', 'onboarding'], permission: 'recruitment.view.dashboard', module: 'recruitment', icon: 'recruitment' },
  { id: 'offboarding', title: 'Offboarding & Attrition', description: 'Recorded separations and exit clearance tasks.', reportIds: ['offboarding.exits', 'offboarding.separation-register', 'offboarding.attrition', 'offboarding.clearance', 'offboarding.pending'], dataSections: ['offboarding'], permission: 'lifecycle.view', module: 'onboarding-offboarding', icon: 'offboarding' },
  { id: 'performance', title: 'Performance Management', description: 'Performance reviews, goals and appraisal cycles are not represented by an application data model yet.', reportIds: [], dataSections: [], permission: 'reports.view', module: 'reports', icon: 'performance', unavailableReports: ['Performance Review Status', 'Employee Performance Summary', 'Goal Completion Report', 'Appraisal Cycle Summary'] },
  { id: 'training', title: 'Training & Development', description: 'Training participation and completion from recorded enrollments.', reportIds: ['training.participation', 'training.completion', 'training.skills', 'training.effectiveness'], dataSections: ['training'], permission: 'training.manage', module: 'training-development', icon: 'training' },
  { id: 'assets', title: 'Asset Management', description: 'Inventory, employee assignments and outstanding returns.', reportIds: ['assets.allocation', 'assets.pending-return', 'assets.inventory', 'assets.history'], dataSections: ['assets'], permission: 'assets.manage', module: 'asset-management', icon: 'assets' },
  { id: 'helpdesk', title: 'Helpdesk & Support', description: 'Ticket volume, priorities and resolution records.', reportIds: ['helpdesk.summary', 'helpdesk.resolution', 'helpdesk.pending', 'helpdesk.department', 'helpdesk.priority'], dataSections: ['helpdesk'], permission: 'helpdesk.manage', module: 'employee-helpdesk', icon: 'helpdesk' },
  { id: 'engagement', title: 'Employee Engagement & Culture', description: 'Published engagement communications. Survey, feedback and recognition records are not available.', reportIds: ['engagement.summary', 'engagement.trend'], dataSections: ['engagement'], permission: 'engagement.view', module: 'employee-engagement', icon: 'engagement', unavailableReports: ['Employee Feedback Summary', 'Recognition & Appreciation Report', 'Employee Satisfaction Trends'] },
  { id: 'projects', title: 'Projects, Tasks & Productivity', description: 'Projects, tasks, overdue work and task assignment records.', reportIds: ['projects.progress', 'projects.tasks', 'projects.overdue', 'projects.workload'], dataSections: ['projects'], permission: 'projects.view', module: 'projects', icon: 'projects' },
];

export const REPORT_CATEGORY_COLORS = {
  workforce: { card: 'border-blue-200 bg-gradient-to-br from-blue-50 via-blue-100/80 to-sky-100 dark:border-blue-800 dark:from-blue-950 dark:via-blue-900/70 dark:to-sky-950', icon: 'bg-blue-700 text-white dark:bg-blue-300 dark:text-blue-950', badge: 'bg-blue-200/80 text-blue-950 dark:bg-blue-900 dark:text-blue-100' },
  attendance: { card: 'border-teal-200 bg-gradient-to-br from-teal-50 via-teal-100/80 to-cyan-100 dark:border-teal-800 dark:from-teal-950 dark:via-teal-900/70 dark:to-cyan-950', icon: 'bg-teal-700 text-white dark:bg-teal-300 dark:text-teal-950', badge: 'bg-teal-200/80 text-teal-950 dark:bg-teal-900 dark:text-teal-100' },
  leave: { card: 'border-violet-200 bg-gradient-to-br from-violet-50 via-purple-100/80 to-violet-100 dark:border-violet-800 dark:from-violet-950 dark:via-purple-900/70 dark:to-violet-950', icon: 'bg-violet-700 text-white dark:bg-violet-300 dark:text-violet-950', badge: 'bg-violet-200/80 text-violet-950 dark:bg-violet-900 dark:text-violet-100' },
  payroll: { card: 'border-emerald-200 bg-gradient-to-br from-emerald-50 via-emerald-100/80 to-green-100 dark:border-emerald-800 dark:from-emerald-950 dark:via-emerald-900/70 dark:to-green-950', icon: 'bg-emerald-700 text-white dark:bg-emerald-300 dark:text-emerald-950', badge: 'bg-emerald-200/80 text-emerald-950 dark:bg-emerald-900 dark:text-emerald-100' },
  departments: { card: 'border-indigo-200 bg-gradient-to-br from-indigo-50 via-indigo-100/80 to-blue-100 dark:border-indigo-800 dark:from-indigo-950 dark:via-indigo-900/70 dark:to-blue-950', icon: 'bg-indigo-700 text-white dark:bg-indigo-300 dark:text-indigo-950', badge: 'bg-indigo-200/80 text-indigo-950 dark:bg-indigo-900 dark:text-indigo-100' },
  lifecycle: { card: 'border-cyan-200 bg-gradient-to-br from-cyan-50 via-cyan-100/80 to-sky-100 dark:border-cyan-800 dark:from-cyan-950 dark:via-cyan-900/70 dark:to-sky-950', icon: 'bg-cyan-700 text-white dark:bg-cyan-300 dark:text-cyan-950', badge: 'bg-cyan-200/80 text-cyan-950 dark:bg-cyan-900 dark:text-cyan-100' },
  'recruitment-onboarding': { card: 'border-orange-200 bg-gradient-to-br from-orange-50 via-orange-100/80 to-amber-100 dark:border-orange-800 dark:from-orange-950 dark:via-orange-900/70 dark:to-amber-950', icon: 'bg-orange-700 text-white dark:bg-orange-300 dark:text-orange-950', badge: 'bg-orange-200/80 text-orange-950 dark:bg-orange-900 dark:text-orange-100' },
  offboarding: { card: 'border-rose-200 bg-gradient-to-br from-rose-50 via-rose-100/80 to-pink-100 dark:border-rose-800 dark:from-rose-950 dark:via-rose-900/70 dark:to-pink-950', icon: 'bg-rose-700 text-white dark:bg-rose-300 dark:text-rose-950', badge: 'bg-rose-200/80 text-rose-950 dark:bg-rose-900 dark:text-rose-100' },
  performance: { card: 'border-fuchsia-200 bg-gradient-to-br from-fuchsia-50 via-fuchsia-100/80 to-purple-100 dark:border-fuchsia-800 dark:from-fuchsia-950 dark:via-fuchsia-900/70 dark:to-purple-950', icon: 'bg-fuchsia-700 text-white dark:bg-fuchsia-300 dark:text-fuchsia-950', badge: 'bg-fuchsia-200/80 text-fuchsia-950 dark:bg-fuchsia-900 dark:text-fuchsia-100' },
  training: { card: 'border-sky-200 bg-gradient-to-br from-sky-50 via-sky-100/80 to-cyan-100 dark:border-sky-800 dark:from-sky-950 dark:via-sky-900/70 dark:to-cyan-950', icon: 'bg-sky-700 text-white dark:bg-sky-300 dark:text-sky-950', badge: 'bg-sky-200/80 text-sky-950 dark:bg-sky-900 dark:text-sky-100' },
  assets: { card: 'border-amber-200 bg-gradient-to-br from-amber-50 via-amber-100/80 to-yellow-100 dark:border-amber-800 dark:from-amber-950 dark:via-amber-900/70 dark:to-yellow-950', icon: 'bg-amber-700 text-white dark:bg-amber-300 dark:text-amber-950', badge: 'bg-amber-200/80 text-amber-950 dark:bg-amber-900 dark:text-amber-100' },
  helpdesk: { card: 'border-lime-200 bg-gradient-to-br from-lime-50 via-lime-100/80 to-green-100 dark:border-lime-800 dark:from-lime-950 dark:via-lime-900/70 dark:to-green-950', icon: 'bg-lime-700 text-white dark:bg-lime-300 dark:text-lime-950', badge: 'bg-lime-200/80 text-lime-950 dark:bg-lime-900 dark:text-lime-100' },
  engagement: { card: 'border-pink-200 bg-gradient-to-br from-pink-50 via-pink-100/80 to-rose-100 dark:border-pink-800 dark:from-pink-950 dark:via-pink-900/70 dark:to-rose-950', icon: 'bg-pink-700 text-white dark:bg-pink-300 dark:text-pink-950', badge: 'bg-pink-200/80 text-pink-950 dark:bg-pink-900 dark:text-pink-100' },
  projects: { card: 'border-blue-300 bg-gradient-to-br from-blue-100 via-indigo-100/90 to-indigo-200 dark:border-indigo-700 dark:from-blue-950 dark:via-indigo-950 dark:to-indigo-900', icon: 'bg-indigo-800 text-white dark:bg-indigo-300 dark:text-indigo-950', badge: 'bg-indigo-300/80 text-indigo-950 dark:bg-indigo-800 dark:text-indigo-100' },
} as const;

export const reportCategory = (id: string) => REPORT_CATEGORIES.find((category) => category.id === id);
export const reportDefinition = (id: string) => REPORT_DEFINITIONS.find((report) => report.id === id);
