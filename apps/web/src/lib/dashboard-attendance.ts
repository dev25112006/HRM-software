export type DashboardAttendanceSummary = {
  totalEmployees: number;
  present: number;
  late: number;
  absent: number;
  onLeave: number;
  incomplete: number;
};

export function dashboardAttendancePoints(summary: DashboardAttendanceSummary) {
  return [
    { label: 'PRESENT', value: summary.present },
    { label: 'LATE', value: summary.late },
    { label: 'ABSENT', value: summary.absent },
    { label: 'ON_LEAVE', value: summary.onLeave },
    { label: 'INCOMPLETE', value: summary.incomplete },
  ].filter((point) => point.value > 0);
}
