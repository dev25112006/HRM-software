'use client';

import { FormEvent, useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { apiFetch } from '@/lib/http';
import { ApiResponseError, readJsonResponse } from '@/lib/http-response';
import { fetchMe } from '@/lib/auth';
import { COMMON_CURRENCIES, currencyLabel, formatCurrency } from '@/lib/currency';
import { localDateInputValue, localMonthInputValue } from '@/lib/date-input';
import { PrivateImage } from '@/components/PrivateImage';
import { Skeleton } from '@/components/ui/Skeleton';
import { resolveAvatarUrl } from '@/lib/http';
import { fetchEmployeePayrollProfile, type EmployeePayrollProfile } from '@/lib/payroll';
import { standardDepartmentOptions } from '@/lib/employees';
import { initialPayrollPreviewState, payrollPreviewReducer, type PayrollPreviewState } from '@/lib/payroll-preview-state';
import { buildPayrollStatutoryConfigurationPayload } from '@/lib/payroll-statutory-configuration';
import { canCalculatePayroll, loadPayrollResource, shouldShowPayrollInitialLoading } from '@/lib/payroll-resource-load';
import { VariablePayPanel } from './VariablePayPanel';
import { BankExportPanel } from './BankExportPanel';

interface Employee { id: string; employeeId: string; hireDate: string; employmentStatus?: string; department: { id: string; name: string } | null; designation: { id: string; name: string } | null; user: { id: string; firstName: string; lastName: string; email: string; phone: string | null; avatarUrl: string | null }; }
interface Component { id: string; code: string; name: string; type: string; calculation: string; }
interface Structure { id: string; name: string; currency: string; monthlyBaseSalary: string; components: Array<{ salaryComponent: Component; amount: string }>; }
interface Assignment {
  id: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  employeeProfile: { id: string; employeeId: string; user: { firstName: string; lastName: string }; };
  salaryStructure: { name: string; currency: string; monthlyBaseSalary: string; };
}
interface Period { id: string; startDate: string; endDate: string; status: string; paymentStatus?: string; _count: { records: number }; }
interface PayrollRecord {
  id: string;
  currency: string;
  grossEarnings: string;
  totalDeductions: string;
  netPay: string;
  basePay?: string;
  monthlyBaseSalary?: string;
  payslipDetailLevel?: 'STANDARD' | 'DETAILED';
  calculationDetails?: { components?: Array<{ code: string; type: string; amount: string }>; attendanceDeduction?: { days: number; basePayReduction: string; dates: string[]; includedInBasePayProration: boolean }; attendanceEvents?: Array<{ date: string; status: string; lateMinutes: number; shiftId: string | null; checkInAt: string | null; checkOutAt: string | null; deductionDays: number; deductionApplied: boolean; payrollReview: boolean }>; attendanceReconciliation?: { payrollCutoffDate?: string; days?: Array<{ date: string; classification: string; attendanceRecord: { id: string; status: string; source: string; shiftId: string | null; correctionReason: string | null } | null; leaveApplication: { id: string; paid: boolean; countedDays: number } | null; holidayRecords: Array<{ id: string; paid: boolean }>; shiftAssignmentId: string | null; shiftId: string | null; scheduleSource: string; workdays: number[]; deductionDays: number; attendanceDeductionDays: number; unpaidLeaveDeductionDays: number }> } };
  unpaidDays: string;
  employeeProfile?: { id: string; employeeId: string; user: { firstName: string; lastName: string; email?: string } };
  payrollPeriod: { startDate: string; endDate: string; status: string };
}
interface Dashboard {
  activeSalaryAssignments: number;
  totalActiveEmployees: number;
  periods: Record<string, number>;
  latestPeriod: { id: string; startDate: string; endDate: string; status: string } | null;
}
interface PeriodSummary {
  period: { id: string; status: string; startDate: string; endDate: string };
  employeeCount: number;
  totals: Array<{ currency: string; grossEarnings: string; deductions: string; netPay: string; unpaidDays: string }>;
}
interface PayrollPaymentEvent { id: string; amount: string; currency: string; paymentDate: string; method: string; referenceNumber: string | null; status: string; executionStatus?: string; failureReason?: string | null; providerReference?: string | null; reconciliationStatus?: string | null; reversalReason?: string | null; }
interface PayrollAdjustmentEvent { id: string; amount: string; currency: string; reason: string; supportingDetails: string; status: string; reviewReason?: string | null; }
interface PeriodPaymentReport { period?: { paymentStatus?: string }; records: Array<{ payrollRecordId: string; status: string }>; totalsByCurrency: Array<{ currency: string; adjustedAmount: string; paidAmount: string; outstandingAmount: string }>; }
interface PayrollPeriodHistoryEvent { action: string; createdAt: string; user: { firstName: string; lastName: string } | null; oldValues: unknown; newValues: unknown; }
interface OwnVariablePay { id: string; earningType: string; amount: string; currency: string; status: string; effectiveDate: string; description: string; }
type ApplicabilityStatus = 'UNVERIFIED' | 'APPLICABLE' | 'NOT_APPLICABLE';
interface StatutoryConfiguration {
  state: string; taxYear: string;
  pfApplicabilityStatus: ApplicabilityStatus; pfApplicabilityReason: string;
  esiApplicabilityStatus: ApplicabilityStatus; esiApplicabilityReason: string;
  professionTaxApplicabilityStatus: ApplicabilityStatus; professionTaxApplicabilityReason: string;
  tdsApplicabilityStatus: ApplicabilityStatus; tdsApplicabilityReason: string;
  pfEstablishmentCode?: string; esiEstablishmentCode?: string; professionTaxJurisdiction?: string;
}
interface PayrollPreviewIssue { code: string; message: string; }
interface PayrollEmployeePreview {
  employeeProfileId: string;
  employeeId: string;
  employeeName: string;
  salaryStructure: string | null;
  salaryStructureId: string | null;
  currency: string | null;
  grossEarnings: string | null;
  deductions: string | null;
  netPay: string | null;
  unpaidDays: string | null;
  calculationDetails: Record<string, unknown> | null;
  status: 'READY' | 'BLOCKED';
  blockingIssues: PayrollPreviewIssue[];
  warnings: PayrollPreviewIssue[];
}
interface PayrollPreview {
  period: { id: string; startDate: string; endDate: string; status: string };
  classification?: 'BLOCKED' | 'PROJECTED' | 'FINALIZABLE';
  calculationTimestamp?: string;
  calculationTimeZone?: string;
  actualAttendanceThroughDate?: string | null;
  projectedRemainingStartDate?: string | null;
  employees: PayrollEmployeePreview[];
  summary: { selectedEmployees: number; readyEmployees: number; employeesRequiringCorrection: number; blockedEmployees: number; estimatedGross: string | null; estimatedDeductions: string | null; estimatedNet: string | null; totalsByCurrency: Array<{ currency: string; estimatedGross: string; estimatedDeductions: string; estimatedNet: string }>; totalsIncludeReadyEmployeesOnly: true };
  mutating: false;
}
interface PayrollLoadIssue { resource: string; message: string; }
interface SalaryAssignmentConflict {
  id?: string;
  effectiveFrom?: string;
  effectiveTo?: string | null;
  salaryStructureName?: string;
}

function formatPayrollDate(value: string) {
  const dateOnly = value.slice(0, 10);
  return new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${dateOnly}T00:00:00.000Z`));
}

async function jsonRequest(path: string, method = 'GET', data?: unknown) {
  const response = await apiFetch(path, {
    method,
    ...(data === undefined ? {} : {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    }),
  });
  return readJsonResponse(response, 'Payroll data could not be loaded.');
}

export default function PayrollPage() {
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [periods, setPeriods] = useState<Period[]>([]);
  const [structures, setStructures] = useState<Structure[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [components, setComponents] = useState<Component[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [ownRecords, setOwnRecords] = useState<PayrollRecord[]>([]);
  const [ownVariablePay, setOwnVariablePay] = useState<OwnVariablePay[]>([]);
  const [selectedPeriodId, setSelectedPeriodId] = useState('');
  const [periodRecords, setPeriodRecords] = useState<PayrollRecord[]>([]);
  const [recordsLoading, setRecordsLoading] = useState(false);
  const [periodStatusFilter, setPeriodStatusFilter] = useState('ALL');
  const [periodSearch, setPeriodSearch] = useState('');
  const [recordSearch, setRecordSearch] = useState('');
  const [periodSummary, setPeriodSummary] = useState<PeriodSummary | null>(null);
  const [salaryModalOpen, setSalaryModalOpen] = useState(false);
  const [accessMode, setAccessMode] = useState<'loading' | 'manager' | 'employee' | 'denied'>('loading');
  const [permissions, setPermissions] = useState<string[]>([]);
  const [role, setRole] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadIssues, setLoadIssues] = useState<PayrollLoadIssue[]>([]);
  const [organizationSettingsLoaded, setOrganizationSettingsLoaded] = useState(false);
  const [statutoryConfigurationLoaded, setStatutoryConfigurationLoaded] = useState(false);
  const [periodsLoaded, setPeriodsLoaded] = useState(false);
  const [salaryStructuresLoaded, setSalaryStructuresLoaded] = useState(false);
  const [salaryComponentsLoaded, setSalaryComponentsLoaded] = useState(false);
  const [salaryAssignmentsLoaded, setSalaryAssignmentsLoaded] = useState(false);
  const [employeesLoaded, setEmployeesLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [bulkReport, setBulkReport] = useState('');
  const [activePanel, setActivePanel] = useState<'dashboard' | 'salaries' | 'operations'>('dashboard');
  const [salarySearch, setSalarySearch] = useState('');
  const [salaryDepartment, setSalaryDepartment] = useState('ALL');
  const [salaryPageSize, setSalaryPageSize] = useState(10);
  const [salaryPage, setSalaryPage] = useState(1);
  const [salaryDetailEmployeeId, setSalaryDetailEmployeeId] = useState('');
  const [salaryDetail, setSalaryDetail] = useState<EmployeePayrollProfile | null>(null);
  const [salaryDetailLoading, setSalaryDetailLoading] = useState(false);
  const [previewRecord, setPreviewRecord] = useState<PayrollRecord | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [payrollPreviewState, dispatchPayrollPreview] = useReducer(payrollPreviewReducer<PayrollPreview>, initialPayrollPreviewState as PayrollPreviewState<PayrollPreview>);
  const [organizationProfile, setOrganizationProfile] = useState<{ companyName?: string; companyAddress?: string; companyEmail?: string; companyPhone?: string; companyState?: string; companyCountry?: string; currency?: string; companyLogoRef?: string | null }>({});
  const [historicalSummaries, setHistoricalSummaries] = useState<PeriodSummary[]>([]);
  const [statutoryConfiguration, setStatutoryConfiguration] = useState<StatutoryConfiguration>({ state: '', taxYear: '', pfApplicabilityStatus: 'UNVERIFIED', pfApplicabilityReason: '', esiApplicabilityStatus: 'UNVERIFIED', esiApplicabilityReason: '', professionTaxApplicabilityStatus: 'UNVERIFIED', professionTaxApplicabilityReason: '', tdsApplicabilityStatus: 'UNVERIFIED', tdsApplicabilityReason: '' });
  const [pfEstablishmentCode, setPfEstablishmentCode] = useState('');
  const [esiEstablishmentCode, setEsiEstablishmentCode] = useState('');
  const [professionTaxJurisdiction, setProfessionTaxJurisdiction] = useState('');
  const [ledgerRecordId, setLedgerRecordId] = useState('');
  const [paymentHistory, setPaymentHistory] = useState<PayrollPaymentEvent[]>([]);
  const [paymentBalance, setPaymentBalance] = useState<{ adjustedAmount: string; paidAmount: string; outstandingAmount: string; status: string; currency: string } | null>(null);
  const [adjustmentHistory, setAdjustmentHistory] = useState<PayrollAdjustmentEvent[]>([]);
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentDate, setPaymentDate] = useState(localDateInputValue());
  const [paymentMethod, setPaymentMethod] = useState<'BANK_TRANSFER' | 'CASH' | 'CHEQUE' | 'OTHER'>('BANK_TRANSFER');
  const [paymentReference, setPaymentReference] = useState('');
  const [adjustmentAmount, setAdjustmentAmount] = useState('');
  const [adjustmentReason, setAdjustmentReason] = useState('');
  const [adjustmentDetails, setAdjustmentDetails] = useState('');
  const [adjustmentReviewReason, setAdjustmentReviewReason] = useState('');
  const [ledgerLoading, setLedgerLoading] = useState(false);
  const [periodPaymentReport, setPeriodPaymentReport] = useState<PeriodPaymentReport | null>(null);
  const [periodHistory, setPeriodHistory] = useState<PayrollPeriodHistoryEvent[]>([]);
  const [paymentStatusFilter, setPaymentStatusFilter] = useState('ALL');
  const [endingAssignment, setEndingAssignment] = useState<Assignment | null>(null);
  const [salaryConflict, setSalaryConflict] = useState<SalaryAssignmentConflict | null>(null);
  const salaryConflictCloseRef = useRef<HTMLButtonElement>(null);
  const salaryConflictDialogRef = useRef<HTMLElement>(null);
  const salaryConflictReturnFocusRef = useRef<HTMLElement | null>(null);
  const [assignmentEndDate, setAssignmentEndDate] = useState('');
  const [reversingPaymentId, setReversingPaymentId] = useState('');
  const [paymentReversalReason, setPaymentReversalReason] = useState('');

  const [structureName, setStructureName] = useState('');
  const [currency, setCurrency] = useState('INR');
  const [organizationTimeZone, setOrganizationTimeZone] = useState('Asia/Kolkata');
  const [monthlyBaseSalary, setMonthlyBaseSalary] = useState('');
  const [componentName, setComponentName] = useState('');
  const [componentCode, setComponentCode] = useState('');
  const [componentType, setComponentType] = useState<'EARNING' | 'DEDUCTION'>('EARNING');
  const [componentCalculation, setComponentCalculation] = useState<'FIXED' | 'PERCENT_OF_BASE'>('FIXED');
  const [componentAmount, setComponentAmount] = useState('');
  const [assignmentEmployeeId, setAssignmentEmployeeId] = useState('');
  const [assignmentStructureId, setAssignmentStructureId] = useState('');
  const [assignmentStart, setAssignmentStart] = useState(localDateInputValue());
  const [periodMonth, setPeriodMonth] = useState(localMonthInputValue());
  const [payrollSelection, setPayrollSelection] = useState<string[] | null>(null);
  const [payrollEmployeeSearch, setPayrollEmployeeSearch] = useState('');
  const [attachStructureId, setAttachStructureId] = useState('');
  const [attachComponentId, setAttachComponentId] = useState('');
  const [attachAmount, setAttachAmount] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    setLoadIssues([]);
    setOrganizationSettingsLoaded(false);
    setStatutoryConfigurationLoaded(false);
    setPeriodsLoaded(false);
    setSalaryStructuresLoaded(false);
    setSalaryComponentsLoaded(false);
    setSalaryAssignmentsLoaded(false);
    setEmployeesLoaded(false);
    try {
      const currentUser = await fetchMe();
      setPermissions(currentUser.permissions);
      setRole(currentUser.role);
      if (!currentUser.permissions.includes('payroll.view')) {
        const selfResponse = await apiFetch('/payroll/my/records');
        let selfBody: unknown;
        try { selfBody = await readJsonResponse(selfResponse, 'Employee payslips could not be loaded.'); }
        catch (reason) {
          if (selfResponse.status === 403) setAccessMode('denied');
          throw reason;
        }
        setOwnRecords(selfBody as PayrollRecord[]);
        const variablePayBody = await jsonRequest('/payroll/my/variable-pay');
        setOwnVariablePay(variablePayBody as OwnVariablePay[]);
        setAccessMode('employee');
        return;
      }
      const [settingsResult, dashboardResult, periodsResult, structuresResult, componentsResult, assignmentsResult, employeesResult, statutoryResult] = await Promise.all([
        loadPayrollResource(jsonRequest('/settings/organization') as Promise<{ currency?: string; timezone?: string; companyState?: string; companyCountry?: string; companyName?: string; companyAddress?: string; companyEmail?: string; companyPhone?: string; companyLogoRef?: string | null }>, 'Organization settings could not be loaded.'),
        loadPayrollResource(jsonRequest('/payroll/dashboard') as Promise<Dashboard>, 'Payroll dashboard could not be loaded.'),
        loadPayrollResource(jsonRequest('/payroll/periods') as Promise<Period[]>, 'Payroll periods could not be loaded.'),
        loadPayrollResource(jsonRequest('/payroll/salary-structures') as Promise<Structure[]>, 'Salary structures could not be loaded.'),
        loadPayrollResource(jsonRequest('/payroll/salary-components') as Promise<Component[]>, 'Salary components could not be loaded.'),
        loadPayrollResource(jsonRequest('/payroll/salary-assignments') as Promise<Assignment[]>, 'Salary assignments could not be loaded.'),
        currentUser.permissions.includes('employees.view')
          ? loadPayrollResource(jsonRequest('/employees?page=1&pageSize=100') as Promise<{ data: Employee[]; meta?: { totalPages?: number } }>, 'Employee list could not be loaded.')
          : Promise.resolve({ ok: true as const, value: { data: [] as Employee[], meta: { totalPages: 1 } } }),
        loadPayrollResource(jsonRequest('/payroll/statutory-configuration') as Promise<{ configured?: boolean; configuration?: Partial<StatutoryConfiguration> | null }>, 'Statutory configuration could not be loaded.'),
      ]);
      const issues: PayrollLoadIssue[] = [];
      const addIssue = (resource: string, result: { ok: boolean; error?: string }) => {
        if (!result.ok) issues.push({ resource, message: result.error ?? `${resource} could not be loaded.` });
      };

      if (settingsResult.ok) {
        const settings = settingsResult.value;
        setCurrency(settings.currency ?? (settings.companyCountry?.trim().toLowerCase() === 'india' ? 'INR' : 'USD'));
        setOrganizationTimeZone(settings.timezone ?? (settings.companyCountry?.trim().toLowerCase() === 'india' ? 'Asia/Kolkata' : 'UTC'));
        setOrganizationProfile(settings);
        setOrganizationSettingsLoaded(true);
      } else {
        setOrganizationSettingsLoaded(false);
        setOrganizationProfile({});
        addIssue('Organization settings', settingsResult);
      }

      if (dashboardResult.ok) setDashboard(dashboardResult.value);
      else { setDashboard(null); addIssue('Payroll dashboard', dashboardResult); }
      if (periodsResult.ok) { setPeriods(periodsResult.value); setPeriodsLoaded(true); }
      else { setPeriods([]); setPeriodsLoaded(false); addIssue('Payroll periods', periodsResult); }
      if (structuresResult.ok) { setStructures(structuresResult.value); setSalaryStructuresLoaded(true); }
      else { setStructures([]); setSalaryStructuresLoaded(false); addIssue('Salary structures', structuresResult); }
      if (componentsResult.ok) { setComponents(componentsResult.value); setSalaryComponentsLoaded(true); }
      else { setComponents([]); setSalaryComponentsLoaded(false); addIssue('Salary components', componentsResult); }
      if (assignmentsResult.ok) { setAssignments(assignmentsResult.value); setSalaryAssignmentsLoaded(true); }
      else { setAssignments([]); setSalaryAssignmentsLoaded(false); addIssue('Salary assignments', assignmentsResult); }

      if (employeesResult.ok) {
        const employeePage = employeesResult.value;
        const remainingPages = await Promise.all(Array.from({ length: Math.max(0, (employeePage.meta?.totalPages ?? 1) - 1) }, async (_, index) => {
          const pageResult = await loadPayrollResource(jsonRequest(`/employees?page=${index + 2}&pageSize=100`) as Promise<{ data: Employee[] }>, `Employee page ${index + 2} could not be loaded.`);
          if (!pageResult.ok) {
            addIssue(`Employee page ${index + 2}`, pageResult);
            return { ok: false as const, data: [] as Employee[] };
          }
          return { ok: true as const, data: pageResult.value.data };
        }));
        setEmployees([...employeePage.data, ...remainingPages.flatMap((page) => page.data)]);
        setEmployeesLoaded(remainingPages.every((page) => page.ok));
      } else {
        setEmployees([]);
        setEmployeesLoaded(false);
        addIssue('Employee list', employeesResult);
      }
      if (!currentUser.permissions.includes('employees.view')) setEmployeesLoaded(true);

      if (statutoryResult.ok) {
        setStatutoryConfigurationLoaded(true);
        if (statutoryResult.value.configuration) setStatutoryConfiguration((current) => ({ ...current, ...statutoryResult.value.configuration, pfApplicabilityReason: statutoryResult.value.configuration?.pfApplicabilityReason ?? '', esiApplicabilityReason: statutoryResult.value.configuration?.esiApplicabilityReason ?? '', professionTaxApplicabilityReason: statutoryResult.value.configuration?.professionTaxApplicabilityReason ?? '', tdsApplicabilityReason: statutoryResult.value.configuration?.tdsApplicabilityReason ?? '' }));
      } else {
        setStatutoryConfigurationLoaded(false);
        addIssue('Statutory configuration', statutoryResult);
      }

      const periodList = periodsResult.ok ? periodsResult.value : [];
      if (periodsResult.ok) {
        const historyResults = await Promise.all(periodList.slice(0, 6).map((period) => loadPayrollResource(jsonRequest(`/payroll/periods/${period.id}/summary`) as Promise<PeriodSummary>, `Summary for ${formatPayrollDate(period.startDate)} could not be loaded.`)));
        setHistoricalSummaries(historyResults.flatMap((result, index) => {
          if (result.ok) return [result.value];
          addIssue(`Payroll history ${index + 1}`, result);
          return [];
        }));
      } else setHistoricalSummaries([]);

      const latestPeriod = periodList.find((period) => period.status === 'FINALIZED')
        ?? periodList.find((period) => period.status === 'APPROVED')
        ?? periodList.find((period) => period.status === 'REVIEWED')
        ?? periodList[0];
      if (latestPeriod) {
        setSelectedPeriodId(latestPeriod.id);
        const [summaryResult, recordsResult] = await Promise.all([
          loadPayrollResource(jsonRequest(`/payroll/periods/${latestPeriod.id}/summary`) as Promise<PeriodSummary>, 'Selected period summary could not be loaded.'),
          latestPeriod.status === 'DRAFT'
            ? Promise.resolve({ ok: true as const, value: [] as PayrollRecord[] })
            : loadPayrollResource(jsonRequest(`/payroll/periods/${latestPeriod.id}/records`) as Promise<PayrollRecord[]>, 'Selected period records could not be loaded.'),
        ]);
        if (summaryResult.ok) setPeriodSummary(summaryResult.value);
        else { setPeriodSummary(null); addIssue('Selected period summary', summaryResult); }
        if (recordsResult.ok) setPeriodRecords(recordsResult.value);
        else { setPeriodRecords([]); addIssue('Selected period records', recordsResult); }
      } else { setSelectedPeriodId(''); setPeriodSummary(null); setPeriodRecords([]); }
      setLoadIssues(issues);
      setAccessMode('manager');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to load payroll data.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const visiblePeriods = useMemo(() => periods.filter((period) => {
    const matchesStatus = periodStatusFilter === 'ALL' || period.status === periodStatusFilter;
    const search = periodSearch.trim().toLowerCase();
    const matchesSearch = !search || `${period.startDate} ${period.endDate} ${period.status}`.toLowerCase().includes(search);
    return matchesStatus && matchesSearch;
  }), [periods, periodSearch, periodStatusFilter]);
  const payrollMonthStart = useMemo(() => /^\d{4}-\d{2}$/.test(periodMonth) ? new Date(`${periodMonth}-01T00:00:00.000Z`) : new Date(Number.NaN), [periodMonth]);
  const payrollMonthEnd = useMemo(() => Number.isNaN(payrollMonthStart.getTime()) ? new Date(Number.NaN) : new Date(Date.UTC(payrollMonthStart.getUTCFullYear(), payrollMonthStart.getUTCMonth() + 1, 0)), [payrollMonthStart]);
  const eligiblePayrollEmployees = useMemo(() => {
    if (!/^\d{4}-\d{2}$/.test(periodMonth)) return [];
    return employees.filter((employee) => {
      if (employee.employmentStatus !== 'ACTIVE') return false;
      return assignments.some((assignment) => assignment.employeeProfile.id === employee.id
        && new Date(assignment.effectiveFrom) <= payrollMonthEnd
        && (!assignment.effectiveTo || new Date(assignment.effectiveTo) >= payrollMonthStart));
    });
  }, [assignments, employees, periodMonth, payrollMonthEnd, payrollMonthStart]);
  const selectedPayrollEmployeeIds = payrollSelection === null
    ? eligiblePayrollEmployees.map((employee) => employee.id)
    : payrollSelection.filter((id) => eligiblePayrollEmployees.some((employee) => employee.id === id));
  const payrollPreviewKey = `${periodMonth}:${[...selectedPayrollEmployeeIds].sort().join(',')}`;
  const currentPayrollPreview = payrollPreviewState.status === 'success' && payrollPreviewState.key === payrollPreviewKey ? payrollPreviewState.data ?? null : null;
  const payrollPreviewBusy = payrollPreviewState.status === 'loading' && payrollPreviewState.key === payrollPreviewKey;
  const payrollPreviewError = payrollPreviewState.status === 'error' && payrollPreviewState.key === payrollPreviewKey ? payrollPreviewState.error ?? '' : '';
  const currentPreviewHasBlockers = !!currentPayrollPreview && currentPayrollPreview.summary.blockedEmployees > 0;
  const payrollCalculationInputsLoaded = organizationSettingsLoaded && statutoryConfigurationLoaded && periodsLoaded && salaryStructuresLoaded && salaryComponentsLoaded && salaryAssignmentsLoaded && employeesLoaded;
  const isOrganizationAdmin = role === 'org_admin' || role === 'admin';
  const canCalculateCurrentPreview = canCalculatePayroll({ requiredDataLoaded: payrollCalculationInputsLoaded, preview: currentPayrollPreview });
  const canSelectPayrollEmployees = permissions.includes('employees.view');
  const filteredPayrollEmployees = useMemo(() => {
    const query = payrollEmployeeSearch.trim().toLowerCase();
    return employees.filter((employee) => !query || `${employee.employeeId} ${employee.user.firstName} ${employee.user.lastName} ${employee.department?.name ?? ''} ${employee.designation?.name ?? ''}`.toLowerCase().includes(query));
  }, [employees, payrollEmployeeSearch]);
  const visiblePayrollRecords = useMemo(() => periodRecords.filter((record) => {
    const search = recordSearch.trim().toLowerCase();
    const statusMatches = paymentStatusFilter === 'ALL' || periodPaymentReport?.records.find((item) => item.payrollRecordId === record.id)?.status === paymentStatusFilter;
    return statusMatches && (!search || [
      record.employeeProfile?.employeeId,
      record.employeeProfile?.user.firstName,
      record.employeeProfile?.user.lastName,
      record.employeeProfile?.user.email,
    ].some((value) => value?.toLowerCase().includes(search)));
  }), [periodPaymentReport, paymentStatusFilter, periodRecords, recordSearch]);
  const activeAssignments = useMemo(() => {
    const current = new Map<string, Assignment>();
    assignments.filter((item) => !item.effectiveTo).forEach((item) => current.set(item.employeeProfile.id, item));
    return current;
  }, [assignments]);
  const visibleSalaryRows = useMemo(() => {
    const search = salarySearch.trim().toLowerCase();
    return employees.filter((employee) => {
      const text = `${employee.employeeId} ${employee.user.firstName} ${employee.user.lastName} ${employee.user.email} ${employee.department?.name ?? ''} ${employee.designation?.name ?? ''}`.toLowerCase();
      return (!search || text.includes(search)) && (salaryDepartment === 'ALL' || employee.department?.id === salaryDepartment);
    });
  }, [employees, salarySearch, salaryDepartment]);
  const salaryPages = Math.max(1, Math.ceil(visibleSalaryRows.length / salaryPageSize));
  const pagedSalaryRows = visibleSalaryRows.slice((salaryPage - 1) * salaryPageSize, salaryPage * salaryPageSize);
  const salaryStats = useMemo(() => {
    const byCurrency = new Map<string, number[]>();
    activeAssignments.forEach((assignment) => {
      const salaries = byCurrency.get(assignment.salaryStructure.currency) ?? [];
      salaries.push(Number(assignment.salaryStructure.monthlyBaseSalary || 0));
      byCurrency.set(assignment.salaryStructure.currency, salaries);
    });
    return [...byCurrency.entries()].map(([code, salaries]) => ({ code, salaries, count: salaries.length, average: salaries.length ? salaries.reduce((sum, value) => sum + value, 0) / salaries.length : 0, highest: Math.max(0, ...salaries) }));
  }, [activeAssignments]);
  const departmentPayrollStats = useMemo(() => {
    const totals = new Map<string, number>();
    if (!organizationSettingsLoaded) return [];
    activeAssignments.forEach((assignment, employeeId) => {
      if (assignment.salaryStructure.currency !== currency) return;
      const department = employees.find((employee) => employee.id === employeeId)?.department?.name ?? 'Unassigned';
      totals.set(department, (totals.get(department) ?? 0) + Number(assignment.salaryStructure.monthlyBaseSalary || 0));
    });
    return [...totals.entries()].map(([name, amount]) => ({ name, amount })).sort((a, b) => b.amount - a.amount).slice(0, 6);
  }, [activeAssignments, currency, employees, organizationSettingsLoaded]);
  const selectedCurrencyTotals = organizationSettingsLoaded ? periodSummary?.totals.find((item) => item.currency === currency) : undefined;
  const payrollHistorySeries = (organizationSettingsLoaded ? [...historicalSummaries] : []).reverse().map((summary) => ({
    id: summary.period.id,
    month: new Intl.DateTimeFormat('en-IN', { month: 'short', timeZone: 'UTC' }).format(new Date(summary.period.startDate)),
    totals: summary.totals.find((item) => item.currency === currency),
  })).filter((item) => item.totals);
  const recordSummary = useMemo(() => ({
    employeeCount: new Set(visiblePayrollRecords.map((record) => record.employeeProfile?.employeeId ?? record.id)).size,
    unpaidDays: visiblePayrollRecords.reduce((sum, record) => sum + Number(record.unpaidDays || 0), 0),
  }), [visiblePayrollRecords]);
  const approvalCount = dashboard ? (dashboard.periods.PENDING_APPROVAL ?? 0) : null;
  const pipelineSteps = ['Data Validation', 'Attendance Calculation', 'Salary Computation', 'Deductions Processing', 'Final Verification', 'Payment Generation'];
  const selectedLifecycleStatus = periodSummary?.period.status ?? 'DRAFT';
  const pipelineCompleted = selectedLifecycleStatus === 'CALCULATED' ? 4 : ['REVIEWED', 'APPROVED', 'FINALIZED'].includes(selectedLifecycleStatus) ? 5 : 0;
  const pipelinePercent = Math.round((pipelineCompleted / 5) * 100);

  async function showSalaryDetails(employeeProfileId: string) {
    setSalaryDetailEmployeeId(employeeProfileId);
    setSalaryDetail(null);
    setSalaryDetailLoading(true);
    try { setSalaryDetail(await fetchEmployeePayrollProfile(employeeProfileId)); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Salary details could not be loaded.'); }
    finally { setSalaryDetailLoading(false); }
  }

  async function showPayslip(recordId: string) {
    setPreviewBusy(true);
    try { setPreviewRecord(await jsonRequest(`/payroll/records/${recordId}`) as PayrollRecord); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Payslip could not be loaded.'); }
    finally { setPreviewBusy(false); }
  }

  async function submitRequest(path: string, method: string, data: unknown, success: () => void) {
    setBusy(true);
    setError('');
    try {
      await jsonRequest(path, method, data);
      success();
      await load();
    } catch (reason) {
      if (reason instanceof ApiResponseError && reason.code === 'SALARY_ASSIGNMENT_DATE_OVERLAP') {
        salaryConflictReturnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        const details = reason.details && typeof reason.details === 'object' ? reason.details as Record<string, unknown> : {};
        const assignment = details.conflictingAssignment && typeof details.conflictingAssignment === 'object' ? details.conflictingAssignment as Record<string, unknown> : {};
        setSalaryConflict({
          id: typeof assignment.id === 'string' ? assignment.id : undefined,
          effectiveFrom: typeof assignment.effectiveFrom === 'string' ? assignment.effectiveFrom : undefined,
          effectiveTo: typeof assignment.effectiveTo === 'string' ? assignment.effectiveTo : null,
          salaryStructureName: typeof assignment.salaryStructureName === 'string' ? assignment.salaryStructureName : undefined,
        });
      } else setError(reason instanceof Error ? reason.message : 'Payroll request failed.');
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!salaryConflict) return;
    salaryConflictCloseRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { closeSalaryConflict(); return; }
      if (event.key !== 'Tab' || !salaryConflictDialogRef.current) return;
      const focusable = [...salaryConflictDialogRef.current.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')];
      if (focusable.length === 0) { event.preventDefault(); return; }
      const first = focusable[0]!; const last = focusable[focusable.length - 1]!;
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [salaryConflict]);

  function closeSalaryConflict() {
    setSalaryConflict(null);
    requestAnimationFrame(() => salaryConflictReturnFocusRef.current?.focus());
  }

  async function createStructure(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await submitRequest('/payroll/salary-structures', 'POST', { name: structureName, currency, monthlyBaseSalary }, () => {
      setStructureName('');
      setMonthlyBaseSalary('');
    });
  }

  async function createComponent(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await submitRequest('/payroll/salary-components', 'POST', {
      code: componentCode,
      name: componentName,
      type: componentType,
      calculation: componentCalculation,
      defaultAmount: componentAmount,
    }, () => {
      setComponentCode('');
      setComponentName('');
      setComponentAmount('');
    });
  }

  async function attachComponent(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await submitRequest(`/payroll/salary-structures/${attachStructureId}/components`, 'POST', {
      salaryComponentId: attachComponentId,
      amount: attachAmount,
    }, () => setAttachAmount(''));
  }

  async function assignStructure(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await submitRequest('/payroll/salary-assignments', 'POST', {
      employeeProfileId: assignmentEmployeeId,
      salaryStructureId: assignmentStructureId,
      effectiveFrom: assignmentStart,
    }, () => {
      setAssignmentEmployeeId('');
      setAssignmentStructureId('');
      setAssignmentStart(localDateInputValue());
    });
  }

  async function createPeriod(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const [yearText, monthText] = periodMonth.split('-');
    const year = Number(yearText);
    const month = Number(monthText);
    const startDate = new Date(Date.UTC(year, month - 1, 1));
    const endDate = new Date(Date.UTC(year, month, 0));
    await submitRequest('/payroll/periods', 'POST', {
      startDate: startDate.toISOString(),
      endDate: endDate.toISOString(),
    }, () => setPeriodMonth(''));
  }

  async function saveStatutoryConfiguration(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!statutoryConfigurationLoaded) {
      setError('Statutory configuration could not be loaded. Reload it successfully before saving changes.');
      return;
    }
    const payload = buildPayrollStatutoryConfigurationPayload(statutoryConfiguration, { pfEstablishmentCode, esiEstablishmentCode, professionTaxJurisdiction });
    await submitRequest('/payroll/statutory-configuration', 'PATCH', payload, () => {
      dispatchPayrollPreview({ type: 'reset' });
    });
  }

  async function previewPayrollForMonth(): Promise<PayrollPreview | null> {
    if (!permissions.includes('payroll.view') || !/^\d{4}-\d{2}$/.test(periodMonth)) return null;
    setError('');
    dispatchPayrollPreview({ type: 'start', key: payrollPreviewKey });
    try {
      if (!periodsLoaded || !salaryAssignmentsLoaded || !employeesLoaded) {
        throw new Error('Payroll preview is unavailable until periods, salary assignments, and the complete employee list have loaded.');
      }
      const [yearText, monthText] = periodMonth.split('-');
      const startDate = new Date(Date.UTC(Number(yearText), Number(monthText) - 1, 1));
      const start = startDate.toISOString().slice(0, 10);
      const period = periods.find((item) => item.startDate.slice(0, 10) === start);
      if (!period) throw new Error('Create a draft payroll period for this month before running a preview.');
      const result = await jsonRequest(`/payroll/periods/${period.id}/preview`, 'POST', canSelectPayrollEmployees ? { employeeProfileIds: selectedPayrollEmployeeIds } : {}) as PayrollPreview;
      dispatchPayrollPreview({ type: 'success', key: payrollPreviewKey, data: result });
      return result;
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : 'Payroll preview could not be loaded.';
      dispatchPayrollPreview({ type: 'failure', key: payrollPreviewKey, message });
      return null;
    }
  }

  async function startPayrollForMonth() {
    if (!permissions.includes('payroll.calculate') || !permissions.includes('payroll.manage.periods')) return;
    if (busy || payrollPreviewBusy) return;
    if (!/^\d{4}-\d{2}$/.test(periodMonth)) {
      setError('Choose a valid payroll month before calculating payroll.');
      return;
    }
    if (canSelectPayrollEmployees && selectedPayrollEmployeeIds.length === 0) {
      setError('Select at least one eligible employee before calculating payroll.');
      return;
    }
    if (!payrollCalculationInputsLoaded) {
      const unavailable = loadIssues.map((issue) => `${issue.resource}: ${issue.message}`).join(' ');
      setError(`Calculation is blocked until all required payroll inputs load successfully.${unavailable ? ` ${unavailable}` : ''}`);
      return;
    }
    const preview = currentPayrollPreview ?? await previewPayrollForMonth();
    if (!preview) {
      setError('Calculation did not run because payroll preview failed. Resolve the preview error and retry.');
      return;
    }
    if (!canCalculatePayroll({ requiredDataLoaded: payrollCalculationInputsLoaded, preview })) {
      setError('Calculation did not run because the preview contains blocked employees. Review the blocking issues, correct the source data, and preview again.');
      return;
    }
    const [yearText, monthText] = periodMonth.split('-');
    const year = Number(yearText);
    const month = Number(monthText);
    const startDate = new Date(Date.UTC(year, month - 1, 1));
    const endDate = new Date(Date.UTC(year, month, 0));
    setBusy(true);
    setError('');
    try {
      let period = periods.find((item) => item.startDate.slice(0, 10) === startDate.toISOString().slice(0, 10));
      if (!period) {
        try {
          period = await jsonRequest('/payroll/periods', 'POST', {
            startDate: startDate.toISOString(),
            endDate: endDate.toISOString(),
          }) as Period;
        } catch (createError) {
          if (!(createError instanceof Error) || !createError.message.toLowerCase().includes('already exists')) throw createError;
          const refreshedPeriods = await jsonRequest('/payroll/periods') as Period[];
          setPeriods(refreshedPeriods);
          period = refreshedPeriods.find((item) => item.startDate.slice(0, 10) === startDate.toISOString().slice(0, 10));
          if (!period) throw createError;
        }
      }
      if (period.status !== 'DRAFT' && period.status !== 'CALCULATED') {
        throw new Error(`This period is already ${period.status.toLowerCase().replaceAll('_', ' ')}. Open Payroll Operations to continue its approval workflow.`);
      }
      if (canSelectPayrollEmployees && !selectedPayrollEmployeeIds.length) throw new Error('Select at least one eligible employee before calculating payroll.');
      await jsonRequest(`/payroll/periods/${period.id}/calculate`, 'POST', canSelectPayrollEmployees ? { employeeProfileIds: selectedPayrollEmployeeIds } : {});
      setSelectedPeriodId(period.id);
      setActivePanel('operations');
      await load();
      await showRecords(period.id);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Payroll could not be started.');
    } finally {
      setBusy(false);
    }
  }

  async function periodAction(id: string, action: 'calculate' | 'review' | 'submit-approval' | 'approve' | 'finalize') {
    if (action === 'calculate') {
      const period = periods.find((item) => item.id === id);
      const periodMonthStart = period?.startDate.slice(0, 7);
      const fullPeriodSelected = payrollSelection === null && periodMonthStart === periodMonth && selectedPayrollEmployeeIds.length === eligiblePayrollEmployees.length;
      if (!period || !fullPeriodSelected || !canCalculateCurrentPreview) {
        setError('Preview all eligible employees for this period with no blockers before calculating it.');
        return;
      }
    }
    await submitRequest(`/payroll/periods/${id}/${action}`, 'POST', {}, () => undefined);
  }

  async function showRecords(id: string) {
    setSelectedPeriodId(id);
    setRecordsLoading(true);
    setRecordSearch('');
    setError('');
    try {
      const [summaryResult, result, paymentReport, historyResult] = await Promise.all([
        jsonRequest(`/payroll/periods/${id}/summary`),
        jsonRequest(`/payroll/periods/${id}/records`),
        jsonRequest(`/payroll/periods/${id}/payment-summary`),
        jsonRequest(`/payroll/periods/${id}/history`),
      ]);
      setPeriodSummary(summaryResult as PeriodSummary);
      setPeriodRecords(result as PayrollRecord[]);
      setPeriodPaymentReport(paymentReport as PeriodPaymentReport);
      setPeriodHistory(historyResult as PayrollPeriodHistoryEvent[]);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to load payroll records.');
    } finally {
      setRecordsLoading(false);
    }
  }

  async function loadRecordLedger(recordId: string) {
    setLedgerRecordId(recordId);
    setLedgerLoading(true);
    setError('');
    try {
      const [paymentResult, adjustmentResult, periodPaymentResult] = await Promise.all([
        jsonRequest(`/payroll/records/${recordId}/payments`),
        jsonRequest(`/payroll/records/${recordId}/adjustments`),
        selectedPeriodId ? jsonRequest(`/payroll/periods/${selectedPeriodId}/payment-summary`) : Promise.resolve(null),
      ]);
      const paymentBody = paymentResult as { payments: PayrollPaymentEvent[]; balance: NonNullable<typeof paymentBalance> };
      setPaymentHistory(paymentBody.payments);
      setPaymentBalance(paymentBody.balance);
      setAdjustmentHistory(adjustmentResult as PayrollAdjustmentEvent[]);
      if (periodPaymentResult) setPeriodPaymentReport(periodPaymentResult as PeriodPaymentReport);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Payment and adjustment history could not be loaded.');
    } finally {
      setLedgerLoading(false);
    }
  }

  async function recordPayment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ledgerRecordId) return;
    setBusy(true); setError('');
    try {
      await jsonRequest(`/payroll/records/${ledgerRecordId}/payments`, 'POST', { amount: paymentAmount, paymentDate, method: paymentMethod, referenceNumber: paymentReference || undefined, idempotencyKey: crypto.randomUUID() });
      setPaymentAmount(''); setPaymentReference(''); await loadRecordLedger(ledgerRecordId);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Payment record could not be saved.'); }
    finally { setBusy(false); }
  }

  async function requestAdjustment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ledgerRecordId) return;
    setBusy(true); setError('');
    try {
      await jsonRequest('/payroll/adjustments', 'POST', { payrollRecordId: ledgerRecordId, amount: adjustmentAmount, reason: adjustmentReason, supportingDetails: adjustmentDetails });
      setAdjustmentAmount(''); setAdjustmentReason(''); setAdjustmentDetails(''); await loadRecordLedger(ledgerRecordId);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Adjustment request could not be saved.'); }
    finally { setBusy(false); }
  }

  async function reviewAdjustment(adjustmentId: string, approve: boolean) {
    if (!adjustmentReviewReason.trim()) { setError('Enter a review reason before approving or rejecting an adjustment.'); return; }
    setBusy(true); setError('');
    try { await jsonRequest(`/payroll/adjustments/${adjustmentId}/${approve ? 'approve' : 'reject'}`, 'POST', { reason: adjustmentReviewReason }); setAdjustmentReviewReason(''); if (ledgerRecordId) await loadRecordLedger(ledgerRecordId); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Adjustment review could not be saved.'); }
    finally { setBusy(false); }
  }

  async function reversePayment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!reversingPaymentId || busy || paymentReversalReason.trim().length < 3) return;
    setBusy(true); setError('');
    try {
      await jsonRequest(`/payroll/payments/${reversingPaymentId}/reverse`, 'POST', { reason: paymentReversalReason.trim() });
      if (ledgerRecordId) await loadRecordLedger(ledgerRecordId);
      setReversingPaymentId(''); setPaymentReversalReason('');
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Payment reversal could not be saved.'); }
    finally { setBusy(false); }
  }

  async function downloadPayslip(recordId: string) {
    const response = await apiFetch(`/payroll/records/${recordId}/pdf`);
    if (!response.ok) {
      let message = 'Payslip PDF could not be generated.';
      try { const body = await response.json() as { message?: string | string[] }; if (body.message) message = Array.isArray(body.message) ? body.message.join(', ') : body.message; } catch { /* response was not JSON */ }
      throw new Error(message);
    }
    const objectUrl = URL.createObjectURL(await response.blob()); const anchor = document.createElement('a'); anchor.href = objectUrl; anchor.download = `payslip-${recordId}.pdf`; anchor.click(); URL.revokeObjectURL(objectUrl);
  }

  async function downloadBulkPayslips(periodId: string) {
    setBulkReport('Preparing payslip archive…'); const response = await apiFetch(`/payroll/periods/${periodId}/payslips.zip`);
    if (!response.ok) {
      let message = 'Bulk payslip archive could not be generated.';
      try { const body = await response.json() as { message?: string | string[] }; if (body.message) message = Array.isArray(body.message) ? body.message.join(', ') : body.message; } catch { /* response was not JSON */ }
      throw new Error(message);
    }
    const objectUrl = URL.createObjectURL(await response.blob()); const anchor = document.createElement('a'); anchor.href = objectUrl; anchor.download = `payslips-${periodId}.zip`; anchor.click(); URL.revokeObjectURL(objectUrl);
    setBulkReport(`Bulk payslip archive generated. ${response.headers.get('X-Payslip-Success') ?? '0'} succeeded; ${response.headers.get('X-Payslip-Failed') ?? '0'} failed. See generation-report.csv in the archive.`);
  }

  function openEndAssignment(assignment: Assignment) {
    setEndingAssignment(assignment);
    setAssignmentEndDate(localDateInputValue());
    setError('');
  }

  async function endAssignment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!endingAssignment || busy || !assignmentEndDate) return;
    if (assignmentEndDate < endingAssignment.effectiveFrom.slice(0, 10)) {
      setError('End date must be on or after the assignment start date.');
      return;
    }
    await submitRequest(
      `/payroll/salary-assignments/${endingAssignment.id}/end-date`,
      'PATCH',
      { effectiveTo: new Date(`${assignmentEndDate}T00:00:00.000Z`).toISOString() },
      () => { setEndingAssignment(null); setAssignmentEndDate(''); },
    );
  }

  if (shouldShowPayrollInitialLoading(loading, accessMode)) return <main aria-busy="true" aria-label="Payroll workspace" className="space-y-6">
    <header className="space-y-3">
      <Skeleton className="h-4 w-40" />
      <Skeleton className="h-9 w-64" />
      <Skeleton className="h-4 w-80 max-w-full" />
    </header>
    <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-hidden="true">
      {Array.from({ length: 4 }, (_, index) => <Skeleton key={index} className="h-28 rounded-xl" />)}
    </section>
    <section className="grid gap-4 xl:grid-cols-3" aria-hidden="true">
      <Skeleton className="h-64 rounded-xl xl:col-span-2" />
      <Skeleton className="h-64 rounded-xl" />
    </section>
    <section className="rounded-xl border border-border bg-card p-5" aria-hidden="true">
      <Skeleton className="h-7 w-52" />
      <div className="mt-5 space-y-3">
        {Array.from({ length: 5 }, (_, index) => <Skeleton key={index} className="h-10 w-full" />)}
      </div>
    </section>
  </main>;

  return (
    <main aria-busy={loading} className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
        {accessMode !== 'manager' && <p className="text-sm text-muted-foreground">Home <span className="mx-2">›</span> Payroll <span className="mx-2">›</span> Payroll Dashboard</p>}
        <h1 className={`${accessMode === 'manager' ? '' : 'mt-2 '}text-3xl font-semibold tracking-tight text-foreground`}>{accessMode === 'manager' && activePanel === 'salaries' ? 'Employee Salary' : accessMode === 'manager' && activePanel === 'operations' ? 'Payroll Operations' : 'Payroll Dashboard'}</h1>
        <p className="mt-1 text-sm text-muted-foreground">Payroll period, salary records and employee pay</p></div>
        {accessMode === 'manager' && permissions.includes('payroll.manage.salary') && <button type="button" onClick={() => setSalaryModalOpen(true)} className="h-10 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground hover:opacity-90">Add Salary</button>}
        {accessMode !== 'manager' && <p className="w-full text-xs text-muted-foreground">Organization defaults: {currencyLabel(currency)} · {organizationTimeZone}</p>}
      </header>
      {loading && accessMode !== 'loading' && <p role="status" className="text-sm text-muted-foreground">Refreshing payroll data…</p>}
      {error && <p role="alert" className="rounded-lg border border-danger/30 bg-danger/5 p-3 text-sm text-danger">{error}{accessMode !== 'employee' && <button type="button" disabled={loading} onClick={() => void load()} className="ml-3 font-semibold underline disabled:opacity-50">Retry loading payroll</button>}</p>}
      {accessMode === 'manager' && loadIssues.length > 0 && <section role="status" aria-label="Payroll data availability" className="rounded-xl border border-warning/30 bg-warning/5 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-semibold">Some Payroll data is unavailable</h2><p className="mt-1 text-sm text-muted-foreground">Independent sections remain visible where their data loaded. Missing data is not treated as zero or as a saved configuration.</p></div><button type="button" onClick={() => void load()} disabled={loading} className="rounded-md border border-border px-3 py-2 text-sm font-medium disabled:opacity-50">Retry data loading</button></div>
        <ul className="mt-3 space-y-1 text-sm">{loadIssues.map((issue, index) => <li key={`${issue.resource}-${index}`}><strong>{issue.resource}:</strong> {issue.message}</li>)}</ul>
      </section>}

      {accessMode === 'employee' ? (
        <>
          <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="My salary summary">
            {(() => {
              const latest = ownRecords[0];
              const totalsByCurrency = ownRecords.reduce<Record<string, { gross: number; deductions: number }>>((totals, record) => {
                const total = totals[record.currency] ?? { gross: 0, deductions: 0 };
                total.gross += Number(record.grossEarnings || 0);
                total.deductions += Number(record.totalDeductions || 0);
                totals[record.currency] = total;
                return totals;
              }, {});
              const historyTotal = Object.entries(totalsByCurrency).map(([code, total]) => `${formatCurrency(total.gross, code)} gross · ${formatCurrency(total.deductions, code)} deductions`).join(' · ');
              return [
                { label: 'Latest net pay', value: latest ? formatCurrency(latest.netPay, latest.currency) : '—', accent: 'border-success/20 bg-success/5' },
                { label: 'Latest gross pay', value: latest ? formatCurrency(latest.grossEarnings, latest.currency) : '—', accent: 'border-primary/20 bg-primary/5' },
                { label: 'Recorded deductions', value: latest ? formatCurrency(latest.totalDeductions, latest.currency) : '—', accent: 'border-danger/20 bg-danger/5' },
                { label: 'Payslip history total', value: ownRecords.length ? historyTotal : 'No records', accent: 'border-info/20 bg-info/5' },
              ].map((card) => <article key={card.label} className={`rounded-2xl border p-4 shadow-sm ${card.accent} bg-card`}><p className="text-sm text-muted-foreground">{card.label}</p><p className="mt-2 text-xl font-semibold text-foreground">{card.value}</p></article>);
            })()}
          </section>
          <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
          <h2 className="border-b border-border p-5 font-semibold">My payslips</h2>
          {ownRecords.length === 0 ? <p className="p-5 text-sm text-muted-foreground">No finalized payslips are available.</p> : (
            <ul className="divide-y divide-border">
              {ownRecords.map((record) => (
                <li key={record.id} className="flex flex-wrap items-center justify-between gap-3 p-5">
                  <div>
                    <p className="font-medium">{formatPayrollDate(record.payrollPeriod.startDate)} – {formatPayrollDate(record.payrollPeriod.endDate)}</p>
                    <p className="text-sm text-muted-foreground">{record.payrollPeriod.status} · {record.unpaidDays} unpaid days</p>
                  </div>
                  <div className="text-right">
                    <p className="text-xs text-muted-foreground">Basic pay {formatCurrency(record.basePay ?? record.monthlyBaseSalary ?? '—', record.currency)}</p>
                    <p className="font-semibold">{formatCurrency(record.netPay, record.currency)}</p>
                    <button type="button" onClick={() => void downloadPayslip(record.id).catch((reason) => setError(reason instanceof Error ? reason.message : 'Payslip download failed.'))} className="mt-2 rounded-md border border-border px-3 py-1.5 text-xs font-medium hover:bg-muted">Download PDF</button>
                    {record.payslipDetailLevel === 'DETAILED' && !!record.calculationDetails?.components?.length && <ul className="mt-2 space-y-1 border-t border-border pt-2 text-left text-xs text-muted-foreground">{record.calculationDetails.components.map((component, index) => <li key={`${component.code}-${index}`} className="flex justify-between gap-3"><span>{component.code} ({component.type.toLowerCase()})</span><span>{formatCurrency(component.amount, record.currency)}</span></li>)}</ul>}
                    <p className="text-xs text-muted-foreground">Gross {formatCurrency(record.grossEarnings, record.currency)} · Deductions {formatCurrency(record.totalDeductions, record.currency)}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
          </section>
          <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
            <h2 className="border-b border-border p-5 font-semibold">My variable pay</h2>
            {ownVariablePay.length ? <ul className="divide-y divide-border">{ownVariablePay.map((item) => <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 p-4"><div><p className="font-medium">{item.earningType}</p><p className="text-sm text-muted-foreground">{formatPayrollDate(item.effectiveDate)} · {item.status.replaceAll('_', ' ')} · {item.description}</p></div><strong>{formatCurrency(item.amount, item.currency)}</strong></li>)}</ul> : <p className="p-5 text-sm text-muted-foreground">No variable-pay entries are available.</p>}
          </section>
        </>
      ) : accessMode === 'manager' ? (
        <>
          <nav aria-label="Payroll sections" className="flex flex-wrap gap-2 rounded-xl border border-border bg-card p-2">
            {([['dashboard', 'Overview'], ['salaries', 'Employee Salary'], ['operations', 'Payroll Operations']] as const).map(([key, label]) => <button key={key} type="button" onClick={() => setActivePanel(key)} aria-current={activePanel === key ? 'page' : undefined} className={`rounded-lg px-4 py-2 text-sm font-medium ${activePanel === key ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted'}`}>{label}</button>)}
          </nav>
          {activePanel === 'dashboard' && <div className="space-y-5">
          <section className="overflow-hidden rounded-2xl bg-[#202427] p-5 text-white shadow-sm md:p-6" aria-label="Start payroll">
            <div className="flex flex-wrap items-center justify-between gap-4"><div><p className="text-sm text-white/65">Payroll workspace</p><h2 className="mt-1 text-xl font-semibold">Run payroll with confidence</h2><p className="mt-1 text-sm text-white/70">Choose a period, then validate, retrieve attendance and calculate pay using your configured rules.</p></div>
              {permissions.includes('payroll.manage.periods') && permissions.includes('payroll.calculate') && <div className="flex flex-wrap items-center gap-2"><label className="sr-only" htmlFor="payroll-month">Payroll month</label><input id="payroll-month" required type="month" value={periodMonth} onChange={(event) => { setPeriodMonth(event.target.value); dispatchPayrollPreview({ type: 'reset' }); }} className="h-10 rounded-lg border border-white/20 bg-white px-3 text-sm text-slate-900"/>{canSelectPayrollEmployees && <><button type="button" onClick={() => { setPayrollSelection(null); dispatchPayrollPreview({ type: 'reset' }); }} className="h-10 rounded-lg border border-white/30 px-3 text-sm text-white">Select all eligible</button><button type="button" onClick={() => { setPayrollSelection([]); dispatchPayrollPreview({ type: 'reset' }); }} className="h-10 rounded-lg border border-white/30 px-3 text-sm text-white">Clear selection</button></>}<button type="button" disabled={payrollPreviewBusy || !periodsLoaded || !salaryAssignmentsLoaded || !employeesLoaded || (canSelectPayrollEmployees && !selectedPayrollEmployeeIds.length)} onClick={() => void previewPayrollForMonth()} className="h-10 rounded-lg border border-white/30 px-4 text-sm font-semibold text-white disabled:opacity-60">{payrollPreviewBusy ? 'Checking…' : 'Preview payroll'}</button><button type="button" disabled={busy || payrollPreviewBusy || !periodMonth || (canSelectPayrollEmployees && selectedPayrollEmployeeIds.length === 0)} title={payrollPreviewBusy ? 'A payroll preview is already running.' : !payrollCalculationInputsLoaded ? 'Calculation is blocked until required payroll data loads.' : currentPreviewHasBlockers ? 'Resolve preview blockers first.' : 'Calculate runs validation first and proceeds only when selected employees are ready.'} onClick={() => void startPayrollForMonth()} className="h-10 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-60">{busy ? 'Calculating…' : canSelectPayrollEmployees ? `Calculate ${selectedPayrollEmployeeIds.length} selected` : 'Calculate all eligible'}</button></div>}
            </div><p className="mt-4 border-t border-white/15 pt-3 text-xs text-white/60">Finalization creates payroll records and payslips. Bank transfer execution is not connected.</p>
          </section>
          {payrollPreviewError && <p role="alert" className="rounded-lg border border-danger/30 bg-danger/5 p-3 text-sm text-danger">{payrollPreviewError} <button type="button" onClick={() => void previewPayrollForMonth()} disabled={payrollPreviewBusy} className="ml-2 underline">Retry preview</button></p>}
          {currentPayrollPreview && <section aria-label="Payroll readiness preview" aria-live="polite" className="space-y-4 rounded-xl border border-border bg-card p-5 shadow-sm"><div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="font-semibold">Payroll readiness preview</h2><p className="mt-1 text-sm text-muted-foreground">No payroll records or period status were changed.</p><p className="mt-1 text-xs text-muted-foreground">Period {formatPayrollDate(currentPayrollPreview.period.startDate)}–{formatPayrollDate(currentPayrollPreview.period.endDate)}{currentPayrollPreview.calculationTimestamp ? ` · Previewed ${new Intl.DateTimeFormat('en-IN', { dateStyle: 'short', timeStyle: 'short', timeZone: organizationTimeZone }).format(new Date(currentPayrollPreview.calculationTimestamp))}` : ''}{currentPayrollPreview.calculationTimeZone ? ` · ${currentPayrollPreview.calculationTimeZone}` : ''}</p></div><div className="flex flex-wrap gap-3 text-sm"><span>{currentPayrollPreview.summary.selectedEmployees} selected</span><span className="text-success">{currentPayrollPreview.summary.readyEmployees} ready</span><span className="text-danger">{currentPayrollPreview.summary.blockedEmployees} blocked</span></div></div>{currentPayrollPreview.classification === 'PROJECTED' && <p role="status" className="rounded-lg border border-warning/30 bg-warning/10 p-3 text-sm">Projected payroll preview: attendance is included through {currentPayrollPreview.actualAttendanceThroughDate ? formatPayrollDate(currentPayrollPreview.actualAttendanceThroughDate) : 'today'}; dates from {currentPayrollPreview.projectedRemainingStartDate ? formatPayrollDate(currentPayrollPreview.projectedRemainingStartDate) : 'the remaining period'} through {formatPayrollDate(currentPayrollPreview.period.endDate)} are projections and are not recorded attendance.</p>}{currentPayrollPreview.summary.totalsByCurrency.length > 0 ? currentPayrollPreview.summary.totalsByCurrency.map((totals) => <div key={totals.currency} className="grid gap-2 sm:grid-cols-3"><p className="rounded-lg bg-muted/50 p-3 text-sm">Estimated gross <strong className="block">{formatCurrency(totals.estimatedGross, totals.currency)}</strong></p><p className="rounded-lg bg-muted/50 p-3 text-sm">Estimated deductions <strong className="block">{formatCurrency(totals.estimatedDeductions, totals.currency)}</strong></p><p className="rounded-lg bg-muted/50 p-3 text-sm">Estimated net <strong className="block">{formatCurrency(totals.estimatedNet, totals.currency)}</strong></p></div>) : <p className="text-sm text-muted-foreground">No ready payroll amounts are available.</p>}<ul className="divide-y divide-border rounded-lg border border-border">{currentPayrollPreview.employees.map((item) => <li key={item.employeeProfileId} className="p-3"><div className="flex flex-wrap items-center justify-between gap-2"><div><strong>{item.employeeId} · {item.employeeName}</strong><p className="text-xs text-muted-foreground">{item.salaryStructure ?? 'No valid salary structure'}</p></div><span className={`rounded-full px-2 py-1 text-xs font-semibold ${item.status === 'READY' ? 'bg-success/10 text-success' : 'bg-danger/10 text-danger'}`}>{item.status}</span></div>{item.status === 'READY' && <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm"><span>Gross {formatCurrency(item.grossEarnings ?? '0', item.currency ?? currency)}</span><span>Deductions {formatCurrency(item.deductions ?? '0', item.currency ?? currency)}</span><span>Net {formatCurrency(item.netPay ?? '0', item.currency ?? currency)}</span></div>}{item.blockingIssues.length > 0 && <ul className="mt-2 list-disc pl-5 text-sm text-danger">{item.blockingIssues.map((issue, index) => <li key={`${issue.code}-${index}`}>{issue.message}</li>)}</ul>}{item.warnings.map((warning, index) => <p key={`${warning.code}-${index}`} className="mt-2 text-sm text-warning">Warning: {warning.message}</p>)}</li>)}</ul>{currentPreviewHasBlockers && <p role="status" className="text-sm font-medium text-danger">Calculation is disabled until blocked employee data is corrected and previewed again.</p>}</section>}
          {permissions.includes('payroll.calculate') && canSelectPayrollEmployees && <section className="rounded-xl border border-border bg-card p-5 shadow-sm" aria-label="Select payroll employees"><div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-semibold">Employee selection</h2><p className="mt-1 text-sm text-muted-foreground">Choose employees with an active salary assignment covering the selected month. Other employees are excluded and shown with a reason.</p></div><label className="text-sm">Search <input value={payrollEmployeeSearch} onChange={(event) => setPayrollEmployeeSearch(event.target.value)} placeholder="Name, ID or department" className="ml-2 h-9 rounded-md border border-border px-3"/></label></div><div className="mt-3 flex flex-wrap gap-4 text-xs text-muted-foreground"><span>{selectedPayrollEmployeeIds.length} selected</span><span>{eligiblePayrollEmployees.length} eligible</span><span>{employees.length - eligiblePayrollEmployees.length} excluded</span></div><div className="mt-4 max-h-72 overflow-auto rounded-lg border border-border"><table className="w-full text-left text-sm"><thead className="sticky top-0 bg-muted/80"><tr><th className="p-2">Select</th><th className="p-2">Employee</th><th className="p-2">Department / designation</th><th className="p-2">Salary assignment</th></tr></thead><tbody className="divide-y divide-border">{filteredPayrollEmployees.map((employee) => { const eligible = eligiblePayrollEmployees.some((item) => item.id === employee.id); const selected = eligible && (payrollSelection === null || payrollSelection.includes(employee.id)); const assignment = assignments.filter((item) => item.employeeProfile.id === employee.id).find((item) => new Date(item.effectiveFrom) <= payrollMonthEnd && (!item.effectiveTo || new Date(item.effectiveTo) >= payrollMonthStart)); const reason = employee.employmentStatus !== 'ACTIVE' ? `Employment status: ${employee.employmentStatus ?? 'Unavailable'}` : 'No salary assignment covers this month'; return <tr key={employee.id}><td className="p-2"><input aria-label={`Select ${employee.employeeId}`} type="checkbox" disabled={!eligible} checked={selected} onChange={(event) => { const current = new Set(payrollSelection ?? eligiblePayrollEmployees.map((item) => item.id)); if (event.target.checked) current.add(employee.id); else current.delete(employee.id); setPayrollSelection([...current]); }}/></td><td className="p-2"><span className="font-medium">{employee.employeeId} · {employee.user.firstName} {employee.user.lastName}</span>{!eligible && <p className="text-xs text-warning">Excluded: {reason}</p>}</td><td className="p-2 text-muted-foreground">{employee.department?.name ?? 'No department'} · {employee.designation?.name ?? 'No designation'}</td><td className="p-2 text-muted-foreground">{assignment ? `${assignment.salaryStructure.name} · ${formatPayrollDate(assignment.effectiveFrom)} onward` : 'Not assigned'}</td></tr>; })}{filteredPayrollEmployees.length === 0 && <tr><td colSpan={4} className="p-4 text-center text-muted-foreground">No employees match this search.</td></tr>}</tbody></table></div></section>}
          <section aria-label="Payroll overview" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {[
              { label: 'Active employees', value: dashboard ? String(dashboard.totalActiveEmployees) : 'Unavailable', note: 'Current organization headcount', tone: 'text-foreground' },
              { label: 'Active salary assignments', value: dashboard ? String(dashboard.activeSalaryAssignments) : 'Unavailable', note: 'Current open-ended assignments', tone: 'text-info' },
              { label: 'Gross salary', value: selectedCurrencyTotals ? formatCurrency(selectedCurrencyTotals.grossEarnings, currency) : '—', note: 'Selected payroll period', tone: 'text-primary' },
              { label: 'Total deductions', value: selectedCurrencyTotals ? formatCurrency(selectedCurrencyTotals.deductions, currency) : '—', note: 'Configured components only', tone: 'text-warning' },
              { label: 'Net payroll', value: selectedCurrencyTotals ? formatCurrency(selectedCurrencyTotals.netPay, currency) : '—', note: 'Selected payroll period', tone: 'text-success' },
              { label: 'Pending approvals', value: approvalCount === null ? 'Unavailable' : String(approvalCount), note: 'Periods awaiting review or approval', tone: 'text-foreground' },
              { label: 'Pending payroll', value: dashboard ? String((dashboard.periods.DRAFT ?? 0) + (dashboard.periods.CALCULATED ?? 0)) : 'Unavailable', note: 'Draft or calculated periods', tone: 'text-warning' },
              { label: 'Processed payroll', value: dashboard ? String(dashboard.periods.FINALIZED ?? 0) : 'Unavailable', note: 'Finalized periods; transfer is separate', tone: 'text-success' },
            ].map((card) => <article key={card.label} className="rounded-xl border border-border bg-card p-5 shadow-sm"><p className="text-sm text-muted-foreground">{card.label}</p><p className={`mt-3 text-2xl font-semibold tabular-nums ${card.tone}`}>{card.value}</p><p className="mt-2 text-xs text-muted-foreground">{card.note}</p></article>)}
          </section>
          <section className="grid gap-4 xl:grid-cols-[1.4fr_0.8fr]">
            <article className="rounded-xl border border-border bg-card p-5 shadow-sm"><div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="font-semibold">Monthly payroll trend</h2><p className="mt-1 text-sm text-muted-foreground">Gross and net totals from recorded payroll periods · {currency}</p></div><span className="text-xs text-muted-foreground">Last six available periods</span></div>
              {payrollHistorySeries.length ? <div className="mt-5 grid h-44 grid-cols-6 items-end gap-3 border-b border-border pb-2">{payrollHistorySeries.map(({ id, month, totals }) => { const max = Math.max(1, ...payrollHistorySeries.map((item) => Number(item.totals?.grossEarnings ?? 0))); const gross = Number(totals?.grossEarnings ?? 0); const net = Number(totals?.netPay ?? 0); return <div key={id} className="flex h-full flex-col items-center justify-end gap-2"><div className="flex h-full w-full items-end justify-center gap-1" title={`Gross ${formatCurrency(gross, currency)} · Net ${formatCurrency(net, currency)}`}><span className="w-3 rounded-t bg-primary" style={{ height: `${gross ? Math.max(5, gross / max * 100) : 0}%` }}/><span className="w-3 rounded-t bg-success" style={{ height: `${net ? Math.max(5, net / max * 100) : 0}%` }}/></div><span className="text-xs text-muted-foreground">{month}</span></div>; })}</div> : <p className="mt-6 rounded-lg bg-muted/40 p-4 text-sm text-muted-foreground">{!organizationSettingsLoaded ? 'Currency settings are unavailable; payroll trend amounts are hidden.' : !periodsLoaded ? 'Payroll history is unavailable because periods did not load.' : historicalSummaries.length === 0 && loadIssues.some((issue) => issue.resource.startsWith('Payroll history')) ? 'Payroll history summaries could not be loaded.' : 'Payroll trends will appear after periods are calculated.'}</p>}
              <div className="mt-3 flex gap-4 text-xs text-muted-foreground"><span><i className="mr-1 inline-block h-2 w-2 rounded-full bg-primary"/>Gross</span><span><i className="mr-1 inline-block h-2 w-2 rounded-full bg-success"/>Net</span></div>
            </article>
            <article className="rounded-xl border border-border bg-card p-5 shadow-sm"><h2 className="font-semibold">Department salary distribution</h2><p className="mt-1 text-sm text-muted-foreground">Active assigned monthly base · {organizationSettingsLoaded ? currency : 'currency unavailable'}</p>{departmentPayrollStats.length ? <div className="mt-5 space-y-4">{departmentPayrollStats.map(({name,amount}) => { const max = Math.max(...departmentPayrollStats.map((item) => item.amount), 1); return <div key={name}><div className="mb-1 flex justify-between gap-2 text-xs"><span className="truncate">{name}</span><span>{organizationSettingsLoaded ? formatCurrency(amount, currency) : 'Unavailable'}</span></div><div className="h-2 rounded-full bg-muted"><div className="h-full rounded-full bg-[#0e4b5a]" style={{width:`${Math.max(3, amount / max * 100)}%`}}/></div></div>; })}</div> : <p className="mt-5 rounded-lg bg-muted/40 p-4 text-sm text-muted-foreground">{salaryAssignmentsLoaded && employeesLoaded ? 'Department distribution is available when employees have active salary assignments.' : 'Salary assignment or employee data is unavailable.'}</p>}</article>
          </section>
          <section className="grid gap-4 xl:grid-cols-[minmax(0,1.2fr)_minmax(300px,0.8fr)]">
            <article className="rounded-xl border border-border bg-card p-5 shadow-sm"><div className="flex items-start justify-between"><div><h2 className="font-semibold">Salary Range Distribution</h2><p className="mt-2 text-sm text-muted-foreground">Monthly base salaries · active assignments</p></div><span className="rounded-full bg-primary/10 px-3 py-1 text-xs font-medium text-primary">{dashboard ? `${dashboard.activeSalaryAssignments} employees` : 'Count unavailable'}</span></div>
              {salaryStats.length ? <div className="mt-6 space-y-3">{salaryStats.map((group) => { const maximum = Math.max(1, ...group.salaries); const ranges = [{ label: 'Under 25%', count: group.salaries.filter((v) => v < maximum * .25).length }, { label: '25–50%', count: group.salaries.filter((v) => v >= maximum * .25 && v < maximum * .5).length }, { label: '50–75%', count: group.salaries.filter((v) => v >= maximum * .5 && v < maximum * .75).length }, { label: '75–100%', count: group.salaries.filter((v) => v >= maximum * .75).length }]; return <div key={group.code} className="space-y-3">{ranges.map((range, index) => <div key={range.label}><div className="mb-1 flex justify-between text-xs"><span>{range.label} of highest salary</span><span>{range.count} · {group.code}</span></div><div className="h-2 rounded-full bg-muted"><div className={`h-full rounded-full ${index === 3 ? 'bg-primary' : 'bg-primary/40'}`} style={{ width: `${group.count ? Math.max(5, (range.count / group.count) * 100) : 0}%` }} /></div></div>)}</div>; })}</div> : <p className="mt-6 rounded-lg bg-muted/40 p-4 text-sm text-muted-foreground">{salaryAssignmentsLoaded ? 'Salary distribution will appear when active salary assignments are available.' : 'Salary assignment data is unavailable.'}</p>}
            </article>
            <article className="rounded-xl border border-border bg-card p-5 shadow-sm"><h2 className="font-semibold">Payroll highlights</h2><div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-1">{[
              { label: 'Highest salary', value: salaryStats.map((g) => formatCurrency(g.highest, g.code)).join(' · ') || '—', note: 'Highest active monthly base' },
              { label: 'Average salary', value: salaryStats.map((g) => formatCurrency(g.average, g.code)).join(' · ') || '—', note: 'Active monthly base average' },
              { label: 'After deduction', value: periodSummary?.totals.map((item) => formatCurrency(item.netPay, item.currency)).join(' · ') || '—', note: 'Selected payroll period net payable' },
              { label: 'Variable pay', value: 'Unavailable', note: 'Not returned by the current payroll summary API' },
            ].map((item) => <div key={item.label} className="rounded-lg border border-border p-3"><p className="text-xs text-muted-foreground">{item.label}</p><p className="mt-1 font-semibold">{item.value}</p><p className="mt-1 text-xs text-muted-foreground">{item.note}</p></div>)}</div></article>
          </section>
          <section className="grid gap-4 xl:grid-cols-2">
            <article className="rounded-xl border border-border bg-card p-5 shadow-sm"><div className="flex items-center justify-between"><h2 className="font-semibold">Batch Processing Status</h2><span className="text-xs text-muted-foreground">Payroll periods</span></div><p className="mt-4 text-sm text-muted-foreground">Periods by current lifecycle status</p>{dashboard && periodsLoaded ? <div className="mt-4 space-y-3">{['DRAFT','CALCULATED','REVIEWED','APPROVED','FINALIZED'].map((status) => { const count = dashboard.periods[status] ?? 0; const total = periods.length || 1; return <div key={status}><div className="mb-1 flex justify-between text-sm"><span>{status.replaceAll('_',' ')}</span><span>{count}</span></div><div className="h-2 rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{width:`${count ? Math.max(4, count / total * 100) : 0}%`}} /></div></div>})}</div> : <p className="mt-4 text-sm text-muted-foreground">Period status is unavailable until dashboard and period data load.</p>}</article>
            <article className="rounded-xl border border-border bg-card p-5 shadow-sm"><h2 className="font-semibold">6 Months Deduction Trend</h2><p className="mt-1 text-sm text-muted-foreground">From payroll period summaries</p>{historicalSummaries.length ? <div className="mt-5 flex h-40 items-end gap-3 border-b border-border pb-1">{[...historicalSummaries].reverse().map((summary) => { const total = summary.totals.reduce((sum, item) => sum + Number(item.deductions), 0); const max = Math.max(1, ...historicalSummaries.flatMap((s) => s.totals.map((item) => Number(item.deductions)))); return <div key={summary.period.id} className="flex h-full flex-1 flex-col items-center justify-end gap-2"><div title={summary.totals.map((item) => `${item.currency} ${item.deductions}`).join(', ')} className="w-5 rounded-t-md bg-primary" style={{height:`${Math.max(total ? 8 : 0, total / max * 100)}%`}}/><span className="text-[10px] text-muted-foreground">{new Intl.DateTimeFormat('en-IN',{month:'short',timeZone:'UTC'}).format(new Date(summary.period.startDate))}</span></div>})}</div> : <p className="mt-5 rounded-lg bg-muted/40 p-4 text-sm text-muted-foreground">{!periodsLoaded ? 'Payroll period history is unavailable.' : loadIssues.some((issue) => issue.resource.startsWith('Payroll history')) ? 'One or more payroll history summaries could not be loaded.' : 'No payroll period history is available yet.'}</p>}</article>
          </section>
          <section className="rounded-xl border border-border bg-card p-5 shadow-sm"><div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-semibold">Payroll Processing Pipeline</h2><p className="mt-1 text-sm text-muted-foreground">Lifecycle stages for the selected period</p></div><span className="rounded-full bg-primary/10 px-3 py-1 text-xs font-semibold text-primary">{periodSummary?.period.status ?? 'No period'}</span></div><div className="mt-4 flex justify-between text-xs text-muted-foreground"><span>Overall progress</span><span>{pipelinePercent}% of tracked lifecycle</span></div><div className="mt-2 h-2 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{width:`${pipelinePercent}%`}} /></div><ol className="mt-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">{pipelineSteps.map((step,index) => { const isPayment = index === 5; const complete = index < pipelineCompleted; const current = index === 4 && selectedLifecycleStatus === 'CALCULATED'; const status = isPayment ? 'Not tracked' : complete ? 'Completed' : current ? 'Current' : 'Pending'; return <li key={step} className="rounded-lg border border-border p-3"><p className="text-sm font-medium">{step}</p><p className={`mt-2 text-xs ${complete ? 'text-success' : current ? 'text-primary' : 'text-muted-foreground'}`}>{status}</p></li>; })}</ol><p className="mt-3 text-xs text-muted-foreground">The API tracks calculation, review, approval and finalization as payroll lifecycle states. Individual stage timing and payment generation are not recorded; payment is not marked complete.</p></section>
          </div>}

          {activePanel === 'salaries' && permissions.includes('payroll.manage.salary') && <section className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-5"><h2 className="font-semibold">Employee Salary List</h2><div className="flex flex-wrap gap-2"><label><span className="sr-only">Search employees</span><input value={salarySearch} onChange={(event) => {setSalarySearch(event.target.value);setSalaryPage(1);}} placeholder="Search" className="h-10 rounded-lg border border-border bg-background px-3 text-sm" /></label><label><span className="sr-only">Filter by department</span><select value={salaryDepartment} onChange={(event) => {setSalaryDepartment(event.target.value);setSalaryPage(1);}} className="h-10 rounded-lg border border-border bg-background px-3 text-sm"><option value="ALL">All departments</option>{standardDepartmentOptions([...new Map(employees.filter((item) => item.department).map((item) => [item.department!.id,item.department!.name])).entries()].map(([id,name]) => ({ id, name }))).map(({id,name}) => <option key={id} value={id}>{name}</option>)}</select></label></div></div>
            <div className="flex items-center justify-between border-b border-border px-5 py-3 text-sm"><label>Rows per page <select value={salaryPageSize} onChange={(event) => {setSalaryPageSize(Number(event.target.value));setSalaryPage(1);}} className="ml-2 rounded-md border border-border bg-background px-2 py-1"><option>10</option><option>25</option><option>50</option></select></label><span className="text-muted-foreground">{visibleSalaryRows.length} employees</span></div>
            {pagedSalaryRows.length ? <div className="overflow-x-auto"><table className="min-w-[1350px] w-full text-left text-sm"><thead className="bg-muted/50 text-muted-foreground"><tr>{['Emp ID','Employee','Department','Designation','Salary Structure','Basic Salary','Gross Salary','Deductions','Net Salary','Payroll Month','Payment Status','Actions'].map((title) => <th key={title} className="px-4 py-3 font-semibold">{title}</th>)}</tr></thead><tbody className="divide-y divide-border">{pagedSalaryRows.map((employee) => { const assignment=activeAssignments.get(employee.id); const record=periodRecords.find((item)=>item.employeeProfile?.id===employee.id); const selectedPeriod=periods.find((item)=>item.id===selectedPeriodId); return <tr key={employee.id} className="hover:bg-muted/30"><td className="whitespace-nowrap px-4 py-3">{employee.employeeId}</td><td className="px-4 py-3"><div className="flex items-center gap-3">{employee.user.avatarUrl ? <PrivateImage src={resolveAvatarUrl(employee.user.avatarUrl) ?? ''} alt="" className="h-10 w-10 rounded-full object-cover"/> : <span className="grid h-10 w-10 place-items-center rounded-full bg-primary/10 font-semibold text-primary">{employee.user.firstName[0]}{employee.user.lastName[0]}</span>}<div><p className="whitespace-nowrap font-medium">{employee.user.firstName} {employee.user.lastName}</p><p className="text-xs text-muted-foreground">{employee.user.email}</p></div></div></td><td className="px-4 py-3">{employee.department?.name ?? '—'}</td><td className="px-4 py-3">{employee.designation?.name ?? '—'}</td><td className="px-4 py-3">{assignment?.salaryStructure.name ?? <span className="text-warning">Not assigned</span>}</td><td className="whitespace-nowrap px-4 py-3">{assignment ? formatCurrency(assignment.salaryStructure.monthlyBaseSalary,assignment.salaryStructure.currency) : '—'}</td><td className="whitespace-nowrap px-4 py-3">{record ? formatCurrency(record.grossEarnings,record.currency) : '—'}</td><td className="whitespace-nowrap px-4 py-3">{record ? formatCurrency(record.totalDeductions,record.currency) : '—'}</td><td className="whitespace-nowrap px-4 py-3 font-semibold">{record ? formatCurrency(record.netPay,record.currency) : '—'}</td><td className="whitespace-nowrap px-4 py-3">{selectedPeriod ? new Intl.DateTimeFormat('en-IN',{month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(selectedPeriod.startDate)) : '—'}</td><td className="px-4 py-3"><span className="rounded-full bg-muted px-2.5 py-1 text-xs text-muted-foreground">{selectedPeriod?.status === 'FINALIZED' ? 'Finalized · transfer not tracked' : selectedPeriod?.status ?? 'No payroll'}</span></td><td className="whitespace-nowrap px-4 py-3"><div className="flex gap-2"><button type="button" onClick={()=>void showSalaryDetails(employee.id)} className="rounded-md border border-border px-2.5 py-1.5 text-xs hover:bg-muted">Salary details</button>{record && selectedPeriod?.status==='FINALIZED' && <button type="button" disabled={previewBusy} onClick={()=>void showPayslip(record.id)} className="rounded-md bg-foreground px-2.5 py-1.5 text-xs font-semibold text-background">Payslip</button>}</div></td></tr>; })}</tbody></table></div> : <p className="p-8 text-center text-sm text-muted-foreground">{!employeesLoaded ? 'Employee data unavailable.' : employees.length ? 'No employees match these filters.' : 'No employee salary records are available.'}</p>}
            <div className="flex items-center justify-between border-t border-border px-5 py-3 text-sm"><span className="text-muted-foreground">Page {salaryPage} of {salaryPages}</span><div className="flex gap-2"><button type="button" disabled={salaryPage<=1} onClick={()=>setSalaryPage((page)=>page-1)} className="rounded-md border border-border px-3 py-1.5 disabled:opacity-50">Previous</button><button type="button" disabled={salaryPage>=salaryPages} onClick={()=>setSalaryPage((page)=>page+1)} className="rounded-md border border-border px-3 py-1.5 disabled:opacity-50">Next</button></div></div>
          </section>}

          {activePanel === 'operations' && <div className="space-y-5">
          <VariablePayPanel periods={periods} employees={employees} canPrepare={permissions.includes('payroll.calculate')} canApprove={permissions.includes('payroll.approve')} />
          <BankExportPanel periodId={selectedPeriodId} canManage={permissions.includes('payroll.manage.salary') && isOrganizationAdmin} />
          <section className="grid gap-4 lg:grid-cols-[minmax(0,1.35fr)_minmax(280px,0.65fr)]">
            <article className="rounded-xl border border-border bg-card p-5 shadow-sm"><div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-semibold">Payroll processing pipeline</h2><p className="mt-1 text-sm text-muted-foreground">Progress follows the selected period status</p></div><span className="rounded-full bg-primary/10 px-3 py-1 text-xs font-semibold text-primary">{periodSummary?.period.status ?? 'No period'}</span></div>
              <div className="mt-5 h-2 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary transition-all" style={{ width: `${pipelinePercent}%` }} /></div>
              <ol className="mt-5 grid gap-2 sm:grid-cols-3">{pipelineSteps.map((step, index) => { const complete = index < pipelineCompleted; const current = index === 4 && selectedLifecycleStatus === 'CALCULATED'; return <li key={step} className={`rounded-lg border p-3 ${complete ? 'border-primary/30 bg-primary/5' : 'border-border bg-background'}`}><p className="text-xs text-muted-foreground">Step {index + 1}</p><p className="mt-1 text-sm font-medium">{step}</p><p className={`mt-2 text-xs ${complete ? 'text-success' : current ? 'text-primary' : 'text-muted-foreground'}`}>{index === 5 ? 'Not tracked' : complete ? 'Completed' : current ? 'Current' : 'Pending'}</p></li>; })}</ol>
            </article>
            <article className="rounded-xl border border-border bg-card p-5 shadow-sm"><h2 className="font-semibold">Payroll activity</h2><div className="mt-4 space-y-4">{[{ label: 'Active salary assignments', value: dashboard?.activeSalaryAssignments ?? 'Unavailable' }, { label: 'Draft periods', value: dashboard?.periods.DRAFT ?? 'Unavailable' }, { label: 'Awaiting approval', value: approvalCount ?? 'Unavailable' }, { label: 'Finalized periods', value: dashboard?.periods.FINALIZED ?? 'Unavailable' }].map((item) => <div key={item.label} className="flex items-center justify-between border-b border-border pb-3 text-sm"><span className="text-muted-foreground">{item.label}</span><span className="font-semibold tabular-nums">{item.value}</span></div>)}</div></article>
          </section>

          {isOrganizationAdmin && permissions.includes('payroll.manage.salary') && (statutoryConfigurationLoaded ? <form onSubmit={saveStatutoryConfiguration} className="grid gap-4 rounded-xl border border-border bg-card p-5">
            <div>
              <h2 className="font-semibold">Statutory payroll configuration</h2>
              <p className="mt-1 text-sm text-muted-foreground">Configure the jurisdiction, tax year, and verified scheme applicability. PF and ESI establishment identifiers are encrypted at rest and are not returned by the read API.</p>
              <p className="mt-2 text-sm">Organization defaults: Country <strong>{organizationSettingsLoaded ? organizationProfile.companyCountry || 'Not configured' : 'Unavailable'}</strong> · State <strong>{organizationSettingsLoaded ? organizationProfile.companyState || 'Not configured' : 'Unavailable'}</strong> · Currency <strong>{organizationSettingsLoaded ? organizationProfile.currency || 'Not configured' : 'Unavailable'}</strong></p>
              <p className="mt-1 text-xs text-muted-foreground">Change country or payroll currency in Settings → Business Settings. This form reads those existing organization settings.</p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="grid gap-1 text-sm">State / jurisdiction<input required maxLength={100} value={statutoryConfiguration.state} onChange={(event) => setStatutoryConfiguration({ ...statutoryConfiguration, state: event.target.value })} className="rounded-md border px-3 py-2" /></label>
              <label className="grid gap-1 text-sm">Tax year<input required pattern="\d{4}-\d{2}" placeholder="2026-27" value={statutoryConfiguration.taxYear} onChange={(event) => setStatutoryConfiguration({ ...statutoryConfiguration, taxYear: event.target.value })} className="rounded-md border px-3 py-2" /></label>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="grid gap-2 rounded-lg border p-3">
                <label className="grid gap-1 text-sm">PF applicability<select value={statutoryConfiguration.pfApplicabilityStatus} onChange={(event) => setStatutoryConfiguration({ ...statutoryConfiguration, pfApplicabilityStatus: event.target.value as ApplicabilityStatus })} className="rounded-md border px-3 py-2"><option value="UNVERIFIED">Needs verification</option><option value="APPLICABLE">Applicable — evidence verified</option><option value="NOT_APPLICABLE">Not applicable</option></select></label>
                {statutoryConfiguration.pfApplicabilityStatus === 'APPLICABLE' && <label className="grid gap-1 text-sm">PF establishment code<input maxLength={80} value={pfEstablishmentCode} onChange={(event) => setPfEstablishmentCode(event.target.value)} placeholder="Verified EPFO establishment code" className="rounded-md border px-3 py-2" /></label>}
                {statutoryConfiguration.pfApplicabilityStatus !== 'UNVERIFIED' && <label className="grid gap-1 text-sm">PF evidence reference / reason<textarea required maxLength={500} value={statutoryConfiguration.pfApplicabilityReason} onChange={(event) => setStatutoryConfiguration({ ...statutoryConfiguration, pfApplicabilityReason: event.target.value })} className="rounded-md border px-3 py-2" /></label>}
                <p className="text-xs text-muted-foreground">Verify establishment coverage and each employee’s membership/eligibility before enabling PF. Do not enter an invented UAN.</p>
              </div>
              <div className="grid gap-2 rounded-lg border p-3">
                <label className="grid gap-1 text-sm">ESI applicability<select value={statutoryConfiguration.esiApplicabilityStatus} onChange={(event) => setStatutoryConfiguration({ ...statutoryConfiguration, esiApplicabilityStatus: event.target.value as ApplicabilityStatus })} className="rounded-md border px-3 py-2"><option value="UNVERIFIED">Needs verification</option><option value="APPLICABLE">Applicable — evidence verified</option><option value="NOT_APPLICABLE">Not applicable</option></select></label>
                {statutoryConfiguration.esiApplicabilityStatus === 'APPLICABLE' && <label className="grid gap-1 text-sm">ESI establishment code<input maxLength={80} value={esiEstablishmentCode} onChange={(event) => setEsiEstablishmentCode(event.target.value)} placeholder="Verified ESIC employer code" className="rounded-md border px-3 py-2" /></label>}
                {statutoryConfiguration.esiApplicabilityStatus !== 'UNVERIFIED' && <label className="grid gap-1 text-sm">ESI evidence reference / reason<textarea required maxLength={500} value={statutoryConfiguration.esiApplicabilityReason} onChange={(event) => setStatutoryConfiguration({ ...statutoryConfiguration, esiApplicabilityReason: event.target.value })} className="rounded-md border px-3 py-2" /></label>}
                <p className="text-xs text-muted-foreground">Verify establishment and employee coverage before enabling ESI. Do not enter an invented insurance number.</p>
              </div>
              <div className="grid gap-2 rounded-lg border p-3">
                <label className="grid gap-1 text-sm">Professional Tax applicability<select value={statutoryConfiguration.professionTaxApplicabilityStatus} onChange={(event) => setStatutoryConfiguration({ ...statutoryConfiguration, professionTaxApplicabilityStatus: event.target.value as ApplicabilityStatus })} className="rounded-md border px-3 py-2"><option value="UNVERIFIED">Needs verification</option><option value="APPLICABLE">Applicable</option><option value="NOT_APPLICABLE">Not applicable</option></select></label>
                {statutoryConfiguration.professionTaxApplicabilityStatus === 'APPLICABLE' && <label className="grid gap-1 text-sm">PT jurisdiction<input maxLength={80} value={professionTaxJurisdiction} onChange={(event) => setProfessionTaxJurisdiction(event.target.value)} placeholder="Applicable state / jurisdiction" className="rounded-md border px-3 py-2" /></label>}
                {statutoryConfiguration.professionTaxApplicabilityStatus !== 'UNVERIFIED' && <label className="grid gap-1 text-sm">PT applicability reason<textarea required maxLength={500} value={statutoryConfiguration.professionTaxApplicabilityReason} onChange={(event) => setStatutoryConfiguration({ ...statutoryConfiguration, professionTaxApplicabilityReason: event.target.value })} className="rounded-md border px-3 py-2" /></label>}
                <p className="text-xs text-muted-foreground">When Uttar Pradesh is the applicable work jurisdiction, record Not applicable with the reason; this produces no PT deduction.</p>
              </div>
              <div className="grid gap-2 rounded-lg border p-3">
                <label className="grid gap-1 text-sm">Salary TDS applicability<select value={statutoryConfiguration.tdsApplicabilityStatus} onChange={(event) => setStatutoryConfiguration({ ...statutoryConfiguration, tdsApplicabilityStatus: event.target.value as ApplicabilityStatus })} className="rounded-md border px-3 py-2"><option value="UNVERIFIED">Needs verification</option><option value="APPLICABLE">Applicable</option><option value="NOT_APPLICABLE">Not applicable</option></select></label>
                {statutoryConfiguration.tdsApplicabilityStatus !== 'UNVERIFIED' && <label className="grid gap-1 text-sm">TDS applicability evidence / reason<textarea required maxLength={500} value={statutoryConfiguration.tdsApplicabilityReason} onChange={(event) => setStatutoryConfiguration({ ...statutoryConfiguration, tdsApplicabilityReason: event.target.value })} className="rounded-md border px-3 py-2" /></label>}
                <p className="text-xs text-muted-foreground">TDS requires each employee’s selected regime, declarations, annual projected taxable income, and a verified tax-year rule. No flat percentage is used.</p>
              </div>
            </div>
            <p className="text-xs text-warning">Applicable schemes remain blocked until verified, effective-dated rules and required employee data are configured. Saving this form does not calculate or finalize payroll.</p>
            <button disabled={busy} className="justify-self-start rounded-md bg-primary px-4 py-2 text-sm text-primary-foreground disabled:opacity-50">Save statutory configuration</button>
          </form> : <section className="rounded-xl border border-warning/30 bg-warning/5 p-5"><h2 className="font-semibold">Statutory payroll configuration unavailable</h2><p className="mt-1 text-sm text-muted-foreground">The saved configuration could not be read. Editing is disabled so default form values cannot overwrite or misrepresent the organization profile.</p><button type="button" onClick={() => void load()} disabled={loading} className="mt-3 rounded-md border border-border px-3 py-2 text-sm font-medium disabled:opacity-50">Reload configuration</button></section>)}

          {permissions.includes('payroll.manage.salary') && <section className="grid gap-4 xl:grid-cols-2">
            <form onSubmit={createStructure} className="grid gap-3 rounded-xl border border-border bg-card p-5">
              <h2 className="font-semibold">Salary structure</h2>
              <input required placeholder="Structure name" value={structureName} onChange={(event) => setStructureName(event.target.value)} className="rounded-md border px-3 py-2" />
              <div className="grid grid-cols-2 gap-3">
                <select required value={currency} onChange={(event) => setCurrency(event.target.value)} className="rounded-md border px-3 py-2">{COMMON_CURRENCIES.map(({ code, symbol, name }) => <option key={code} value={code}>{symbol ?? code} — {name}</option>)}</select>
                <input required type="number" min="0" step="0.01" placeholder="Monthly base salary" value={monthlyBaseSalary} onChange={(event) => setMonthlyBaseSalary(event.target.value)} className="rounded-md border px-3 py-2" />
              </div>
              <button disabled={busy} className="rounded-md bg-primary px-4 py-2 text-sm text-primary-foreground disabled:opacity-50">Create structure</button>
            </form>

            <form onSubmit={createComponent} className="grid gap-3 rounded-xl border border-border bg-card p-5">
              <h2 className="font-semibold">Salary component</h2>
              <div className="grid grid-cols-2 gap-3">
                <input required placeholder="Code" value={componentCode} onChange={(event) => setComponentCode(event.target.value)} className="rounded-md border px-3 py-2" />
                <input required placeholder="Name" value={componentName} onChange={(event) => setComponentName(event.target.value)} className="rounded-md border px-3 py-2" />
                <select value={componentType} onChange={(event) => setComponentType(event.target.value as 'EARNING' | 'DEDUCTION')} className="rounded-md border px-3 py-2"><option value="EARNING">Earning</option><option value="DEDUCTION">Deduction</option></select>
                <select value={componentCalculation} onChange={(event) => setComponentCalculation(event.target.value as 'FIXED' | 'PERCENT_OF_BASE')} className="rounded-md border px-3 py-2"><option value="FIXED">Fixed monthly amount</option><option value="PERCENT_OF_BASE">Percent of base</option></select>
              </div>
              <input required type="number" min="0" step="0.0001" placeholder="Default amount / percent" value={componentAmount} onChange={(event) => setComponentAmount(event.target.value)} className="rounded-md border px-3 py-2" />
              <button disabled={busy} className="rounded-md bg-primary px-4 py-2 text-sm text-primary-foreground disabled:opacity-50">Create component</button>
            </form>

            <form onSubmit={attachComponent} className="grid gap-3 rounded-xl border border-border bg-card p-5">
              <h2 className="font-semibold">Add component to structure</h2>
              <select required value={attachStructureId} onChange={(event) => setAttachStructureId(event.target.value)} className="rounded-md border px-3 py-2"><option value="">Select structure</option>{structures.map((item) => <option key={item.id} value={item.id}>{item.name} ({currencyLabel(item.currency)})</option>)}</select>
              <select required value={attachComponentId} onChange={(event) => setAttachComponentId(event.target.value)} className="rounded-md border px-3 py-2"><option value="">Select component</option>{components.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.type}</option>)}</select>
              <input required type="number" min="0" step="0.0001" placeholder="Amount / percent" value={attachAmount} onChange={(event) => setAttachAmount(event.target.value)} className="rounded-md border px-3 py-2" />
              <button disabled={busy} className="rounded-md border px-4 py-2 text-sm disabled:opacity-50">Add component</button>
            </form>

            <form onSubmit={assignStructure} className="grid gap-3 rounded-xl border border-border bg-card p-5">
              <h2 className="font-semibold">Assign salary structure</h2>
              <select required value={assignmentEmployeeId} onChange={(event) => setAssignmentEmployeeId(event.target.value)} className="rounded-md border px-3 py-2"><option value="">Select employee</option>{employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.employeeId} · {employee.user.firstName} {employee.user.lastName}</option>)}</select>
              <select required value={assignmentStructureId} onChange={(event) => setAssignmentStructureId(event.target.value)} className="rounded-md border px-3 py-2"><option value="">Select structure</option>{structures.map((item) => <option key={item.id} value={item.id}>{item.name} ({currencyLabel(item.currency)})</option>)}</select>
              <input required type="date" value={assignmentStart} onChange={(event) => setAssignmentStart(event.target.value)} className="rounded-md border px-3 py-2" />
              <button disabled={busy} className="rounded-md border px-4 py-2 text-sm disabled:opacity-50">Assign structure</button>
            </form>
          </section>}

          {permissions.includes('payroll.manage.salary') && (
            <section className="overflow-hidden rounded-xl border border-border bg-card">
              <h2 className="border-b border-border p-5 font-semibold">Salary assignments</h2>
              {assignments.length === 0 ? <p className="p-5 text-sm text-muted-foreground">No salary assignments found.</p> : (
                <ul className="divide-y divide-border">
                  {assignments.map((assignment) => (
                    <li key={assignment.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <p className="font-medium">{assignment.employeeProfile.employeeId} · {assignment.employeeProfile.user.firstName} {assignment.employeeProfile.user.lastName}</p>
                        <p className="text-sm text-muted-foreground">{assignment.salaryStructure.name} ({assignment.salaryStructure.currency}) · from {formatPayrollDate(assignment.effectiveFrom)}{assignment.effectiveTo ? ` to ${formatPayrollDate(assignment.effectiveTo)}` : ' · active'}</p>
                      </div>
                      {!assignment.effectiveTo && <button type="button" disabled={busy} onClick={() => openEndAssignment(assignment)} className="rounded-md border px-3 py-1.5 text-sm disabled:opacity-50">End assignment</button>}
                    </li>
                  ))}
                </ul>
              )}
              {ledgerRecordId && <div className="grid gap-5 border-t border-border p-5 xl:grid-cols-2">
                <section className="space-y-3"><div><h3 className="font-semibold">Payment ledger</h3><p className="text-sm text-muted-foreground">Recording payment details does not transfer money.</p></div>
                  {ledgerLoading ? <div aria-busy="true" aria-label="Payment history" className="space-y-2 rounded-lg bg-muted/50 p-3"><Skeleton className="h-4 w-40" /><Skeleton className="h-4 w-64 max-w-full" /></div> : paymentBalance && <p role="status" className="rounded-lg bg-muted/50 p-3 text-sm">{paymentBalance.status.replaceAll('_', ' ')} · paid {formatCurrency(paymentBalance.paidAmount, paymentBalance.currency)} · outstanding {formatCurrency(paymentBalance.outstandingAmount, paymentBalance.currency)}</p>}
                  {isOrganizationAdmin && permissions.includes('payroll.finalize') && paymentBalance && Number(paymentBalance.outstandingAmount) > 0 && <form onSubmit={recordPayment} className="grid gap-2 rounded-lg border border-border p-3"><h4 className="text-sm font-semibold">Record a payment</h4><input required min="0.01" step="0.01" type="number" value={paymentAmount} onChange={(event) => setPaymentAmount(event.target.value)} placeholder="Amount" className="rounded-md border px-3 py-2 text-sm"/><div className="grid gap-2 sm:grid-cols-2"><input required type="date" value={paymentDate} onChange={(event) => setPaymentDate(event.target.value)} className="rounded-md border px-3 py-2 text-sm"/><select value={paymentMethod} onChange={(event) => setPaymentMethod(event.target.value as typeof paymentMethod)} className="rounded-md border px-3 py-2 text-sm"><option value="BANK_TRANSFER">Bank transfer recorded</option><option value="CASH">Cash</option><option value="CHEQUE">Cheque</option><option value="OTHER">Other</option></select></div><input value={paymentReference} onChange={(event) => setPaymentReference(event.target.value)} placeholder="Reference number (optional)" className="rounded-md border px-3 py-2 text-sm"/><button disabled={busy} className="justify-self-start rounded-md bg-primary px-3 py-2 text-sm text-primary-foreground">Save payment record</button></form>}
                  <ul className="divide-y divide-border rounded-lg border border-border">{paymentHistory.map((payment) => <li key={payment.id} className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm"><span>{formatCurrency(payment.amount, payment.currency)} · {payment.paymentDate.slice(0, 10)} · {payment.method.replaceAll('_', ' ')} · {payment.status}{payment.referenceNumber ? ` · ${payment.referenceNumber}` : ''}{payment.reversalReason ? ` · ${payment.reversalReason}` : ''}</span>{payment.status === 'RECORDED' && isOrganizationAdmin && permissions.includes('payroll.finalize') && <button type="button" disabled={busy} onClick={() => { setReversingPaymentId(payment.id); setPaymentReversalReason(String()); setError(String()); }} className="rounded border px-2 py-1 text-xs">Reverse</button>}</li>)}</ul>
                </section>
                <section className="space-y-3"><h3 className="font-semibold">Finalized payroll adjustments</h3>
                  {permissions.includes('payroll.calculate') && <form onSubmit={requestAdjustment} className="grid gap-2 rounded-lg border border-border p-3"><input required step="0.01" type="number" value={adjustmentAmount} onChange={(event) => setAdjustmentAmount(event.target.value)} placeholder="Positive or negative amount" className="rounded-md border px-3 py-2 text-sm"/><input required minLength={3} value={adjustmentReason} onChange={(event) => setAdjustmentReason(event.target.value)} placeholder="Reason" className="rounded-md border px-3 py-2 text-sm"/><textarea required value={adjustmentDetails} onChange={(event) => setAdjustmentDetails(event.target.value)} placeholder="Supporting details" className="rounded-md border px-3 py-2 text-sm"/><button disabled={busy} className="justify-self-start rounded-md bg-primary px-3 py-2 text-sm text-primary-foreground">Request adjustment</button></form>}
                  <label className="grid gap-1 text-sm">Approval / rejection reason<input value={adjustmentReviewReason} onChange={(event) => setAdjustmentReviewReason(event.target.value)} minLength={3} className="rounded-md border px-3 py-2"/></label>
                  <ul className="divide-y divide-border rounded-lg border border-border">{adjustmentHistory.map((adjustment) => <li key={adjustment.id} className="space-y-2 p-3 text-sm"><div className="flex flex-wrap justify-between gap-2"><strong>{formatCurrency(adjustment.amount, adjustment.currency)} · {adjustment.status}</strong><span>{adjustment.reason}</span></div><p className="text-xs text-muted-foreground">{adjustment.supportingDetails}{adjustment.reviewReason ? ` · Review: ${adjustment.reviewReason}` : ''}</p>{adjustment.status === 'PENDING' && isOrganizationAdmin && permissions.includes('payroll.approve') && <div className="flex gap-2"><button disabled={busy} onClick={() => void reviewAdjustment(adjustment.id, true)} className="rounded border px-2 py-1 text-xs">Approve and apply</button><button disabled={busy} onClick={() => void reviewAdjustment(adjustment.id, false)} className="rounded border px-2 py-1 text-xs">Reject</button></div>}</li>)}</ul>
                </section>
              </div>}
            </section>
          )}

          {permissions.includes('payroll.manage.periods') && <form onSubmit={createPeriod} className="flex flex-col gap-3 rounded-xl border border-border bg-card p-5 sm:flex-row sm:items-end">
            <label className="grid gap-1 text-sm">Create monthly payroll period
              <input required type="month" value={periodMonth} onChange={(event) => setPeriodMonth(event.target.value)} className="rounded-md border px-3 py-2" />
            </label>
            <button disabled={busy || !periodMonth} className="rounded-md bg-primary px-4 py-2 text-sm text-primary-foreground disabled:opacity-50">Create draft period</button>
          </form>}

          {bulkReport && <p role="status" className="rounded-lg border border-success/30 bg-success/5 p-3 text-sm text-success">{bulkReport}</p>}
          <section className="overflow-hidden rounded-xl border border-border bg-card">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-5">
              <div><h2 className="font-semibold">Payroll history</h2><p className="mt-1 text-xs text-muted-foreground">{visiblePeriods.length} of {periods.length} periods</p></div>
              <div className="grid w-full gap-2 sm:w-auto sm:grid-cols-2">
                <label><span className="sr-only">Search payroll periods</span><input value={periodSearch} onChange={(event) => setPeriodSearch(event.target.value)} placeholder="Search period or status" className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm" /></label>
                <label><span className="sr-only">Filter payroll periods by status</span><select value={periodStatusFilter} onChange={(event) => setPeriodStatusFilter(event.target.value)} className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm"><option value="ALL">All statuses</option>{['DRAFT', 'CALCULATED', 'REVIEWED', 'PENDING_APPROVAL', 'APPROVED', 'FINALIZED'].map((status) => <option key={status} value={status}>{status}</option>)}</select></label>
              </div>
            </div>
            {periods.length === 0 ? <p className="p-5 text-sm text-muted-foreground">{periodsLoaded ? "No payroll periods created." : "Payroll periods unavailable."}</p> : visiblePeriods.length === 0 ? <p className="p-5 text-sm text-muted-foreground">No periods match these filters.</p> : (
              <ul className="divide-y divide-border">
                {visiblePeriods.map((period) => (
                  <li key={period.id} className="flex flex-col gap-3 p-5 xl:flex-row xl:items-center xl:justify-between">
                    <div>
                      <p className="font-medium">{formatPayrollDate(period.startDate)} – {formatPayrollDate(period.endDate)}</p>
                      <p className="text-sm text-muted-foreground">{period.status} · {period._count.records} payroll records</p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {(period.status === 'DRAFT' || period.status === 'CALCULATED') && permissions.includes('payroll.calculate') ? <button disabled={busy || !canCalculateCurrentPreview || period.startDate.slice(0, 7) !== periodMonth || payrollSelection !== null || selectedPayrollEmployeeIds.length !== eligiblePayrollEmployees.length} onClick={() => void periodAction(period.id, 'calculate')} title="Preview all eligible employees for this period with no blockers before calculation." className="rounded-md border px-3 py-1.5 text-sm disabled:opacity-50">Calculate</button> : null}
                      {period.status === 'CALCULATED' && permissions.includes('payroll.review') ? <button disabled={busy} onClick={() => void periodAction(period.id, 'review')} className="rounded-md border px-3 py-1.5 text-sm">Mark reviewed</button> : null}
                      {period.status === 'REVIEWED' && permissions.includes('payroll.review') ? <button disabled={busy} onClick={() => void periodAction(period.id, 'submit-approval')} className="rounded-md border px-3 py-1.5 text-sm">Submit for approval</button> : null}
                      {period.status === 'PENDING_APPROVAL' && isOrganizationAdmin && permissions.includes('payroll.approve') ? <button disabled={busy} onClick={() => void periodAction(period.id, 'approve')} className="rounded-md border px-3 py-1.5 text-sm">Approve</button> : null}
                      {period.status === 'APPROVED' && isOrganizationAdmin && permissions.includes('payroll.finalize') ? <button disabled={busy} onClick={() => void periodAction(period.id, 'finalize')} className="rounded-md border px-3 py-1.5 text-sm">Finalize</button> : null}
                      {period.status !== 'DRAFT' && <button onClick={() => void showRecords(period.id)} className="rounded-md border px-3 py-1.5 text-sm">View payroll report</button>}
                      {period.status === 'FINALIZED' && <button onClick={() => void downloadBulkPayslips(period.id).catch((reason) => setError(reason instanceof Error ? reason.message : 'Bulk payslip generation failed.'))} className="rounded-md border px-3 py-1.5 text-sm">Download all payslips</button>}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {selectedPeriodId && (
            <section className="overflow-hidden rounded-xl border border-border bg-card">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-5">
                <div><h2 className="font-semibold">Payroll records</h2><p className="mt-1 text-xs text-muted-foreground">Actual calculated records for the selected period.</p></div>
                <div className="flex flex-wrap gap-2"><label><span className="sr-only">Search payroll records by employee</span><input value={recordSearch} onChange={(event) => setRecordSearch(event.target.value)} placeholder="Search employee or ID" className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm sm:w-64" /></label><label><span className="sr-only">Filter by payment status</span><select value={paymentStatusFilter} onChange={(event) => setPaymentStatusFilter(event.target.value)} className="h-10 rounded-lg border border-border bg-background px-3 text-sm"><option value="ALL">All payment statuses</option><option value="UNPAID">Unpaid</option><option value="PARTIALLY_PAID">Partially paid</option><option value="PAID">Paid</option></select></label></div>
              </div>
              <div className="grid gap-3 border-b border-border p-4 sm:grid-cols-3">
                <div className="rounded-xl bg-muted/40 p-3"><p className="text-xs text-muted-foreground">Matching employees</p><p className="mt-1 text-lg font-semibold">{recordSummary.employeeCount}</p></div>
                <div className="rounded-xl bg-muted/40 p-3"><p className="text-xs text-muted-foreground">Matching payroll records</p><p className="mt-1 text-lg font-semibold">{visiblePayrollRecords.length}</p></div>
                <div className="rounded-xl bg-muted/40 p-3"><p className="text-xs text-muted-foreground">Recorded unpaid days</p><p className="mt-1 text-lg font-semibold">{recordSummary.unpaidDays.toLocaleString(undefined, { maximumFractionDigits: 2 })}</p></div>
              </div>
              {periodPaymentReport && <div className="flex flex-wrap gap-x-6 gap-y-2 border-b border-border px-4 pb-4 text-sm"><p><strong>Payment lifecycle</strong> · {periodPaymentReport.period?.paymentStatus?.replaceAll('_', ' ') ?? 'NOT INITIATED'}</p>{periodPaymentReport.totalsByCurrency.map((total) => <p key={total.currency}><strong>{total.currency} payment totals</strong> · adjusted {formatCurrency(total.adjustedAmount, total.currency)} · paid {formatCurrency(total.paidAmount, total.currency)} · outstanding {formatCurrency(total.outstandingAmount, total.currency)}</p>)}</div>}
              <details className="border-b border-border px-4 py-3"><summary className="cursor-pointer text-sm font-medium">Approval and lifecycle history ({periodHistory.length})</summary>{periodHistory.length ? <ol className="mt-2 space-y-2 text-xs text-muted-foreground">{periodHistory.map((event, index) => <li key={`${event.action}-${event.createdAt}-${index}`}>{new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: organizationTimeZone }).format(new Date(event.createdAt))} · {event.action.replace('payroll.period.', '').replaceAll('_', ' ')} · {event.user ? `${event.user.firstName} ${event.user.lastName}` : 'System'}</li>)}</ol> : <p className="mt-2 text-xs text-muted-foreground">No lifecycle events are recorded for this period.</p>}</details>
              {recordsLoading ? <div aria-busy="true" aria-label="Payroll records" className="space-y-3 p-5">{Array.from({ length: 6 }, (_, index) => <Skeleton key={index} className="h-10 w-full" />)}</div> : periodRecords.length === 0 ? <p className="p-5 text-sm text-muted-foreground">No records for this period.</p> : visiblePayrollRecords.length === 0 ? <p className="p-5 text-sm text-muted-foreground">No employees match this search.</p> : (
                <div className="overflow-x-auto">
                  <table className="min-w-[760px] w-full text-left text-sm">
                    <thead className="bg-muted/50 text-muted-foreground"><tr><th className="p-3">Employee</th><th className="p-3">Gross</th><th className="p-3">Deductions</th><th className="p-3">Net</th><th className="p-3">Unpaid days</th><th className="p-3">Actions</th></tr></thead>
                    <tbody className="divide-y divide-border">{visiblePayrollRecords.map((record) => <tr key={record.id} className="hover:bg-muted/30"><td className="p-3"><span className="font-medium">{record.employeeProfile?.employeeId} · {record.employeeProfile?.user.firstName} {record.employeeProfile?.user.lastName}</span>{record.calculationDetails?.attendanceDeduction && record.calculationDetails.attendanceDeduction.days > 0 && <p className="mt-1 text-xs text-warning">Attendance base-pay reduction: {formatCurrency(record.calculationDetails.attendanceDeduction.basePayReduction, record.currency)} ({record.calculationDetails.attendanceDeduction.days} days; included in base-pay proration)</p>}{Boolean(record.calculationDetails?.attendanceEvents?.length) && <details className="mt-2"><summary className="cursor-pointer text-xs text-primary">Attendance review ({record.calculationDetails?.attendanceEvents?.length})</summary><ul className="mt-2 space-y-1 text-xs text-muted-foreground">{record.calculationDetails?.attendanceEvents?.map((event) => <li key={`${event.date}-${event.status}`}>{event.date} · {event.status.replaceAll('_', ' ')} · {event.deductionApplied ? `${event.deductionDays} deduction days applied` : event.payrollReview ? 'flagged for payroll review' : 'no attendance deduction'} · {event.lateMinutes} late minutes</li>)}</ul></details>}{Boolean(record.calculationDetails?.attendanceReconciliation?.days?.length) && <details className="mt-2"><summary className="cursor-pointer text-xs text-primary">Source calculation through {record.calculationDetails?.attendanceReconciliation?.payrollCutoffDate} ({record.calculationDetails?.attendanceReconciliation?.days?.length} days)</summary><ul className="mt-2 max-h-64 space-y-1 overflow-y-auto text-xs text-muted-foreground">{record.calculationDetails?.attendanceReconciliation?.days?.map((day) => <li key={day.date}>{day.date} · {day.classification} · {day.attendanceRecord ? `attendance ${day.attendanceRecord.id} (${day.attendanceRecord.source}/${day.attendanceRecord.status})` : 'no attendance record'}{day.leaveApplication ? ` · leave ${day.leaveApplication.id} (${day.leaveApplication.paid ? 'paid' : 'unpaid'}, ${day.leaveApplication.countedDays} days)` : ''}{day.holidayRecords.length ? ` · holiday ${day.holidayRecords.map((holiday) => holiday.id).join(', ')}` : ''} · schedule {day.scheduleSource} [days {day.workdays.join(', ')}] · attendance deduction {day.attendanceDeductionDays} · unpaid leave deduction {day.unpaidLeaveDeductionDays} · total deduction {day.deductionDays}</li>)}</ul></details>}</td><td className="p-3">{formatCurrency(record.grossEarnings, record.currency)}</td><td className="p-3">{formatCurrency(record.totalDeductions, record.currency)}</td><td className="p-3 font-medium">{formatCurrency(record.netPay, record.currency)}</td><td className="p-3">{record.unpaidDays}</td><td className="p-3"><div className="flex flex-wrap gap-2">{periods.find((period) => period.id === selectedPeriodId)?.status === 'FINALIZED' && <><button type="button" onClick={() => void downloadPayslip(record.id).catch((reason) => setError(reason instanceof Error ? reason.message : 'Payslip download failed.'))} className="rounded-md border border-border px-2 py-1 text-xs hover:bg-muted">Download PDF</button><button type="button" onClick={() => void loadRecordLedger(record.id)} className="rounded-md border border-border px-2 py-1 text-xs hover:bg-muted">Payment / adjustment history</button></>}</div></td></tr>)}</tbody>
                  </table>
                </div>
              )}
            </section>
          )}
          <p className="text-xs text-muted-foreground">Calculations use monthly calendar-day proration, approved unpaid leave and recorded ABSENT/HALF_DAY attendance. Deductions are only those configured in salary structures; statutory tax rules are not inferred.</p>
          </div>}
        </>
      ) : accessMode === 'denied' ? (
        <section className="rounded-xl border border-warning/30 bg-warning/5 p-5 text-sm text-foreground">
          Payroll access is restricted. Employee payslips are available only to the employee and users with payroll viewing permission.
        </section>
      ) : null}
      {salaryModalOpen && permissions.includes('payroll.manage.salary') && (
        <div role="dialog" aria-modal="true" aria-labelledby="salary-modal-title" className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto overscroll-contain bg-black/60 px-4 py-4 sm:items-center">
          <form onSubmit={(event) => {
            event.preventDefault();
            void submitRequest('/payroll/salary-assignments', 'POST', {
              employeeProfileId: assignmentEmployeeId,
              salaryStructureId: assignmentStructureId,
              effectiveFrom: assignmentStart,
            }, () => {
              setAssignmentEmployeeId('');
              setAssignmentStructureId('');
              setAssignmentStart(localDateInputValue());
              setSalaryModalOpen(false);
            });
          }} className={`my-auto max-h-[calc(100dvh_-_2rem)] w-full min-w-0 max-w-lg overflow-y-auto overscroll-contain rounded-2xl border border-border bg-card p-5 shadow-xl`}>
            <div className="flex items-start justify-between gap-3">
              <div><p className="text-xs font-semibold uppercase tracking-widest text-primary">Salary setup</p><h2 id="salary-modal-title" className="mt-1 text-lg font-semibold">Add employee salary</h2></div>
              <button type="button" aria-label="Close salary dialog" onClick={() => setSalaryModalOpen(false)} className="rounded-lg p-2 text-muted-foreground hover:bg-muted">×</button>
            </div>
            <div className="mt-5 grid gap-3 sm:grid-cols-2">
              <label className="text-sm">Employee
                <select required value={assignmentEmployeeId} onChange={(event) => setAssignmentEmployeeId(event.target.value)} className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3 text-sm">
                  <option value="">Select employee</option>{employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.employeeId} · {employee.user.firstName} {employee.user.lastName}</option>)}
                </select>
              </label>
              <label className="text-sm">Salary structure
                <select required value={assignmentStructureId} onChange={(event) => setAssignmentStructureId(event.target.value)} className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3 text-sm">
                  <option value="">Select structure</option>{structures.map((item) => <option key={item.id} value={item.id}>{item.name} ({currencyLabel(item.currency)})</option>)}
                </select>
              </label>
              <label className="text-sm sm:col-span-2">Effective from
                <input required type="date" value={assignmentStart} onChange={(event) => setAssignmentStart(event.target.value)} className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3 text-sm" />
              </label>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setSalaryModalOpen(false)} className="h-10 rounded-lg border border-border px-4 text-sm">Cancel</button>
              <button type="submit" disabled={busy} className="h-10 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-50">Assign salary</button>
            </div>
          </form>
        </div>
      )}
      {salaryDetailEmployeeId && <div role="dialog" aria-modal="true" aria-labelledby="salary-detail-title" className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto overscroll-contain bg-black/60 px-4 py-4 sm:items-center" onMouseDown={(event) => { if (event.target === event.currentTarget) { setSalaryDetailEmployeeId(''); setSalaryDetail(null); } }}>
        <section className="max-h-[calc(100dvh_-_2rem)] w-full min-w-0 max-w-3xl overflow-y-auto overscroll-contain rounded-xl border border-border bg-card shadow-2xl">
          <header className="flex items-center justify-between border-b border-border px-6 py-4"><div><p className="text-xs text-muted-foreground">Payroll / Employee Salary</p><h2 id="salary-detail-title" className="mt-1 text-xl font-semibold">Employee Salary Details</h2></div><button type="button" aria-label="Close salary details" onClick={() => { setSalaryDetailEmployeeId(''); setSalaryDetail(null); }} className="rounded-md border border-border px-3 py-1">Close</button></header>
          {salaryDetailLoading ? <div aria-busy="true" aria-label="Salary details" className="space-y-4 p-6"><Skeleton className="h-6 w-48" /><Skeleton className="h-24 w-full" /><Skeleton className="h-40 w-full" /></div> : salaryDetail ? (() => { const employee = employees.find((item) => item.id === salaryDetailEmployeeId); const assignment = salaryDetail.assignments[0]; return <div className="space-y-5 p-6">
            <div className="flex items-center gap-4">{employee?.user.avatarUrl ? <PrivateImage src={resolveAvatarUrl(employee.user.avatarUrl) ?? ''} alt="" className="h-14 w-14 rounded-full object-cover"/> : <div className="grid h-14 w-14 place-items-center rounded-full bg-primary/10 font-semibold text-primary">{employee?.user.firstName?.[0]}{employee?.user.lastName?.[0]}</div>}<div><h3 className="text-lg font-semibold">{employee?.user.firstName} {employee?.user.lastName}</h3><p className="text-sm text-muted-foreground">{employee?.employeeId} - {employee?.designation?.name ?? '?'} - {employee?.department?.name ?? '?'}</p><p className="text-xs text-muted-foreground">Joined {employee?.hireDate ? formatPayrollDate(employee.hireDate) : '?'}</p></div></div>
            {assignment ? <><div className="rounded-lg border border-border p-4"><div className="flex justify-between"><div><h3 className="font-semibold">{assignment.salaryStructure.name}</h3><p className="text-sm text-muted-foreground">Effective {formatPayrollDate(assignment.effectiveFrom)}</p></div><span className="text-sm font-semibold">{formatCurrency(assignment.salaryStructure.monthlyBaseSalary, assignment.salaryStructure.currency)} / month</span></div><div className="mt-4 divide-y divide-border border-t border-border">{assignment.salaryStructure.components?.map((component, index) => <div key={`${component.salaryComponent.code}-${index}`} className="flex justify-between py-3 text-sm"><span>{component.salaryComponent.name} <span className="text-xs text-muted-foreground">({component.salaryComponent.type.toLowerCase()})</span></span><span>{formatCurrency(component.amount, assignment.salaryStructure.currency)}</span></div>)}</div></div>
              <div><h3 className="font-semibold">Salary history</h3>{salaryDetail.latestFinalizedPayroll ? <p className="mt-2 rounded-lg bg-muted/40 p-3 text-sm">Latest finalized net pay: {formatCurrency(salaryDetail.latestFinalizedPayroll.netPay, salaryDetail.latestFinalizedPayroll.currency)}</p> : <p className="mt-2 text-sm text-muted-foreground">No finalized payroll history is available.</p>}</div>
              {permissions.includes('payroll.manage.salary') && <div className="flex justify-end"><button type="button" onClick={() => { setAssignmentEmployeeId(salaryDetailEmployeeId); setSalaryDetailEmployeeId(''); setSalaryDetail(null); setSalaryModalOpen(true); }} className="rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground">Change salary structure</button></div>}</> : <p className="rounded-lg bg-muted/40 p-4 text-sm text-muted-foreground">No salary structure is assigned to this employee.</p>}
          </div>; })() : <p className="p-6 text-sm text-muted-foreground">Salary details unavailable.</p>}
        </section>
      </div>}
      {salaryConflict && <div className="fixed inset-0 z-[60] flex items-center justify-center overflow-y-auto bg-black/60 p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) closeSalaryConflict(); }}><section ref={salaryConflictDialogRef} tabIndex={-1} onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); closeSalaryConflict(); } else if (event.key === 'Tab') { event.preventDefault(); salaryConflictCloseRef.current?.focus(); } }} role="alertdialog" aria-modal="true" aria-labelledby="salary-overlap-title" aria-describedby="salary-overlap-description" className="my-auto w-full max-w-lg space-y-4 rounded-xl border border-border bg-card p-5 shadow-2xl"><div><p className="text-xs font-semibold uppercase tracking-widest text-amber-700">Date conflict</p><h2 id="salary-overlap-title" className="mt-1 text-lg font-semibold">Salary assignment overlaps</h2><p id="salary-overlap-description" className="mt-2 text-sm text-muted-foreground">This employee already has a salary assignment during the effective period you selected. No new assignment was saved.</p></div><dl className="grid gap-2 rounded-lg border border-border bg-muted/30 p-3 text-sm sm:grid-cols-2"><div><dt className="text-xs text-muted-foreground">Existing structure</dt><dd className="font-medium">{salaryConflict.salaryStructureName ?? 'Salary structure details unavailable'}</dd></div><div><dt className="text-xs text-muted-foreground">Existing dates</dt><dd className="font-medium">{salaryConflict.effectiveFrom ? formatPayrollDate(salaryConflict.effectiveFrom) : 'Start unavailable'} – {salaryConflict.effectiveTo ? formatPayrollDate(salaryConflict.effectiveTo) : 'Open-ended'}</dd></div>{salaryConflict.id && <div className="sm:col-span-2"><dt className="text-xs text-muted-foreground">Assignment reference</dt><dd className="font-mono text-xs">{salaryConflict.id}</dd></div>}</dl><p className="text-sm text-muted-foreground">Choose a start date after the existing assignment ends, or end the existing assignment on the day before the replacement starts. Adjacent date ranges are allowed.</p><div className="flex justify-end"><button ref={salaryConflictCloseRef} type="button" onClick={closeSalaryConflict} className="rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground">Review dates</button></div></section></div>}
      {reversingPaymentId && <div role="dialog" aria-modal="true" aria-labelledby="reverse-payment-title" className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"><form onSubmit={reversePayment} className="w-full max-w-md space-y-4 rounded-xl border border-border bg-card p-5 shadow-xl"><div><h2 id="reverse-payment-title" className="text-lg font-semibold">Reverse payment record</h2><p className="mt-1 text-sm text-muted-foreground">This corrects the payment ledger only. It does not initiate or reverse a bank transfer.</p></div><label className="grid gap-1 text-sm font-medium">Reason<textarea required minLength={3} maxLength={500} value={paymentReversalReason} onChange={(event) => setPaymentReversalReason(event.target.value)} className="min-h-24 rounded-md border border-border bg-background px-3 py-2"/></label>{error && <p role="alert" className="text-sm text-danger">{error}</p>}<div className="flex justify-end gap-2"><button type="button" disabled={busy} onClick={() => { setReversingPaymentId(String()); setError(String()); }} className="rounded-md border border-border px-3 py-2 text-sm disabled:opacity-50">Cancel</button><button type="submit" disabled={busy || paymentReversalReason.trim().length < 3} className="rounded-md bg-danger px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy ? 'Saving…' : 'Reverse payment record'}</button></div></form></div>}      {endingAssignment && <div role="dialog" aria-modal="true" aria-labelledby="end-assignment-title" className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"><form onSubmit={endAssignment} className="w-full max-w-md space-y-4 rounded-xl border border-border bg-card p-5 shadow-xl"><div><h2 id="end-assignment-title" className="text-lg font-semibold">End salary assignment</h2><p className="mt-1 text-sm text-muted-foreground">{endingAssignment.employeeProfile.employeeId} · {endingAssignment.employeeProfile.user.firstName} {endingAssignment.employeeProfile.user.lastName}</p><p className="text-xs text-muted-foreground">The selected date remains part of this assignment.</p></div><label className="grid gap-1 text-sm font-medium">Last effective date<input required type="date" min={endingAssignment.effectiveFrom.slice(0, 10)} value={assignmentEndDate} onChange={(event) => setAssignmentEndDate(event.target.value)} className="h-10 rounded-md border border-border bg-background px-3"/></label>{error && <p role="alert" className="text-sm text-danger">{error}</p>}<div className="flex justify-end gap-2"><button type="button" disabled={busy} onClick={() => { setEndingAssignment(null); setError(''); }} className="rounded-md border border-border px-3 py-2 text-sm disabled:opacity-50">Cancel</button><button type="submit" disabled={busy || !assignmentEndDate} className="rounded-md bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">{busy ? 'Saving…' : 'Save end date'}</button></div></form></div>}
      {previewRecord && <div role="dialog" aria-modal="true" aria-labelledby="payslip-title" className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/60 p-3 print:static print:block print:bg-white print:p-0"><section className="my-auto max-h-[95vh] w-full max-w-5xl overflow-y-auto rounded-xl bg-white text-slate-900 shadow-2xl print:max-h-none print:max-w-none print:overflow-visible print:rounded-none print:shadow-none"><div className="flex justify-end gap-2 border-b border-slate-200 p-3 print:hidden"><button type="button" onClick={() => void downloadPayslip(previewRecord.id).catch((reason) => setError(reason instanceof Error ? reason.message : 'Payslip download failed.'))} className="rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground">Download PDF</button><button type="button" onClick={() => window.print()} className="rounded-md border border-slate-300 px-4 py-2 text-sm">Print Payslip</button><button type="button" onClick={() => setPreviewRecord(null)} className="rounded-md border border-slate-300 px-4 py-2 text-sm">Close</button></div><div className="p-7 sm:p-10"><header className="flex items-start justify-between border-b border-slate-200 pb-5"><div className="flex items-center gap-3">{organizationProfile.companyLogoRef && <PrivateImage src="/settings/organization/logo" alt="Company logo" className="h-12 w-12 object-contain"/>}<div><h2 id="payslip-title" className="text-2xl font-bold">{organizationProfile.companyName ?? 'Organization'}</h2><p className="mt-1 whitespace-pre-line text-sm text-slate-500">{organizationProfile.companyAddress ?? ''}</p><p className="text-sm text-slate-500">{organizationProfile.companyEmail ?? ''} {organizationProfile.companyPhone ?? ''}</p></div></div><div className="text-right text-sm"><p className="font-semibold">Payslip #{previewRecord.id.slice(-8).toUpperCase()}</p><p>{new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(previewRecord.payrollPeriod.startDate))}</p><p className="mt-1 text-xs text-slate-500">{previewRecord.payrollPeriod.status} - {formatPayrollDate(previewRecord.payrollPeriod.startDate)} to {formatPayrollDate(previewRecord.payrollPeriod.endDate)}</p></div></header>
          {(() => { const employee = employees.find((item) => item.id === previewRecord.employeeProfile?.id); const earnings = previewRecord.calculationDetails?.components?.filter((item) => item.type === 'EARNING') ?? []; const deductions = previewRecord.calculationDetails?.components?.filter((item) => item.type === 'DEDUCTION') ?? []; return <><div className="grid gap-6 border-b border-slate-200 py-6 sm:grid-cols-2"><div><p className="text-xs font-semibold uppercase tracking-wider text-slate-500">From</p><p className="mt-2 font-semibold">{organizationProfile.companyName ?? 'Organization'}</p><p className="whitespace-pre-line text-sm text-slate-500">{organizationProfile.companyAddress ?? ''}</p><p className="text-sm text-slate-500">{organizationProfile.companyEmail ?? ''}</p><p className="text-sm text-slate-500">{organizationProfile.companyPhone ?? ''}</p></div><div><p className="text-xs font-semibold uppercase tracking-wider text-slate-500">To</p><p className="mt-2 font-semibold">{previewRecord.employeeProfile?.user.firstName} {previewRecord.employeeProfile?.user.lastName}</p><p className="text-sm text-slate-500">{employee?.designation?.name ?? 'Employee'} - {previewRecord.employeeProfile?.employeeId}</p><p className="text-sm text-slate-500">{employee?.user.email ?? previewRecord.employeeProfile?.user.email ?? ''}</p><p className="text-sm text-slate-500">{employee?.user.phone ?? ''}</p></div></div><h3 className="py-5 text-center text-lg font-semibold">Payslip for the selected payroll period</h3><div className="grid gap-5 md:grid-cols-2"><div className="overflow-hidden rounded-lg border border-slate-200"><h4 className="bg-slate-50 px-4 py-3 font-semibold">Earnings</h4>{earnings.map((item, index) => <div key={`${item.code}-${index}`} className="flex justify-between border-t border-slate-200 px-4 py-3 text-sm"><span>{item.code}</span><span>{formatCurrency(item.amount, previewRecord.currency)}</span></div>)}<div className="flex justify-between border-t border-slate-200 px-4 py-3 font-semibold"><span>Total Earnings</span><span>{formatCurrency(previewRecord.grossEarnings, previewRecord.currency)}</span></div></div><div className="overflow-hidden rounded-lg border border-slate-200"><h4 className="bg-slate-50 px-4 py-3 font-semibold">Deductions</h4>{deductions.map((item, index) => <div key={`${item.code}-${index}`} className="flex justify-between border-t border-slate-200 px-4 py-3 text-sm"><span>{item.code}</span><span>{formatCurrency(item.amount, previewRecord.currency)}</span></div>)}<div className="flex justify-between border-t border-slate-200 px-4 py-3 font-semibold"><span>Total Deductions</span><span>{formatCurrency(previewRecord.totalDeductions, previewRecord.currency)}</span></div></div></div><div className="mt-6 flex flex-wrap justify-between gap-3 rounded-lg bg-slate-50 p-4"><span>Total earnings: <strong>{formatCurrency(previewRecord.grossEarnings, previewRecord.currency)}</strong></span><span>Total deductions: <strong>{formatCurrency(previewRecord.totalDeductions, previewRecord.currency)}</strong></span><span>Net payable: <strong>{formatCurrency(previewRecord.netPay, previewRecord.currency)}</strong></span></div></>; })()}</div></section></div>}
    </main>
  );
}
