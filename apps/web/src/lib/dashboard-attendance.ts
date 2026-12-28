export type DashboardAttendanceSummary = {
  totalEmployees: number;
  present: number;
  late: number;
  halfDay: number;
  earlyLeave: number;
  absent: number;
  onLeave: number;
  incomplete: number;
};

export function dashboardAttendancePoints(summary: DashboardAttendanceSummary) {
  return [
    { label: 'PRESENT', value: summary.present },
    { label: 'LATE', value: summary.late },
    { label: 'HALF_DAY', value: summary.halfDay },
    { label: 'EARLY_LEAVE', value: summary.earlyLeave },
    { label: 'ABSENT', value: summary.absent },
    { label: 'ON_LEAVE', value: summary.onLeave },
    { label: 'INCOMPLETE', value: summary.incomplete },
  ].filter((point) => point.value > 0);
}

export function dashboardAttendanceOverview(summary: DashboardAttendanceSummary) {
  return {
    checkedIn: summary.present + summary.late + summary.halfDay + summary.earlyLeave,
    eligibleEmployeeDays: summary.totalEmployees,
  };
}
