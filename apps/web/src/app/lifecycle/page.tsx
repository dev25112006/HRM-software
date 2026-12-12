"use client";

import Link from "next/link";
import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  Briefcase,
  Calendar,
  CheckCircle2,
  AlertCircle,
  ClipboardList,
  RefreshCw,
  Search,
  Users,
} from "lucide-react";
import { useAuth } from "@/lib/use-auth";
import { localDateInputValue } from "@/lib/date-input";
import {
  LifecycleCase,
  LifecycleDashboard,
  LifecycleEmployeeOption,
  LifecycleTask,
  LifecycleTemplate,
  lifecycleApi,
  lifecycleDate,
  lifecycleStatusLabel,
} from "@/lib/employee-lifecycle";

const input =
  "h-10 w-full rounded-lg border border-border bg-background px-3 text-sm";
const card = "rounded-2xl border border-border bg-card p-5 shadow-sm";
type LifecycleTab = "overview" | "onboarding" | "offboarding" | "templates" | "reports";

export default function EmployeeLifecyclePage() {
  const { user, loading: authLoading } = useAuth();
  const canManage = Boolean(
    user?.permissions.some((permission) =>
      [
        "lifecycle.view",
        "lifecycle.manage",
        "lifecycle.tasks.manage",
        "lifecycle.offboarding.initiate",
        "lifecycle.approve.manager",
        "lifecycle.approve.hr",
      ].includes(permission),
    ),
  );
  const canViewWorkflowData = Boolean(
    user?.permissions.some((permission) =>
      [
        "lifecycle.view",
        "lifecycle.manage",
        "lifecycle.tasks.manage",
        "lifecycle.offboarding.initiate",
        "lifecycle.approve.manager",
        "lifecycle.approve.hr",
      ].includes(permission),
    ),
  );
  const isEmployee =
    !canManage && Boolean(user?.permissions.includes("lifecycle.self"));
  const [cases, setCases] = useState<LifecycleCase[]>([]);
  const [dashboard, setDashboard] = useState<LifecycleDashboard | null>(null);
  const [employees, setEmployees] = useState<LifecycleEmployeeOption[]>([]);
  const [templates, setTemplates] = useState<LifecycleTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [type, setType] = useState("ALL");
  const [status, setStatus] = useState("ALL");
  const [search, setSearch] = useState("");
  const [activeTab, setActiveTab] = useState<LifecycleTab>("overview");
  const [employeeProfileId, setEmployeeProfileId] = useState("");
  const [caseType, setCaseType] = useState<"ONBOARDING" | "OFFBOARDING">(
    "ONBOARDING",
  );
  const [effectiveDate, setEffectiveDate] = useState(localDateInputValue());
  const [reason, setReason] = useState("");
  const [separationType, setSeparationType] = useState("RESIGNATION");
  const [templateId, setTemplateId] = useState("");
  const [resignationDate, setResignationDate] = useState(localDateInputValue());
  const [resignationReason, setResignationReason] = useState("");

  const load = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError("");
    try {
      if (isEmployee) {
        setCases(await lifecycleApi<LifecycleCase[]>("/lifecycle/me"));
      } else if (canViewWorkflowData) {
        const params = new URLSearchParams({ page: "1", limit: "50" });
        if (type !== "ALL") params.set("type", type);
        if (status !== "ALL") params.set("status", status);
        if (search.trim()) params.set("search", search.trim());
        const [stats, result] = await Promise.all([
          lifecycleApi<LifecycleDashboard>("/lifecycle/dashboard"),
          lifecycleApi<{ items: LifecycleCase[] }>(
            `/lifecycle/cases?${params.toString()}`,
          ),
        ]);
        setDashboard(stats);
        setCases(result.items);
        if (
          user.permissions.includes("lifecycle.manage") ||
          user.permissions.includes("lifecycle.templates.manage")
        ) {
          const [staff, workflowTemplates] = await Promise.all([
            user.permissions.includes("lifecycle.manage")
              ? lifecycleApi<LifecycleEmployeeOption[]>("/lifecycle/employees/options")
              : Promise.resolve([]),
            lifecycleApi<LifecycleTemplate[]>("/lifecycle/templates"),
          ]);
          setEmployees(staff);
          setTemplates(workflowTemplates);
        }
      } else if (user.permissions.includes("lifecycle.templates.manage")) {
        setCases([]);
        setDashboard(null);
        setTemplates(await lifecycleApi<LifecycleTemplate[]>("/lifecycle/templates"));
      }
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Lifecycle information could not be loaded.",
      );
    } finally {
      setLoading(false);
    }
  }, [canViewWorkflowData, isEmployee, search, status, type, user]);

  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (!canViewWorkflowData && !isEmployee && user?.permissions.includes("lifecycle.templates.manage")) {
      setActiveTab("templates");
    }
  }, [canViewWorkflowData, isEmployee, user]);

  const availableTemplates = useMemo(
    () =>
      templates.filter(
        (template) => template.type === caseType && template.isActive,
      ),
    [caseType, templates],
  );
  const activeOffboarding = cases.some(
    (item) =>
      item.type === "OFFBOARDING" &&
      ["IN_PROGRESS", "PENDING_APPROVAL"].includes(item.status),
  );
  const taskRows = useMemo(
    () =>
      cases.flatMap((item) =>
        item.stages.flatMap((stage) =>
          stage.tasks
            .filter(
              (task) => !isEmployee || task.assignedToId === user?.id,
            )
            .map((task) => ({ item, stage, task })),
        ),
      ),
    [cases, isEmployee, user?.id],
  );
  const departments = useMemo(
    () => [...new Set(taskRows.map(({ item }) => item.employeeProfile.department?.name).filter((name): name is string => Boolean(name)))].sort(),
    [taskRows],
  );
  const isActiveCase = (item: LifecycleCase) => ["IN_PROGRESS", "PENDING_APPROVAL"].includes(item.status);
  const onboardingCases = cases.filter((item) => item.type === "ONBOARDING");
  const completedOnboarding = onboardingCases.filter((item) => item.status === "COMPLETED").length;
  const activeOnboarding = onboardingCases.filter(isActiveCase).length;
  const activeOffboardingCount = cases.filter((item) => item.type === "OFFBOARDING" && isActiveCase(item)).length;
  const pendingTasks = taskRows.filter(({ task }) => !["COMPLETED", "NOT_APPLICABLE"].includes(task.status)).length;
  const overdueTasks = taskRows.filter(({ task }) => task.dueAt && new Date(task.dueAt).getTime() < Date.now() && !["COMPLETED", "NOT_APPLICABLE"].includes(task.status)).length;
  const completedCases = cases.filter((item) => item.status === "COMPLETED").length;
  const completionRate = cases.length ? Math.round((completedCases / cases.length) * 100) : 0;
  const tabs: Array<{ id: LifecycleTab; label: string }> =
    canViewWorkflowData || isEmployee ? [{ id: "overview", label: "Onboarding & Offboarding" }] : [];
  const displayedCases = cases.filter((item) =>
    activeTab === "onboarding"
      ? item.type === "ONBOARDING"
      : activeTab === "offboarding"
        ? item.type === "OFFBOARDING"
        : true,
  );

  const createCase = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const payload = {
        employeeProfileId,
        effectiveDate,
        ...(caseType === "OFFBOARDING"
          ? { lastWorkingDate: effectiveDate, separationType, reason }
          : {}),
        ...(templateId ? { templateId } : {}),
      };
      const created = await lifecycleApi<LifecycleCase>(
        `/lifecycle/${caseType.toLowerCase()}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      setNotice(
        caseType === "ONBOARDING"
          ? "Onboarding workflow started."
          : "Offboarding request submitted for approval.",
      );
      setEmployeeProfileId("");
      setEffectiveDate(localDateInputValue());
      setReason("");
      setTemplateId("");
      window.location.assign(`/lifecycle/cases/${created.id}`);
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "The lifecycle case could not be created.",
      );
    } finally {
      setBusy(false);
    }
  };

  const requestResignation = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await lifecycleApi<LifecycleCase>("/lifecycle/me/resignation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          lastWorkingDate: resignationDate,
          reason: resignationReason,
        }),
      });
      setResignationReason("");
      setResignationDate(localDateInputValue());
      setNotice(
        "Your resignation request was submitted to your manager and HR.",
      );
      await load();
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Your resignation request could not be submitted.",
      );
    } finally {
      setBusy(false);
    }
  };

  if (authLoading || loading) {
    return (
      <main className="mx-auto max-w-6xl space-y-4" aria-busy="true">
        <div className="h-10 w-72 animate-pulse rounded bg-muted" />
        <div className="h-48 animate-pulse rounded-2xl bg-muted" />
        <div className="h-64 animate-pulse rounded-2xl bg-muted" />
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-6xl space-y-6">
      <header className="flex items-start gap-3">
        <span className="grid h-12 w-12 place-items-center rounded-2xl bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-200">
          <Briefcase className="h-6 w-6" />
        </span>
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-primary">
            Employee lifecycle
          </p>
          <h1 className="mt-1 text-2xl font-bold">
            {isEmployee
              ? "My Onboarding & Offboarding"
              : "Onboarding & Offboarding"}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {isEmployee
              ? "View your lifecycle tasks and submit a resignation request."
              : "Coordinate employee transitions with assigned tasks, approvals, and an auditable timeline."}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          aria-label="Refresh lifecycle"
          className="ml-auto rounded-lg border border-border p-2 hover:bg-muted"
        >
          <RefreshCw className="h-4 w-4" />
        </button>
      </header>

      {error && (
        <p
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/30 dark:text-red-200"
        >
          {error}
        </p>
      )}
      {notice && (
        <p
          role="status"
          className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200"
        >
          {notice}
        </p>
      )}

      <div role="tablist" aria-label="Lifecycle sections" className="flex gap-1 overflow-x-auto border-b border-border">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            id={`lifecycle-tab-${tab.id}`}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            aria-controls="lifecycle-tab-panel"
            onClick={() => {
              setActiveTab(tab.id);
              if (tab.id === "onboarding") setCaseType("ONBOARDING");
              if (tab.id === "offboarding") setCaseType("OFFBOARDING");
            }}
            className={`-mb-px whitespace-nowrap border-b-2 px-3 py-3 text-sm font-medium transition-colors ${
              activeTab === tab.id
                ? "border-primary text-primary"
                : "border-transparent text-muted-foreground hover:text-foreground"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>
      <div id="lifecycle-tab-panel" role="tabpanel" aria-labelledby={`lifecycle-tab-${activeTab}`} className="space-y-6">

      {activeTab === "overview" && canManage && (
        <>
          <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7" aria-label="Lifecycle overview metrics">
            {[
              { label: "Onboarding employees", value: onboardingCases.length, icon: Users },
              { label: "Active onboarding", value: activeOnboarding, icon: Briefcase, iconColor: "text-blue-600 dark:text-blue-400" },
              { label: "Completed onboarding", value: completedOnboarding, icon: CheckCircle2, iconColor: "text-emerald-600 dark:text-emerald-400" },
              { label: "Active offboarding", value: activeOffboardingCount, icon: ClipboardList, iconColor: "text-violet-600 dark:text-violet-400" },
              { label: "Pending tasks", value: pendingTasks, icon: Calendar, iconColor: "text-amber-600 dark:text-amber-400" },
              { label: "Overdue tasks", value: overdueTasks, icon: AlertCircle, iconColor: "text-rose-600 dark:text-rose-400" },
              { label: "Completion rate", value: `${completionRate}%`, icon: CheckCircle2, iconColor: "text-teal-600 dark:text-teal-400" },
            ].map(({ label, value, icon: Icon, iconColor }) => (
              <article key={label} className={`${card} min-w-0 p-4`}>
                <div className="flex items-start justify-between gap-2">
                  <p className="text-xs leading-5 text-muted-foreground">{label}</p>
                  <Icon className={`h-4 w-4 shrink-0 ${iconColor}`} />
                </div>
                <p className="mt-3 text-2xl font-bold tracking-tight">{value}</p>
              </article>
            ))}
          </section>
          <div className="flex items-center justify-between rounded-xl border border-border bg-card px-4 py-3 text-sm">
            <span className="text-muted-foreground">Additional workflow totals</span>
            <span className="font-medium">{dashboard?.total ?? cases.length} cases · {dashboard?.pendingApproval ?? cases.filter((item) => item.status === "PENDING_APPROVAL").length} awaiting approval · {dashboard?.completed ?? completedCases} completed</span>
          </div>
        </>
      )}

      {canManage && user?.permissions.includes("lifecycle.manage") && ["overview", "onboarding", "offboarding"].includes(activeTab) && (
        <section className={card}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-semibold">Start a workflow</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Select an existing employee record. New employees should first
                  be added through Employees.
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
                {user.permissions.includes("employees.create") && (
                  <Link href="/employees/new" className="text-sm font-semibold text-primary hover:underline">
                    Add employee profile <ArrowRight className="ml-1 inline h-4 w-4" />
                  </Link>
                )}
                {user.permissions.includes("lifecycle.templates.manage") && (
                  <Link href="/lifecycle/templates" className="text-sm font-semibold text-primary hover:underline">
                    Manage templates <ArrowRight className="ml-1 inline h-4 w-4" />
                  </Link>
                )}
            </div>
          </div>
          <form
            onSubmit={(event) => void createCase(event)}
            className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3"
          >
            <label className="text-xs font-medium">
              Workflow type
              <select
                value={caseType}
                onChange={(event) => {
                  setCaseType(
                    event.target.value as "ONBOARDING" | "OFFBOARDING",
                  );
                  setTemplateId("");
                }}
                className={`${input} mt-1`}
              >
                <option value="ONBOARDING">Onboarding</option>
                <option value="OFFBOARDING">Offboarding</option>
              </select>
            </label>
            <label className="text-xs font-medium">
              Employee
              <select
                required
                value={employeeProfileId}
                onChange={(event) => setEmployeeProfileId(event.target.value)}
                className={`${input} mt-1`}
              >
                <option value="">Select an active employee</option>
                {employees.map((employee) => (
                  <option key={employee.id} value={employee.id}>
                    {employee.user.firstName} {employee.user.lastName} ·{" "}
                    {employee.employeeId}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs font-medium">
              {caseType === "ONBOARDING" ? "Start date" : "Last working date"}
              <input
                required
                type="date"
                value={effectiveDate}
                onChange={(event) => setEffectiveDate(event.target.value)}
                className={`${input} mt-1`}
              />
            </label>
            {caseType === "OFFBOARDING" && (
              <>
                <label className="text-xs font-medium">
                  Separation type
                  <select
                    value={separationType}
                    onChange={(event) => setSeparationType(event.target.value)}
                    className={`${input} mt-1`}
                  >
                    <option value="RESIGNATION">Resignation</option>
                    <option value="TERMINATION">Termination</option>
                    <option value="RETIREMENT">Retirement</option>
                    <option value="OTHER">Other</option>
                  </select>
                </label>
                <label className="text-xs font-medium sm:col-span-2">
                  Reason
                  <textarea
                    required
                    minLength={5}
                    maxLength={3000}
                    value={reason}
                    onChange={(event) => setReason(event.target.value)}
                    className="mt-1 min-h-10 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
                  />
                </label>
              </>
            )}
            <label className="text-xs font-medium">
              Workflow template
              <select
                value={templateId}
                onChange={(event) => setTemplateId(event.target.value)}
                className={`${input} mt-1`}
              >
                <option value="">Use the standard workflow</option>
                {availableTemplates.map((template) => (
                  <option key={template.id} value={template.id}>
                    {template.name}
                  </option>
                ))}
              </select>
            </label>
            <button
              disabled={busy || !employeeProfileId || !effectiveDate}
              className="h-10 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-50"
            >
              {busy
                ? "Starting..."
                : caseType === "ONBOARDING"
                  ? "Start onboarding"
                  : "Submit offboarding for approval"}
            </button>
          </form>
          <p className="mt-3 text-xs text-muted-foreground">
            Offboarding approval and account access use the existing manager
            approval and Account Access workflows. Payroll final settlement
            amounts remain in the Payroll module.
          </p>
        </section>
      )}

      {isEmployee && ["overview", "offboarding"].includes(activeTab) && (
        <section className={card}>
          <h2 className="font-semibold">Request resignation</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Your request is routed to your reporting manager and HR. Submitting
            a request does not change your employment status.
          </p>
          <form
            onSubmit={(event) => void requestResignation(event)}
            className="mt-4 grid gap-3 md:grid-cols-[1fr_2fr_auto]"
          >
            <label className="text-xs font-medium">
              Proposed last working day
              <input
                required
                type="date"
                value={resignationDate}
                onChange={(event) => setResignationDate(event.target.value)}
                className={`${input} mt-1`}
              />
            </label>
            <label className="text-xs font-medium">
              Reason
              <textarea
                required
                minLength={5}
                maxLength={3000}
                value={resignationReason}
                onChange={(event) => setResignationReason(event.target.value)}
                className="mt-1 min-h-10 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
              />
            </label>
            <button
              disabled={busy || activeOffboarding || !resignationDate}
              className="self-end rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground disabled:opacity-50"
            >
              {activeOffboarding ? "Request already active" : "Submit request"}
            </button>
          </form>
        </section>
      )}

      {["overview", "onboarding", "offboarding"].includes(activeTab) && <section className={card}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-semibold">
              {isEmployee ? "Your lifecycle cases" : "Workflow cases"}
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              {displayedCases.length} {displayedCases.length === 1 ? "case" : "cases"} shown
            </p>
          </div>
          {canManage && (
            <div className="flex flex-wrap gap-2">
              <select
                aria-label="Filter by workflow type"
                value={type}
                onChange={(event) => setType(event.target.value)}
                className="h-9 rounded-lg border border-border bg-background px-3 text-sm"
              >
                <option value="ALL">All types</option>
                <option value="ONBOARDING">Onboarding</option>
                <option value="OFFBOARDING">Offboarding</option>
              </select>
              <select
                aria-label="Filter by status"
                value={status}
                onChange={(event) => setStatus(event.target.value)}
                className="h-9 rounded-lg border border-border bg-background px-3 text-sm"
              >
                <option value="ACTIVE">Active cases</option>
                <option value="ALL">All statuses</option>
                <option value="PENDING_APPROVAL">Awaiting approval</option>
                <option value="IN_PROGRESS">In progress</option>
                <option value="COMPLETED">Completed</option>
                <option value="CANCELLED">Cancelled</option>
              </select>
              <input
                aria-label="Search cases"
                placeholder="Search employee"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                className="h-9 w-48 rounded-lg border border-border bg-background px-3 text-sm"
              />
            </div>
          )}
        </div>
        <div className="mt-4 divide-y divide-border">
          {displayedCases.map((item) => (
            <Link
              key={item.id}
              href={`/lifecycle/cases/${item.id}`}
              className="flex flex-wrap items-center gap-4 py-4 hover:bg-muted/30"
            >
              <span
                className={`grid h-10 w-10 place-items-center rounded-xl ${item.type === "ONBOARDING" ? "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-200" : "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200"}`}
              >
                <Briefcase className="h-5 w-5" />
              </span>
              <span className="min-w-[220px] flex-1">
                <span className="block font-semibold">
                  {item.employeeProfile.user.firstName}{" "}
                  {item.employeeProfile.user.lastName}{" "}
                  <span className="font-normal text-muted-foreground">
                    · {item.employeeProfile.employeeId}
                  </span>
                </span>
                <span className="mt-1 block text-xs text-muted-foreground">
                  {item.title} ·{" "}
                  {item.employeeProfile.department?.name ?? "No department"}
                </span>
              </span>
              <span className="min-w-32 text-sm">
                {lifecycleStatusLabel(item.status)}
                <span className="mt-1 block text-xs text-muted-foreground">
                  {item.type === "ONBOARDING" ? "Start" : "Last day"}:{" "}
                  {lifecycleDate(item.lastWorkingDate ?? item.effectiveDate)}
                </span>
              </span>
              <span className="w-full max-w-40">
                <span className="flex justify-between text-xs">
                  <span>Progress</span>
                  <span>{item.progress}%</span>
                </span>
                <span className="mt-1 block h-2 overflow-hidden rounded-full bg-muted">
                  <span
                    className="block h-full rounded-full bg-primary"
                    style={{ width: `${item.progress}%` }}
                  />
                </span>
              </span>
              <ArrowRight className="h-4 w-4 text-muted-foreground" />
            </Link>
          ))}
          {!cases.length && (
            <p className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
              {isEmployee
                ? "No lifecycle cases are available yet."
                : "No cases match these filters. Start a workflow above."}
            </p>
          )}
        </div>
      </section>}

      {activeTab === "overview" && user?.permissions.includes("lifecycle.templates.manage") && (
        <section className={`${card} flex flex-wrap items-center gap-4`}>
          <div className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary"><ClipboardList className="h-5 w-5" /></div>
          <div className="min-w-[220px] flex-1">
            <h2 className="font-semibold">Workflow templates</h2>
            <p className="mt-1 text-sm text-muted-foreground">{templates.length} reusable onboarding and offboarding templates are available in this workspace.</p>
          </div>
          <Link href="/lifecycle/templates" className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground">Manage workflow templates</Link>
        </section>
      )}

      {activeTab === "overview" && (user?.permissions.includes("lifecycle.view") || user?.permissions.includes("lifecycle.manage")) && (
        <section className={`${card} space-y-5`}>
          <div><h2 className="font-semibold">Lifecycle report</h2><p className="mt-1 text-sm text-muted-foreground">A live summary of the cases visible to your role. Employee-level exit reasons are not included here.</p></div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[
              ["Onboarding cases", onboardingCases.length],
              ["Completed onboarding", completedOnboarding],
              ["Offboarding cases", cases.filter((item) => item.type === "OFFBOARDING").length],
              ["Tasks needing attention", pendingTasks],
            ].map(([label, value]) => <article key={label} className="rounded-xl border border-border bg-background p-4"><p className="text-sm text-muted-foreground">{label}</p><p className="mt-2 text-2xl font-bold">{value}</p></article>)}
          </div>
          <div className="rounded-xl border border-border p-4">
            <div className="flex items-center justify-between text-sm"><span>Workflow completion</span><strong>{completionRate}%</strong></div>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary transition-all" style={{ width: `${completionRate}%` }} /></div>
            <p className="mt-2 text-xs text-muted-foreground">{completedCases} of {cases.length} visible workflows are complete.</p>
          </div>
        </section>
      )}
      </div>
    </main>
  );
}
