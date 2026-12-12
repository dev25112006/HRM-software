import { ShiftManagement } from '@/components/attendance/ShiftManagement';

export default function AttendanceShiftsPage() {
  return <main className="space-y-5"><div><h1 className="text-2xl font-semibold">Shift Management</h1><p className="mt-1 text-sm text-muted-foreground">Configure working schedules for your organization.</p></div><ShiftManagement /></main>;
}
