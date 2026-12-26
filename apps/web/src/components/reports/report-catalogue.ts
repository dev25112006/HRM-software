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

export const reportCategory = (id: string) => REPORT_CATEGORIES.find((category) => category.id === id);
export const reportDefinition = (id: string) => REPORT_DEFINITIONS.find((report) => report.id === id);
