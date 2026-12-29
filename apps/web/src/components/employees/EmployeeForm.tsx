'use client';

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { currencyLabel, formatCurrency } from '@/lib/currency';
import { useRouter } from 'next/navigation';
import {
  createBranch,
  createDesignation,
  createEmployee,
  createEmployeeProfileOption,
  fetchBranches,
  fetchDepartments,
  fetchDesignations,
  fetchEmployeeProfileOptions,
  fetchEmployees,
  updateEmployee,
  type Employee,
  type EmployeeProfileDetails,
  type EmployeeProfileOption,
  type EmployeeProfileOptionCategory,
} from '@/lib/employees';
import { GENDERS } from '@/lib/employeeMockData';
import {
  assignSalaryStructure,
  fetchEmployeePayrollProfile,
  fetchSalaryStructures,
  replaceSalaryAssignment,
  updatePayrollPrivateDetails,
  type EmployeePayrollProfile,
  type PayrollPrivateDetails,
  type SalaryStructure,
} from '@/lib/payroll';
import { fetchMe } from '@/lib/auth';
import { assignShift, fetchShifts, type Shift } from '@/lib/attendance';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Tabs } from '@/components/ui/Tabs';
import { Card } from '@/components/ui/Card';
import { ProfilePhotoUpload } from '@/components/ProfilePhotoUpload';
import { SearchableCreatableSelect, type SearchableOption } from '@/components/ui/SearchableCreatableSelect';
import { localDateInputValue } from '@/lib/date-input';

export type EmployeeFormMode = 'create' | 'edit';

export interface EmployeeFormProps {
  mode: EmployeeFormMode;
  initial?: Employee;
  onSave?: (employee: Employee) => void;
  onCancel?: () => void;
}

interface FormValues {
  firstName: string;
  lastName: string;
  workEmail: string;
  personalEmail: string;
  phone: string;
  alternatePhone: string;
  employeeId: string;
  hireDate: string;
  employmentType: string;
  employmentStatus: string;
  branchId: string;
  departmentId: string;
  designationId: string;
  managerId: string;
  dateOfBirth: string;
  gender: string;
  nationality: string;
  maritalStatus: string;
  bloodGroup: string;
  currentAddress: string;
  permanentAddress: string;
  city: string;
  state: string;
  country: string;
  postalCode: string;
  emergencyContactName: string;
  emergencyContactRelationship: string;
  emergencyContactPhone: string;
  emergencyContactEmail: string;
  probationEndDate: string;
  confirmationDate: string;
  workLocation: string;
  businessUnit: string;
  team: string;
  costCenter: string;
  employeeCategory: string;
  noticePeriodDays: string;
  contractStartDate: string;
  contractEndDate: string;
  exitDate: string;
  exitReason: string;
}

interface ReferenceOption {
  id: string;
  name: string;
}

const EMPTY_VALUES: FormValues = {
  firstName: '',
  lastName: '',
  workEmail: '',
  personalEmail: '',
  phone: '',
  alternatePhone: '',
  employeeId: '',
  hireDate: '',
  employmentType: 'FULL_TIME',
  employmentStatus: 'ACTIVE',
  branchId: '',
  departmentId: '',
  designationId: '',
  managerId: '',
  dateOfBirth: '',
  gender: '',
  nationality: '',
  maritalStatus: '',
  bloodGroup: '',
  currentAddress: '',
  permanentAddress: '',
  city: '',
  state: '',
  country: '',
  postalCode: '',
  emergencyContactName: '',
  emergencyContactRelationship: '',
  emergencyContactPhone: '',
  emergencyContactEmail: '',
  probationEndDate: '',
  confirmationDate: '',
  workLocation: '',
  businessUnit: '',
  team: '',
  costCenter: '',
  employeeCategory: '',
  noticePeriodDays: '',
  contractStartDate: '',
  contractEndDate: '',
  exitDate: '',
  exitReason: '',
};

const TABS = [
  { id: 'personal', label: 'Personal Information' },
  { id: 'employment', label: 'Employment Details' },
  { id: 'organization', label: 'Organization Details' },
  { id: 'payroll', label: 'Payroll' },
] as const;

type TabId = (typeof TABS)[number]['id'];

const EMPLOYMENT_STATUS_OPTIONS = [
  { value: 'ACTIVE', label: 'Active' },
  { value: 'PROBATION', label: 'Probation' },
  { value: 'LEAVE_WITHOUT_PAY', label: 'On Leave' },
  { value: 'NOTICE_PERIOD', label: 'Notice Period' },
  { value: 'RESIGNED', label: 'Resigned' },
  { value: 'TERMINATED', label: 'Terminated' },
  { value: 'INACTIVE', label: 'Inactive' },
  { value: 'RETIRED', label: 'Retired (legacy)' },
];

const BLOOD_GROUP_OPTIONS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']
  .map((group) => ({ value: group, label: group }));

const EMPLOYMENT_TYPE_OPTIONS = [
  { value: 'FULL_TIME', label: 'Full-Time' },
  { value: 'PART_TIME', label: 'Part-Time' },
  { value: 'CONTRACT', label: 'Contract' },
  { value: 'INTERN', label: 'Intern' },
  { value: 'TEMPORARY', label: 'Temporary' },
  { value: 'FREELANCER', label: 'Freelancer' },
  { value: 'SEASONAL', label: 'Seasonal (legacy)' },
];

const toDateInput = (value?: string | Date | null) => value ? new Date(value).toISOString().slice(0, 10) : '';

function formValuesFromEmployee(employee: Employee): FormValues {
  const details = employee.profileDetails ?? {};
  return {
    ...EMPTY_VALUES,
    firstName: employee.user.firstName,
    lastName: employee.user.lastName,
    workEmail: employee.user.email,
    personalEmail: details.personalEmail ?? '',
    phone: employee.user.phone ?? '',
    alternatePhone: details.alternatePhone ?? '',
    employeeId: employee.employeeId,
    hireDate: toDateInput(employee.hireDate),
    employmentType: employee.employmentType,
    employmentStatus: employee.employmentStatus,
    branchId: employee.branchId ?? '',
    departmentId: employee.departmentId ?? '',
    designationId: employee.designationId ?? '',
    managerId: employee.managerId ?? '',
    dateOfBirth: toDateInput(employee.dateOfBirth),
    gender: employee.gender ?? '',
    nationality: employee.nationality ?? '',
    maritalStatus: details.maritalStatus ?? '',
    bloodGroup: details.bloodGroup ?? '',
    currentAddress: details.currentAddress ?? '',
    permanentAddress: details.permanentAddress ?? '',
    city: details.city ?? '',
    state: details.state ?? '',
    country: details.country ?? '',
    postalCode: details.postalCode ?? '',
    emergencyContactName: details.emergencyContactName ?? '',
    emergencyContactRelationship: details.emergencyContactRelationship ?? '',
    emergencyContactPhone: details.emergencyContactPhone ?? '',
    emergencyContactEmail: details.emergencyContactEmail ?? '',
    probationEndDate: toDateInput(details.probationEndDate),
    confirmationDate: toDateInput(details.confirmationDate),
    workLocation: details.workLocation ?? '',
    businessUnit: details.businessUnit ?? '',
    team: details.team ?? '',
    costCenter: details.costCenter ?? '',
    employeeCategory: details.employeeCategory ?? '',
    noticePeriodDays: details.noticePeriodDays == null ? '' : String(details.noticePeriodDays),
    contractStartDate: toDateInput(details.contractStartDate),
    contractEndDate: toDateInput(details.contractEndDate),
    exitDate: toDateInput(details.exitDate),
    exitReason: details.exitReason ?? '',
  };
}

function detailsPayload(form: FormValues): EmployeeProfileDetails {
  const nullableText = (value: string) => value.trim() || null;
  const nullableDate = (value: string) => value || null;
  return {
    alternatePhone: nullableText(form.alternatePhone),
    maritalStatus: nullableText(form.maritalStatus),
    bloodGroup: nullableText(form.bloodGroup),
    currentAddress: nullableText(form.currentAddress),
    permanentAddress: nullableText(form.permanentAddress),
    city: nullableText(form.city),
    state: nullableText(form.state),
    country: nullableText(form.country),
    postalCode: nullableText(form.postalCode),
    emergencyContactName: nullableText(form.emergencyContactName),
    emergencyContactRelationship: nullableText(form.emergencyContactRelationship),
    emergencyContactPhone: nullableText(form.emergencyContactPhone),
    emergencyContactEmail: nullableText(form.emergencyContactEmail),
    probationEndDate: nullableDate(form.probationEndDate),
    confirmationDate: nullableDate(form.confirmationDate),
    workLocation: nullableText(form.workLocation),
    businessUnit: nullableText(form.businessUnit),
    team: nullableText(form.team),
    costCenter: nullableText(form.costCenter),
    employeeCategory: nullableText(form.employeeCategory),
    noticePeriodDays: form.noticePeriodDays ? Number(form.noticePeriodDays) : null,
    contractStartDate: nullableDate(form.contractStartDate),
    contractEndDate: nullableDate(form.contractEndDate),
    exitDate: nullableDate(form.exitDate),
    exitReason: nullableText(form.exitReason),
  };
}

function todayInput() {
  return localDateInputValue();
}

function Field({
  label,
  value,
  onChange,
  type = 'text',
  disabled = false,
  required = false,
  error,
  placeholder,
}: {
  label: string;
  value: string;
  onChange?: (value: string) => void;
  type?: string;
  disabled?: boolean;
  required?: boolean;
  error?: string;
  placeholder?: string;
}) {
  return (
    <Input
      label={label}
      type={type}
      value={value}
      onChange={onChange ? (event) => onChange(event.target.value) : undefined}
      disabled={disabled || !onChange}
      required={required}
      error={error}
      placeholder={placeholder}
    />
  );
}

export function EmployeeForm({ mode, initial, onSave, onCancel }: EmployeeFormProps) {
  const router = useRouter();
  const submitLock = useRef(false);
  const [form, setForm] = useState<FormValues>(() => mode === 'edit' && initial ? formValuesFromEmployee(initial) : { ...EMPTY_VALUES, hireDate: todayInput() });
  const [initialPassword, setInitialPassword] = useState('');
  const [confirmInitialPassword, setConfirmInitialPassword] = useState('');
  const [showInitialPassword, setShowInitialPassword] = useState(false);
  const [photoReference, setPhotoReference] = useState<string | null>(initial?.user.avatarUrl ?? null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [invitationDelivery, setInvitationDelivery] = useState<string | null>(null);
  const [createdEmployee, setCreatedEmployee] = useState<Employee | null>(null);
  const [activeFormTab, setActiveFormTab] = useState<TabId>('personal');
  const [referenceError, setReferenceError] = useState<string | null>(null);
  const [departments, setDepartments] = useState<ReferenceOption[]>([]);
  const [designations, setDesignations] = useState<ReferenceOption[]>([]);
  const [branches, setBranches] = useState<ReferenceOption[]>([]);
  const [managers, setManagers] = useState<Employee[]>([]);
  const [profileOptions, setProfileOptions] = useState<EmployeeProfileOption[]>([]);
  const [organizationName, setOrganizationName] = useState(initial?.organization?.name ?? '');
  const [organizationId, setOrganizationId] = useState(initial?.organizationId ?? '');
  const [permissions, setPermissions] = useState<string[]>([]);
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [shiftId, setShiftId] = useState(initial?.workShift?.id ?? '');
  const [shiftEffectiveFrom, setShiftEffectiveFrom] = useState(todayInput);
  const [shiftSaving, setShiftSaving] = useState(false);
  const [shiftError, setShiftError] = useState('');
  const [shiftNotice, setShiftNotice] = useState('');
  const [salaryStructures, setSalaryStructures] = useState<SalaryStructure[]>([]);
  const [payrollProfile, setPayrollProfile] = useState<EmployeePayrollProfile | null>(null);
  const [payrollLoading, setPayrollLoading] = useState(false);
  const [payrollError, setPayrollError] = useState('');
  const [payrollNotice, setPayrollNotice] = useState('');
  const [salarySaving, setSalarySaving] = useState(false);
  const [privateDetailsSaving, setPrivateDetailsSaving] = useState(false);
  const [salaryType, setSalaryType] = useState<'MONTHLY' | 'ANNUAL' | 'HOURLY'>('MONTHLY');
  const [salaryStructureId, setSalaryStructureId] = useState('');
  const [salaryAmount, setSalaryAmount] = useState('');
  const [monthlyEquivalent, setMonthlyEquivalent] = useState('');
  const [annualCtc, setAnnualCtc] = useState('');
  const [effectiveFrom, setEffectiveFrom] = useState(todayInput);
  const [privateDetailsDraft, setPrivateDetailsDraft] = useState<PayrollPrivateDetails>({});

  const employeeRecord = initial ?? createdEmployee;
  const employeeProfileId = employeeRecord?.id;
  const canViewPayroll = permissions.includes('payroll.view');
  const canManagePayroll = permissions.includes('payroll.manage.salary');
  const canManageShift = permissions.includes('attendance.manage');
  const canCreateMasterData = permissions.includes('employees.create');

  useEffect(() => {
    if (mode === 'edit' && initial) {
      setForm(formValuesFromEmployee(initial));
      setPhotoReference(initial.user.avatarUrl ?? null);
      setOrganizationName(initial.organization?.name ?? '');
      setOrganizationId(initial.organizationId);
      setShiftId(initial.workShift?.id ?? '');
    } else {
      setForm({ ...EMPTY_VALUES, hireDate: todayInput() });
      setPhotoReference(null);
      setCreatedEmployee(null);
    }
    setErrors({});
    setSubmitError(null);
  }, [mode, initial]);

  useEffect(() => {
    let active = true;
    Promise.all([
      fetchDepartments(),
      fetchDesignations(),
      fetchBranches(),
      fetchEmployees({ page: 1, pageSize: 100, status: 'ACTIVE' }),
      fetchEmployeeProfileOptions(),
      fetchMe(),
    ])
      .then(async ([departmentOptions, designationOptions, branchOptions, employeeResult, options, user]) => {
        if (!active) return;
        setDepartments(departmentOptions);
        setDesignations(designationOptions);
        setBranches(branchOptions);
        setManagers(employeeResult.data);
        setProfileOptions(options);
        setPermissions(user.permissions);
        if (user.permissions.includes('attendance.manage')) {
          const shiftOptions = await fetchShifts();
          if (active) setShifts(shiftOptions);
        }
        setOrganizationName((current) => current || user.organization?.name || '');
        setOrganizationId((current) => current || user.organization?.id || '');
      })
      .catch((error: unknown) => {
        if (active) setReferenceError(error instanceof Error ? error.message : 'Failed to load employee reference data.');
      });

    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    if (!canViewPayroll) {
      setSalaryStructures([]);
      setPayrollProfile(null);
      return () => { active = false; };
    }
    setPayrollLoading(true);
    const employeeRequest = employeeProfileId
      ? fetchEmployeePayrollProfile(employeeProfileId)
      : Promise.resolve(null);
    Promise.all([fetchSalaryStructures(), employeeRequest])
      .then(([structures, payroll]) => {
        if (!active) return;
        setSalaryStructures(structures);
        setPayrollProfile(payroll);
        const current = payroll?.assignments.find((assignment) => assignment.effectiveTo === null);
        if (current) {
          setSalaryStructureId(current.salaryStructureId);
          setSalaryType(current.salaryType);
          setSalaryAmount(current.salaryAmount ?? '');
          setMonthlyEquivalent(current.salaryType === 'HOURLY' ? current.monthlyBaseSalaryOverride ?? '' : '');
          setAnnualCtc(current.annualCtc ?? '');
        }
        setPrivateDetailsDraft(payroll?.privateDetails ?? {});
      })
      .catch((cause: unknown) => {
        if (active) setPayrollError(cause instanceof Error ? cause.message : 'Unable to load payroll information.');
      })
      .finally(() => { if (active) setPayrollLoading(false); });
    return () => { active = false; };
  }, [canViewPayroll, employeeProfileId]);

  const updateField = <K extends keyof FormValues>(key: K, value: FormValues[K]) => {
    setForm((previous) => ({ ...previous, [key]: value }));
    setErrors((previous) => {
      if (!(key in previous)) return previous;
      const next = { ...previous };
      delete next[key];
      return next;
    });
  };

  const handleCancel = () => {
    if (onCancel) {
      onCancel();
      return;
    }
    router.push('/employees');
  };

  const saveEmployee = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving || submitLock.current) return;
    const nextErrors: Record<string, string> = {};
    if (!form.firstName.trim()) nextErrors.firstName = 'First name is required';
    if (!form.lastName.trim()) nextErrors.lastName = 'Last name is required';
    if (!form.workEmail.trim()) nextErrors.workEmail = 'Work email is required';
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.workEmail.trim())) nextErrors.workEmail = 'Enter a valid email address';
    if (!form.hireDate) nextErrors.hireDate = 'Hire date is required';
    if (form.phone.trim() && (!/^\+?[\d\s().-]+$/.test(form.phone) || form.phone.replace(/\D/g, '').length < 7 || form.phone.replace(/\D/g, '').length > 15)) nextErrors.phone = 'Enter a phone number with 7 to 15 digits';
    if (form.emergencyContactPhone.trim() && (!/^\+?[\d\s().-]+$/.test(form.emergencyContactPhone) || form.emergencyContactPhone.replace(/\D/g, '').length < 7 || form.emergencyContactPhone.replace(/\D/g, '').length > 15)) nextErrors.emergencyContactPhone = 'Enter a phone number with 7 to 15 digits';
    if (form.exitDate && form.hireDate && form.exitDate < form.hireDate) nextErrors.exitDate = 'Exit date cannot be before the hire date';
    if (form.dateOfBirth && form.hireDate && form.dateOfBirth >= form.hireDate) nextErrors.dateOfBirth = 'Date of birth must be before the hire date';
    if (!form.employmentType) nextErrors.employmentType = 'Employment type is required';
    if (form.personalEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.personalEmail)) nextErrors.personalEmail = 'Enter a valid personal email';
    if (form.emergencyContactEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.emergencyContactEmail)) nextErrors.emergencyContactEmail = 'Enter a valid emergency contact email';
    if (form.contractStartDate && form.contractEndDate && form.contractEndDate < form.contractStartDate) nextErrors.contractEndDate = 'Contract end date must be after its start date';

    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) {
      const keys = Object.keys(nextErrors);
      setActiveFormTab(keys.some((key) => ['hireDate', 'employmentType', 'employmentStatus'].includes(key)) ? 'employment' : 'personal');
      return;
    }

    setSubmitError(null);
    if (mode === 'create' && initialPassword && initialPassword.length < 12) { setSubmitError('Initial password must be at least 12 characters.'); return; }
    if (mode === 'create' && initialPassword !== confirmInitialPassword) { setSubmitError('Passwords do not match.'); return; }
    submitLock.current = true;
    setSaving(true);
    const payload = {
      firstName: form.firstName.trim(),
      lastName: form.lastName.trim(),
      workEmail: form.workEmail.trim().toLowerCase(),
      ...(mode === 'create' && initialPassword ? { initialPassword, confirmPassword: confirmInitialPassword } : {}),
      personalEmail: form.personalEmail.trim() || null,
      phone: form.phone.trim() || undefined,
      employeeId: mode === 'create' ? form.employeeId.trim() || undefined : undefined,
      hireDate: form.hireDate,
      employmentType: form.employmentType,
      employmentStatus: form.employmentStatus || undefined,
      branchId: form.branchId || undefined,
      departmentId: form.departmentId || undefined,
      designationId: form.designationId || undefined,
      managerId: form.managerId || undefined,
      dateOfBirth: form.dateOfBirth || null,
      gender: form.gender || null,
      nationality: form.nationality.trim() || null,
      profileDetails: detailsPayload(form),
    };

    try {
      if (mode === 'edit' && !initial) throw new Error('Employee data is not available for editing.');
      const saved = mode === 'create'
        ? await createEmployee(payload)
        : await updateEmployee(initial!.id, payload);
      if (mode === 'create') {
        setCreatedEmployee(saved);
        setPhotoReference(saved.user.avatarUrl ?? null);
        const invite = (saved as typeof saved & { invitation?: { delivery?: string } }).invitation;
        setInvitationDelivery(invite?.delivery ?? null);
      }
      onSave?.(saved);
      if (!onSave && mode === 'edit') router.push(`/employees/${saved.id}`);
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : 'Failed to save employee.');
    } finally {
      submitLock.current = false;
      setSaving(false);
    }
  };

  const refreshPayroll = async () => {
    if (!employeeProfileId || !canViewPayroll) return;
    const profile = await fetchEmployeePayrollProfile(employeeProfileId);
    setPayrollProfile(profile);
    setPrivateDetailsDraft(profile.privateDetails);
  };

  const saveSalary = async () => {
    if (!employeeProfileId || !canManagePayroll || salarySaving) return;
    if (!salaryStructureId) {
      setPayrollError('Select a salary structure.');
      return;
    }
    if (salaryType !== 'MONTHLY' && !salaryAmount.trim()) {
      setPayrollError('Enter the salary amount for the selected salary type.');
      return;
    }
    if (salaryType === 'HOURLY' && !monthlyEquivalent.trim()) {
      setPayrollError('Hourly pay requires an explicit monthly equivalent for payroll.');
      return;
    }
    setSalarySaving(true);
    setPayrollError('');
    setPayrollNotice('');
    try {
      const payload = {
        employeeProfileId,
        salaryStructureId,
        salaryType,
        salaryAmount: salaryAmount.trim() || undefined,
        monthlyEquivalent: salaryType === 'HOURLY' ? monthlyEquivalent.trim() || undefined : undefined,
        annualCtc: annualCtc.trim() || undefined,
        effectiveFrom: new Date(`${effectiveFrom}T00:00:00.000Z`).toISOString(),
      };
      const activeAssignment = payrollProfile?.assignments.find((assignment) => assignment.effectiveTo === null);
      if (activeAssignment) await replaceSalaryAssignment(payload);
      else await assignSalaryStructure(payload);
      await refreshPayroll();
      setPayrollNotice('Salary assignment saved and added to salary history.');
    } catch (cause) {
      setPayrollError(cause instanceof Error ? cause.message : 'Unable to save salary assignment.');
    } finally {
      setSalarySaving(false);
    }
  };

  const savePrivateDetails = async () => {
    if (!employeeProfileId || !canManagePayroll || privateDetailsSaving) return;
    setPrivateDetailsSaving(true);
    setPayrollError('');
    setPayrollNotice('');
    try {
      await updatePayrollPrivateDetails(employeeProfileId, privateDetailsDraft);
      setPayrollNotice('Private payroll details saved securely.');
      await refreshPayroll();
    } catch (cause) {
      setPayrollError(cause instanceof Error ? cause.message : 'Unable to save private payroll details.');
    } finally {
      setPrivateDetailsSaving(false);
    }
  };

  const saveShift = async () => {
    if (!employeeProfileId || !canManageShift || !shiftId || shiftSaving) return;
    setShiftSaving(true);
    setShiftError('');
    setShiftNotice('');
    try {
      await assignShift({
        employeeId: employeeProfileId,
        shiftId,
        effectiveFrom: new Date(`${shiftEffectiveFrom}T00:00:00.000Z`).toISOString(),
      });
      setShiftNotice('Work shift assignment saved.');
    } catch (cause) {
      setShiftError(cause instanceof Error ? cause.message : 'Unable to save work shift assignment.');
    } finally {
      setShiftSaving(false);
    }
  };

  const optionsFor = (category: EmployeeProfileOptionCategory, current: string): SearchableOption[] => {
    const options = profileOptions
      .filter((option) => option.category === category)
      .map((option) => ({ value: option.value, label: option.value }));
    if (current && !options.some((option) => option.value.toLowerCase() === current.toLowerCase())) {
      options.unshift({ value: current, label: current });
    }
    return options;
  };

  const createOption = (category: EmployeeProfileOptionCategory) => async (value: string): Promise<SearchableOption> => {
    const created = await createEmployeeProfileOption(category, value);
    setProfileOptions((current) => current.some((item) => item.id === created.id) ? current : [...current, created]);
    return { value: created.value, label: created.value };
  };

  const createNamedOption = async (
    create: (name: string) => Promise<ReferenceOption>,
    setOptions: (value: ReferenceOption[] | ((current: ReferenceOption[]) => ReferenceOption[])) => void,
    name: string,
  ): Promise<SearchableOption> => {
    const option = await create(name);
    setOptions((current) => current.some((item) => item.id === option.id) ? current : [...current, option]);
    return { value: option.id, label: option.name };
  };

  const departmentOptions = useMemo(() => departments.map((item) => ({ value: item.id, label: item.name })), [departments]);
  const designationOptions = useMemo(() => designations.map((item) => ({ value: item.id, label: item.name })), [designations]);
  const branchOptions = useMemo(() => branches.map((item) => ({ value: item.id, label: item.name })), [branches]);
  const managerOptions = useMemo(() => managers
    .filter((manager) => manager.id !== initial?.id)
    .map((manager) => ({ value: manager.id, label: `${manager.user.firstName} ${manager.user.lastName}` })), [initial?.id, managers]);
  const displayedAssignment = payrollProfile?.assignments[0];
  const salaryComponents = displayedAssignment?.salaryStructure.components ?? [];

  const sectionContent: Record<TabId, React.ReactNode> = {
    personal: (
      <div className="space-y-6">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            {employeeRecord ? (
              <ProfilePhotoUpload
                userId={employeeRecord.user.id}
                value={photoReference}
                uploadPath={`/employees/${employeeRecord.id}/photo`}
                removePath={`/employees/${employeeRecord.id}/photo`}
                onChange={(avatarUrl) => {
                  setPhotoReference(avatarUrl);
                  setCreatedEmployee((current) => current?.id === employeeRecord.id ? { ...current, user: { ...current.user, avatarUrl } } : current);
                }}
              />
            ) : (
              <p className="rounded-lg border border-dashed border-border p-3 text-sm text-muted-foreground">Create the employee record before uploading a profile photo.</p>
            )}
          </div>
          <Field label="First name" value={form.firstName} onChange={(value) => updateField('firstName', value)} required error={errors.firstName} />
          <Field label="Last name" value={form.lastName} onChange={(value) => updateField('lastName', value)} required error={errors.lastName} />
          <Field label="Work email" type="email" value={form.workEmail} onChange={(value) => updateField('workEmail', value)} required error={errors.workEmail} />
          <Field label="Personal email" type="email" value={form.personalEmail} onChange={(value) => updateField('personalEmail', value)} error={errors.personalEmail} />
          <Field label="Phone number" type="tel" value={form.phone} onChange={(value) => updateField('phone', value)} />
          <Field label="Alternate phone number" type="tel" value={form.alternatePhone} onChange={(value) => updateField('alternatePhone', value)} />
          <Field label="Date of birth" type="date" value={form.dateOfBirth} onChange={(value) => updateField('dateOfBirth', value)} />
          <SearchableCreatableSelect label="Gender" value={form.gender} options={GENDERS.map((item) => ({ value: item.id, label: item.label }))} onChange={(value) => updateField('gender', value)} placeholder="Search gender" />
          <SearchableCreatableSelect label="Nationality" value={form.nationality} options={optionsFor('NATIONALITY', form.nationality)} onChange={(value) => updateField('nationality', value)} onCreate={canCreateMasterData ? createOption('NATIONALITY') : undefined} />
          <SearchableCreatableSelect label="Marital status" value={form.maritalStatus} options={optionsFor('MARITAL_STATUS', form.maritalStatus)} onChange={(value) => updateField('maritalStatus', value)} onCreate={canCreateMasterData ? createOption('MARITAL_STATUS') : undefined} />
          <SearchableCreatableSelect label="Blood group" value={form.bloodGroup} options={BLOOD_GROUP_OPTIONS} onChange={(value) => updateField('bloodGroup', value)} placeholder="Search blood group" />
        </div>
        <Card title="Addresses">
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="text-sm font-medium text-foreground sm:col-span-2">Current address<textarea rows={3} value={form.currentAddress} onChange={(event) => updateField('currentAddress', event.target.value)} className="mt-1.5 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm" /></label>
            <label className="text-sm font-medium text-foreground sm:col-span-2">Permanent address<textarea rows={3} value={form.permanentAddress} onChange={(event) => updateField('permanentAddress', event.target.value)} className="mt-1.5 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm" /></label>
            <Field label="City" value={form.city} onChange={(value) => updateField('city', value)} />
            <Field label="State" value={form.state} onChange={(value) => updateField('state', value)} />
            <Field label="Country" value={form.country} onChange={(value) => updateField('country', value)} />
            <Field label="Postal code" value={form.postalCode} onChange={(value) => updateField('postalCode', value)} />
          </div>
        </Card>
        <Card title="Emergency contact">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Contact name" value={form.emergencyContactName} onChange={(value) => updateField('emergencyContactName', value)} />
            <Field label="Relationship" value={form.emergencyContactRelationship} onChange={(value) => updateField('emergencyContactRelationship', value)} />
            <Field label="Contact phone" type="tel" value={form.emergencyContactPhone} onChange={(value) => updateField('emergencyContactPhone', value)} />
            <Field label="Contact email" type="email" value={form.emergencyContactEmail} onChange={(value) => updateField('emergencyContactEmail', value)} error={errors.emergencyContactEmail} />
          </div>
        </Card>
      </div>
    ),
    employment: (
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Employee ID" value={form.employeeId} onChange={mode === 'create' ? (value) => updateField('employeeId', value) : undefined} disabled={mode !== 'create'} placeholder={mode === 'edit' ? 'Read only' : 'Generated automatically when empty'} />
        <Field label="Hire date / joining date" type="date" value={form.hireDate} onChange={(value) => updateField('hireDate', value)} required error={errors.hireDate} />
        <SearchableCreatableSelect label="Employment type" value={form.employmentType} options={EMPLOYMENT_TYPE_OPTIONS} onChange={(value) => updateField('employmentType', value)} />
        <SearchableCreatableSelect label="Employment status" value={form.employmentStatus} options={EMPLOYMENT_STATUS_OPTIONS} onChange={(value) => updateField('employmentStatus', value)} />
        <Field label="Probation end date" type="date" value={form.probationEndDate} onChange={(value) => updateField('probationEndDate', value)} />
        <Field label="Confirmation date" type="date" value={form.confirmationDate} onChange={(value) => updateField('confirmationDate', value)} />
        {canManageShift && employeeProfileId ? (
          <div className="sm:col-span-2 rounded-xl border border-border p-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <SearchableCreatableSelect label="Work shift" value={shiftId} onChange={setShiftId} placeholder="Search shifts" options={shifts.filter((shift) => shift.isActive).map((shift) => ({ value: shift.id, label: `${shift.name} · ${shift.startTime}–${shift.endTime}` }))} />
              <Field label="Shift effective from" type="date" value={shiftEffectiveFrom} onChange={setShiftEffectiveFrom} />
            </div>
            {shiftError && <p role="alert" className="mt-2 text-sm text-danger">{shiftError}</p>}
            {shiftNotice && <p role="status" className="mt-2 text-sm text-success">{shiftNotice}</p>}
            <Button type="button" className="mt-3" variant="outline" disabled={!shiftId || shiftSaving} onClick={() => void saveShift()}>{shiftSaving ? 'Saving shift…' : 'Save shift assignment'}</Button>
          </div>
        ) : <Field label="Work shift" value={employeeRecord?.workShift?.name ?? 'Not assigned'} disabled />}
        <SearchableCreatableSelect label="Work location" value={form.workLocation} options={optionsFor('WORK_LOCATION', form.workLocation)} onChange={(value) => updateField('workLocation', value)} onCreate={canCreateMasterData ? createOption('WORK_LOCATION') : undefined} />
        <Field label="Notice period (days)" type="number" value={form.noticePeriodDays} onChange={(value) => updateField('noticePeriodDays', value)} />
        <Field label="Contract start date" type="date" value={form.contractStartDate} onChange={(value) => updateField('contractStartDate', value)} />
        <Field label="Contract end date" type="date" value={form.contractEndDate} onChange={(value) => updateField('contractEndDate', value)} error={errors.contractEndDate} />
        <Field label="Exit date" type="date" value={form.exitDate} onChange={(value) => updateField('exitDate', value)} />
        <label className="text-sm font-medium text-foreground sm:col-span-2">Exit reason<textarea rows={3} value={form.exitReason} onChange={(event) => updateField('exitReason', event.target.value)} className="mt-1.5 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm" /></label>
      </div>
    ),
    organization: (
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Organization name" value={organizationName} disabled />
        <Field label="Organization ID" value={organizationId} disabled />
        <SearchableCreatableSelect
          label={departmentOptions.length > 0 ? "Department (required)" : "Department"}
          value={form.departmentId}
          options={departmentOptions}
          onChange={(value) => updateField('departmentId', value)}
        />
        {departmentOptions.length > 0 && <p className="-mt-3 text-xs text-muted-foreground sm:col-span-2">Choose a department to save this employee. Department assignment changes are retained in employment history.</p>}
        <SearchableCreatableSelect
          label="Designation"
          value={form.designationId}
          options={designationOptions}
          onChange={(value) => updateField('designationId', value)}
          onCreate={canCreateMasterData ? (name) => createNamedOption((value) => createDesignation({ name: value, departmentId: form.departmentId || undefined }), setDesignations, name) : undefined}
        />
        <SearchableCreatableSelect
          label="Branch"
          value={form.branchId}
          options={branchOptions}
          onChange={(value) => updateField('branchId', value)}
          onCreate={canCreateMasterData ? (name) => createNamedOption((value) => createBranch({ name: value }), setBranches, name) : undefined}
        />
        <SearchableCreatableSelect label="Reporting manager" value={form.managerId} options={managerOptions} onChange={(value) => updateField('managerId', value)} placeholder="Search employees" />
        <SearchableCreatableSelect label="Business unit" value={form.businessUnit} options={optionsFor('BUSINESS_UNIT', form.businessUnit)} onChange={(value) => updateField('businessUnit', value)} onCreate={canCreateMasterData ? createOption('BUSINESS_UNIT') : undefined} />
        <SearchableCreatableSelect label="Team" value={form.team} options={optionsFor('TEAM', form.team)} onChange={(value) => updateField('team', value)} onCreate={canCreateMasterData ? createOption('TEAM') : undefined} />
        <SearchableCreatableSelect label="Cost center" value={form.costCenter} options={optionsFor('COST_CENTER', form.costCenter)} onChange={(value) => updateField('costCenter', value)} onCreate={canCreateMasterData ? createOption('COST_CENTER') : undefined} />
        <SearchableCreatableSelect label="Employee category" value={form.employeeCategory} options={optionsFor('EMPLOYEE_CATEGORY', form.employeeCategory)} onChange={(value) => updateField('employeeCategory', value)} onCreate={canCreateMasterData ? createOption('EMPLOYEE_CATEGORY') : undefined} />
        <Field label="Work location" value={form.workLocation || 'Not assigned'} disabled />
        <Field label="Employee role" value={employeeRecord?.employeeRole ?? 'Employee'} disabled />
      </div>
    ),
    payroll: (
      <div className="space-y-5">
        {!canViewPayroll ? (
          <Card className="border-dashed">
            <p className="text-sm text-muted-foreground">Payroll information is restricted to users with payroll viewing permission.</p>
          </Card>
        ) : !employeeProfileId ? (
          <Card className="border-dashed">
            <p className="text-sm text-muted-foreground">Save the employee profile before configuring salary and payroll details.</p>
          </Card>
        ) : (
          <>
            {payrollError && <p role="alert" className="rounded-lg border border-danger/30 bg-danger/5 p-3 text-sm text-danger">{payrollError}</p>}
            {payrollNotice && <p role="status" className="rounded-lg border border-success/30 bg-success/5 p-3 text-sm text-success">{payrollNotice}</p>}
            {payrollLoading ? <p className="text-sm text-muted-foreground">Loading payroll details…</p> : (
              <>
                <Card title="Salary information">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Salary structure" value={salaryStructures.find((item) => item.id === salaryStructureId)?.name ?? (payrollProfile?.assignments[0]?.salaryStructure.name ?? 'No structure assigned')} disabled />
                    <Field label="Salary type" value={payrollProfile?.assignments[0]?.salaryType ?? salaryType} disabled />
                    <Field label="Basic monthly salary" value={payrollProfile?.assignments[0]?.monthlyBaseSalaryOverride ?? payrollProfile?.assignments[0]?.salaryStructure.monthlyBaseSalary ?? '—'} disabled />
                    <Field label="Currency" value={payrollProfile?.assignments[0]?.salaryStructure.currency ? currencyLabel(payrollProfile.assignments[0].salaryStructure.currency) : '—'} disabled />
                    <Field label="Payment frequency" value="Monthly (payroll engine)" disabled />
                    <Field label="CTC (informational)" value={payrollProfile?.assignments[0]?.annualCtc ?? (annualCtc || '—')} disabled />
                    <Field label="Latest finalized gross salary" value={payrollProfile?.latestFinalizedPayroll ? formatCurrency(payrollProfile.latestFinalizedPayroll.grossEarnings, payrollProfile.latestFinalizedPayroll.currency) : 'No finalized payroll'} disabled />
                    <Field label="Latest finalized net salary" value={payrollProfile?.latestFinalizedPayroll ? formatCurrency(payrollProfile.latestFinalizedPayroll.netPay, payrollProfile.latestFinalizedPayroll.currency) : 'No finalized payroll'} disabled />
                    <Field label="Effective from" value={payrollProfile?.assignments[0]?.effectiveFrom ? toDateInput(payrollProfile.assignments[0].effectiveFrom) : 'Not assigned'} disabled />
                  </div>
                  {salaryComponents.length > 0 ? (
                    <div className="mt-5 overflow-x-auto">
                      <h3 className="mb-2 text-sm font-semibold">Salary components</h3>
                      <table className="w-full min-w-[32rem] text-left text-sm">
                        <thead><tr className="border-b border-border text-xs text-muted-foreground"><th className="py-2">Component</th><th className="py-2">Type</th><th className="py-2">Calculation</th><th className="py-2 text-right">Configured value</th></tr></thead>
                        <tbody>{salaryComponents.map((component) => <tr key={component.salaryComponent.code} className="border-b border-border/70"><td className="py-2">{component.salaryComponent.name}</td><td className="py-2">{component.salaryComponent.type === 'EARNING' ? 'Earning' : 'Deduction'}</td><td className="py-2">{component.salaryComponent.calculation === 'PERCENT_OF_BASE' ? 'Percent of base' : 'Fixed'}</td><td className="py-2 text-right">{component.salaryComponent.calculation === 'PERCENT_OF_BASE' ? `${component.amount}%` : formatCurrency(component.amount, displayedAssignment?.salaryStructure.currency ?? 'USD')}</td></tr>)}</tbody>
                      </table>
                    </div>
                  ) : null}
                </Card>
                {canManagePayroll && (
                  <>
                    <Card title="Assign or update salary">
                      <div className="grid gap-4 sm:grid-cols-2">
                        <SearchableCreatableSelect label="Salary structure" value={salaryStructureId} onChange={setSalaryStructureId} placeholder="Search salary structures" options={salaryStructures.map((item) => ({ value: item.id, label: `${item.name} · ${currencyLabel(item.currency)}` }))} />
                        <SearchableCreatableSelect label="Salary type" value={salaryType} onChange={(value) => setSalaryType(value as typeof salaryType)} options={[{ value: 'MONTHLY', label: 'Monthly' }, { value: 'ANNUAL', label: 'Annual' }, { value: 'HOURLY', label: 'Hourly' }]} />
                        <Field label={salaryType === 'MONTHLY' ? 'Monthly salary amount' : salaryType === 'ANNUAL' ? 'Annual salary amount' : 'Hourly rate'} value={salaryAmount} onChange={setSalaryAmount} type="number" required={salaryType !== 'MONTHLY'} />
                        {salaryType === 'HOURLY' && <Field label="Monthly equivalent for payroll" value={monthlyEquivalent} onChange={setMonthlyEquivalent} type="number" required />}
                        {salaryType === 'ANNUAL' && <Field label="Monthly engine value (annual ÷ 12)" value={salaryAmount ? (Number(salaryAmount) / 12).toFixed(2) : ''} disabled />}
                        <Field label="CTC (manual, informational)" value={annualCtc} onChange={setAnnualCtc} type="number" />
                        <Field label="Effective from" type="date" value={effectiveFrom} onChange={setEffectiveFrom} required />
                        <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-3">
                          <Link href="/payroll" className="text-sm font-medium text-primary hover:underline">Manage salary structures and components</Link>
                          <Button type="button" variant="solid" disabled={salarySaving || salaryStructures.length === 0} onClick={() => void saveSalary()}>{salarySaving ? 'Saving salary…' : 'Save salary assignment'}</Button>
                        </div>
                        {salaryStructures.length === 0 && <p className="text-sm text-muted-foreground sm:col-span-2">Create a salary structure in Payroll before assigning it here.</p>}
        </div>
                    </Card>
                    <Card title="Bank and tax details">
                      <div className="grid gap-4 sm:grid-cols-2">
                        <Field label="Bank account holder" value={privateDetailsDraft.accountHolderName ?? ''} onChange={(value) => setPrivateDetailsDraft((draft) => ({ ...draft, accountHolderName: value || null }))} />
                        <Field label="Bank name" value={privateDetailsDraft.bankName ?? ''} onChange={(value) => setPrivateDetailsDraft((draft) => ({ ...draft, bankName: value || null }))} />
                        <Field label="Account number" value={privateDetailsDraft.accountNumber ?? ''} onChange={(value) => setPrivateDetailsDraft((draft) => ({ ...draft, accountNumber: value || null }))} />
                        <Field label="IFSC code" value={privateDetailsDraft.ifscCode ?? ''} onChange={(value) => setPrivateDetailsDraft((draft) => ({ ...draft, ifscCode: value.toUpperCase() || null }))} />
                        <Field label="UAN" value={privateDetailsDraft.uan ?? ''} onChange={(value) => setPrivateDetailsDraft((draft) => ({ ...draft, uan: value || null }))} />
                        <label className="grid gap-1 text-sm">PF membership / eligibility<select className="h-10 rounded-lg border border-border bg-background px-3" value={privateDetailsDraft.pfMembershipStatus ?? 'UNVERIFIED'} onChange={(event) => setPrivateDetailsDraft((draft) => ({ ...draft, pfMembershipStatus: event.target.value as NonNullable<PayrollPrivateDetails['pfMembershipStatus']> }))}><option value="UNVERIFIED">Needs verification</option><option value="VERIFIED_MEMBER">Verified member</option><option value="VERIFIED_NOT_COVERED">Verified not covered</option></select></label>
                        {privateDetailsDraft.pfMembershipStatus === 'VERIFIED_NOT_COVERED' && <Field label="PF non-coverage evidence / reason" value={privateDetailsDraft.pfMembershipReason ?? ''} onChange={(value) => setPrivateDetailsDraft((draft) => ({ ...draft, pfMembershipReason: value || null }))} />}
                        <Field label="ESIC insurance number" value={privateDetailsDraft.esiInsuranceNumber ?? ''} onChange={(value) => setPrivateDetailsDraft((draft) => ({ ...draft, esiInsuranceNumber: value || null }))} />
                        <label className="grid gap-1 text-sm">ESI coverage<select className="h-10 rounded-lg border border-border bg-background px-3" value={privateDetailsDraft.esiCoverageStatus ?? 'UNVERIFIED'} onChange={(event) => setPrivateDetailsDraft((draft) => ({ ...draft, esiCoverageStatus: event.target.value as NonNullable<PayrollPrivateDetails['esiCoverageStatus']> }))}><option value="UNVERIFIED">Needs verification</option><option value="VERIFIED_MEMBER">Verified covered member</option><option value="VERIFIED_NOT_COVERED">Verified not covered</option></select></label>
                        {privateDetailsDraft.esiCoverageStatus === 'VERIFIED_NOT_COVERED' && <Field label="ESI non-coverage evidence / reason" value={privateDetailsDraft.esiCoverageReason ?? ''} onChange={(value) => setPrivateDetailsDraft((draft) => ({ ...draft, esiCoverageReason: value || null }))} />}
                        <Field label="PAN" value={privateDetailsDraft.pan ?? ''} onChange={(value) => setPrivateDetailsDraft((draft) => ({ ...draft, pan: value.toUpperCase() || null }))} />
                        <SearchableCreatableSelect label="Tax regime" value={privateDetailsDraft.taxRegime ?? ''} onChange={(value) => setPrivateDetailsDraft((draft) => ({ ...draft, taxRegime: value ? value as 'OLD' | 'NEW' : null }))} placeholder="Search tax regimes" options={[{ value: 'OLD', label: 'Old' }, { value: 'NEW', label: 'New' }]} />
                        <div className="flex items-end justify-end"><Button type="button" variant="solid" disabled={privateDetailsSaving} onClick={() => void savePrivateDetails()}>{privateDetailsSaving ? 'Saving details…' : 'Save bank and tax details'}</Button></div>
                      </div>
                    </Card>
                  </>
                )}
              </>
            )}
            {payrollProfile?.assignments.length ? (
              <Card title="Salary history">
                <ul className="space-y-2 text-sm">
                  {payrollProfile.assignments.map((assignment) => (
                    <li key={assignment.id} className="flex flex-wrap justify-between gap-2 border-b border-border/70 py-2 last:border-b-0">
                      <span>{assignment.salaryStructure.name} · {assignment.salaryType.toLowerCase()} · {formatCurrency(assignment.salaryAmount ?? assignment.monthlyBaseSalaryOverride ?? assignment.salaryStructure.monthlyBaseSalary, assignment.salaryStructure.currency)}</span>
                      <span className="text-muted-foreground">{toDateInput(assignment.effectiveFrom)} – {assignment.effectiveTo ? toDateInput(assignment.effectiveTo) : 'Current'}</span>
                    </li>
                  ))}
                </ul>
              </Card>
            ) : null}
          </>
        )}
      </div>
    ),
  };

  return (
    <form onSubmit={(event) => void saveEmployee(event)} className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">{mode === 'create' ? 'Add employee' : 'Edit employee'}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{mode === 'create' ? 'Create a new employee record.' : `Edit details for ${initial?.user.firstName ?? ''} ${initial?.user.lastName ?? ''}.`}</p>
        </div>
        <div className="flex items-center gap-2">
          <Button type="button" variant="ghost" onClick={handleCancel} disabled={saving}>Cancel</Button>
          {mode === 'edit' && <Button type="submit" variant="solid" disabled={saving}>{saving ? 'Saving…' : 'Save changes'}</Button>}
        </div>
      </div>

      {mode === 'create' && <section className="rounded-xl border border-border bg-card p-4"><h2 className="font-semibold">Login account (optional)</h2><p className="mt-1 text-sm text-muted-foreground">Set an initial password to activate the login account immediately. Leave blank to use the invitation activation flow.</p><div className="mt-3 grid gap-3 sm:grid-cols-2"><label className="text-sm">Initial password<input autoComplete="new-password" type={showInitialPassword ? 'text' : 'password'} minLength={12} value={initialPassword} onChange={(event) => setInitialPassword(event.target.value)} className="mt-1 block w-full rounded-lg border border-input bg-background px-3 py-2"/><span className="mt-1 block text-xs text-muted-foreground">At least 12 characters.</span></label><label className="text-sm">Confirm password<input autoComplete="new-password" type={showInitialPassword ? 'text' : 'password'} minLength={12} value={confirmInitialPassword} onChange={(event) => setConfirmInitialPassword(event.target.value)} className="mt-1 block w-full rounded-lg border border-input bg-background px-3 py-2"/></label></div><button type="button" onClick={() => setShowInitialPassword((visible) => !visible)} className="mt-2 text-xs font-medium text-primary">{showInitialPassword ? 'Hide passwords' : 'Show passwords'}</button></section>}
      {referenceError && <div className="rounded-xl border border-danger/20 bg-danger/5 px-4 py-3 text-sm text-danger" role="alert">Failed to load employee reference data: {referenceError}</div>}
      {createdEmployee && <div role="status" className="space-y-3 rounded-lg border border-emerald-300 bg-emerald-50 p-4 text-sm text-emerald-900"><div><p className="font-semibold">Employee created successfully.</p><p className="mt-1">{createdEmployee.employeeId} · {createdEmployee.user.firstName} {createdEmployee.user.lastName} has been added to this organization.</p></div>{invitationDelivery && <p>{invitationDelivery === 'QUEUED' ? 'The account activation invitation was queued for delivery.' : invitationDelivery === 'SENT' ? 'The account activation invitation was sent.' : invitationDelivery === 'EXISTING_ACCOUNT_LINKED' ? 'The employee was linked to an existing People Pilot account.' : 'Invitation delivery failed. An administrator can retry it from Manage Account Access.'}</p>}<Button type="button" variant="outline" onClick={() => router.push('/employees')}>View employee directory</Button></div>}
      {submitError && <div className="rounded-xl border border-danger/20 bg-danger/5 px-4 py-3 text-sm text-danger" role="alert">{submitError}</div>}
      {Object.keys(errors).length > 0 && <div role="alert" className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950"><p className="font-semibold">The employee was not submitted. Fix the following fields:</p><ul className="list-inside list-disc">{Object.entries(errors).map(([field, message]) => <li key={field}>{message}</li>)}</ul></div>}

      <Tabs
        key={activeFormTab}
        items={TABS.map((tab) => ({ ...tab, content: sectionContent[tab.id] }))}
        defaultTab={activeFormTab}
        onChange={(tab) => setActiveFormTab(tab as TabId)}
      />

      {mode === 'create' && !createdEmployee && (
        <div className="flex justify-end">
          <Button type="submit" variant="solid" disabled={saving}>{saving ? 'Creating employee…' : 'Create employee'}</Button>
        </div>
      )}
    </form>
  );
}
