'use client';

import { EmployeeForm } from '@/components/employees/EmployeeForm';

export default function NewEmployeePage() {
  return (
    <div className="mx-auto max-w-6xl">
      <EmployeeForm mode="create" />
    </div>
  );
}
