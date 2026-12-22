import { DepartmentManagement } from '../department-management';

export default function OrganizationDepartmentsPage() {
  return <div className="mx-auto max-w-7xl"><header className="mb-5"><p className="text-xs font-semibold uppercase tracking-wide text-primary">Organization setup</p><h1 className="mt-1 text-2xl font-bold">Departments</h1><p className="mt-1 text-sm text-muted-foreground">Configure organization departments and review existing employee assignments.</p></header><DepartmentManagement /></div>;
}
