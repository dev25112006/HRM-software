"use client";

import Link from "next/link";
import { FormEvent, useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import {
  ArrowLeft,
  Check,
  Clock3,
  FileText,
  MessageSquare,
  Paperclip,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { useAuth } from "@/lib/use-auth";
import { isActionBusy, updateActionBusyState } from "@/lib/action-busy-state";
import { apiFetch } from "@/lib/http";
import {
  LifecycleCase,
  LifecycleTask,
  lifecycleApi,
  lifecycleDate,
  lifecycleStatusLabel,
} from "@/lib/employee-lifecycle";

const input = "h-10 rounded-lg border border-border bg-background px-3 text-sm";
const card = "rounded-2xl border border-border bg-card p-5 shadow-sm";

export default function EmployeeLifecycleCasePage() {
  const params = useParams<{ caseId: string }>();
  const caseId = params?.caseId ?? "";
  const { user, loading: authLoading } = useAuth();
  const [lifecycleCase, setLifecycleCase] = useState<LifecycleCase | null>(
    null,
  );
  const [loading, setLoading] = useState(true);
  const [busyActions, setBusyActions] = useState<Set<string>>(() => new Set());
  const isBusy = (key: string) => isActionBusy(busyActions, key);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [taskTitle, setTaskTitle] = useState("");
  const [taskDescription, setTaskDescription] = useState("");
  const [taskStageId, setTaskStageId] = useState("");
  const [comment, setComment] = useState("");
  const [editing, setEditing] = useState(false);
  const [caseTitle, setCaseTitle] = useState("");
  const [caseDate, setCaseDate] = useState("");
  const [caseReason, setCaseReason] = useState("");
  const [caseSeparationType, setCaseSeparationType] = useState("RESIGNATION");

  const canManage = Boolean(user?.permissions.includes("lifecycle.manage"));
  const canManageTasks =
    canManage || Boolean(user?.permissions.includes("lifecycle.tasks.manage"));
  const canApproveManager = Boolean(
    user?.permissions.includes("lifecycle.approve.manager"),
  );
  const canApproveHr =
    canManage || Boolean(user?.permissions.includes("lifecycle.approve.hr"));
  const canViewSensitiveExit = canApproveHr;
  const isEmployee = Boolean(user?.permissions.includes("lifecycle.self"));

  const load = useCallback(async (showLoading = true) => {
    if (!user || !caseId) return;
    if (showLoading) setLoading(true);
    setError("");
    try {
      const result = await lifecycleApi<LifecycleCase>(
        `/lifecycle/cases/${caseId}`,
      );
      setLifecycleCase(result);
      setCaseTitle(result.title);
      setCaseDate(
        (result.lastWorkingDate ?? result.effectiveDate).slice(0, 10),
      );
      setCaseReason(result.reason ?? "");
      setCaseSeparationType(result.separationType ?? "RESIGNATION");
      setTaskStageId((current) => current || result.stages[0]?.id || "");
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Lifecycle case could not be loaded.",
      );
    } finally {
      setLoading(false);
    }
  }, [caseId, user]);

  useEffect(() => {
    void load();
  }, [load]);

  const act = async (key: string, label: string, operation: () => Promise<unknown>) => {
    setBusyActions((current) => updateActionBusyState(current, key, true));
    setError("");
    setNotice("");
    try {
      await operation();
      setNotice(label);
      await load(false);
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "The requested action could not be completed.",
      );
    } finally {
      setBusyActions((current) => updateActionBusyState(current, key, false));
    }
  };

  const addTask = async (event: FormEvent) => {
    event.preventDefault();
    if (!lifecycleCase) return;
    await act("task:add", "Task added to the workflow.", async () => {
      await lifecycleApi(`/lifecycle/cases/${lifecycleCase.id}/tasks`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          stageId: taskStageId,
          title: taskTitle,
          description: taskDescription || undefined,
          required: true,
        }),
      });
      setTaskTitle("");
      setTaskDescription("");
    });
  };

  const addComment = async (event: FormEvent, task: LifecycleTask) => {
    event.preventDefault();
    const body = comment.trim();
    if (!body) return;
    await act(`task:comment:${task.id}`, "Comment added.", async () => {
      await lifecycleApi(`/lifecycle/tasks/${task.id}/comments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body }),
      });
      setComment("");
    });
  };

  const uploadAttachment = async (task: LifecycleTask, file?: File) => {
    if (!file) return;
    const formData = new FormData();
    formData.append("file", file);
    await act(`task:upload:${task.id}`, "Private attachment uploaded.", async () => {
      await lifecycleApi(`/lifecycle/tasks/${task.id}/attachments`, {
        method: "POST",
        body: formData,
      });
    });
  };

  const downloadAttachment = (attachmentId: string, filename: string) =>
    act(`attachment:download:${attachmentId}`, "Attachment downloaded.", async () => {
      const response = await apiFetch(`/lifecycle/attachments/${attachmentId}`);
      if (!response.ok) {
        const body: unknown = await response.json().catch(() => ({}));
        const message =
          typeof body === "object" && body !== null && "message" in body
            ? (body as { message?: unknown }).message
            : undefined;
        throw new Error(
          typeof message === "string"
            ? message
            : `Attachment download failed (${response.status})`,
        );
      }
      const url = URL.createObjectURL(await response.blob());
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = filename;
      anchor.click();
      URL.revokeObjectURL(url);
    });

  const updateTask = (task: LifecycleTask, status: string) =>
    act(`task:update:${task.id}`, "Task status updated.", async () => {
      await lifecycleApi(`/lifecycle/tasks/${task.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
    });

  const saveCase = () => {
    if (!lifecycleCase) return;
    void act("case:save", "Lifecycle case details updated.", async () => {
      await lifecycleApi(`/lifecycle/cases/${lifecycleCase.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: caseTitle,
          ...(lifecycleCase.type === "ONBOARDING"
            ? { effectiveDate: caseDate }
            : {
                lastWorkingDate: caseDate,
                separationType: caseSeparationType,
                reason: caseReason,
              }),
        }),
      });
      setEditing(false);
    });
  };

  if (authLoading || loading)
    return (
      <main className="mx-auto max-w-5xl space-y-4" aria-busy="true">
        <div className="h-10 w-64 animate-pulse rounded bg-muted" />
        <div className="h-48 animate-pulse rounded-2xl bg-muted" />
        <div className="h-72 animate-pulse rounded-2xl bg-muted" />
      </main>
    );
  if (!lifecycleCase)
    return (
      <main className="mx-auto max-w-5xl space-y-4">
        <Link
          href="/lifecycle"
          className="inline-flex items-center gap-2 text-sm text-primary"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to lifecycle
        </Link>
        {error && (
          <p
            role="alert"
            className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800"
          >
            {error}
          </p>
        )}
      </main>
    );

  const active = ["IN_PROGRESS", "PENDING_APPROVAL"].includes(
    lifecycleCase.status,
  );
  const canEdit = canManage && lifecycleCase.status === "IN_PROGRESS";
  const canDecideManager =
    canApproveManager && lifecycleCase.managerApproverId === user?.id;
  const managerApproval = lifecycleCase.approvals.find(
    (approval) => approval.step === "MANAGER",
  );
  const taskIsSelf = (task: LifecycleTask) =>
    isEmployee && task.assignedToId === user?.id;

  return (
    <main className="mx-auto max-w-5xl space-y-6">
      <Link
        href="/lifecycle"
        className="inline-flex items-center gap-2 text-sm font-medium text-primary hover:underline"
      >
        <ArrowLeft className="h-4 w-4" />
        Back to lifecycle
      </Link>
      <header className="flex flex-wrap items-start gap-3">
        <span className="grid h-12 w-12 place-items-center rounded-2xl bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-200">
          <ShieldCheck className="h-6 w-6" />
        </span>
        <div className="min-w-[220px] flex-1">
          <p className="text-xs font-semibold uppercase tracking-widest text-primary">
            {lifecycleStatusLabel(lifecycleCase.type)} workflow
          </p>
          <h1 className="mt-1 text-2xl font-bold">
            {lifecycleCase.employeeProfile.user.firstName}{" "}
            {lifecycleCase.employeeProfile.user.lastName}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {lifecycleCase.title} · {lifecycleCase.employeeProfile.employeeId} ·{" "}
            {lifecycleCase.employeeProfile.department?.name ?? "No department"}
          </p>
        </div>
        <span className="rounded-full bg-muted px-3 py-1.5 text-sm">
          {lifecycleStatusLabel(lifecycleCase.status)}
        </span>
        <button
          type="button"
          onClick={() => void load()}
          aria-label="Refresh case"
          className="rounded-lg border border-border p-2 hover:bg-muted"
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
      <section className={`${card} grid gap-5 md:grid-cols-[1fr_auto]`}>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <p className="text-xs text-muted-foreground">Workflow</p>
            <p className="mt-1 font-semibold">
              {lifecycleStatusLabel(lifecycleCase.type)}
            </p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">
              {lifecycleCase.type === "ONBOARDING"
                ? "Start date"
                : "Last working day"}
            </p>
            <p className="mt-1 font-semibold">
              {lifecycleDate(
                lifecycleCase.lastWorkingDate ?? lifecycleCase.effectiveDate,
              )}
            </p>
          </div>
          {canViewSensitiveExit && lifecycleCase.separationType && (
            <div>
              <p className="text-xs text-muted-foreground">Separation type</p>
              <p className="mt-1 font-semibold">
                {lifecycleStatusLabel(lifecycleCase.separationType)}
              </p>
            </div>
          )}
          <div className="sm:col-span-2 lg:col-span-3">
            <p className="text-xs text-muted-foreground">Progress</p>
            <div className="mt-2 flex items-center gap-3">
              <span className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
                <span
                  className="block h-full rounded-full bg-primary"
                  style={{ width: `${lifecycleCase.progress}%` }}
                />
              </span>
              <strong className="text-sm">{lifecycleCase.progress}%</strong>
            </div>
          </div>
          {editing ? (
            <div className="sm:col-span-2 lg:col-span-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="text-xs font-medium">
                  Case title
                  <input
                    required
                    minLength={2}
                    maxLength={160}
                    value={caseTitle}
                    onChange={(event) => setCaseTitle(event.target.value)}
                    className={`${input} mt-1 w-full`}
                  />
                </label>
                <label className="text-xs font-medium">
                  {lifecycleCase.type === "ONBOARDING"
                    ? "Start date"
                    : "Last working day"}
                  <input
                    required
                    type="date"
                    value={caseDate}
                    onChange={(event) => setCaseDate(event.target.value)}
                    className={`${input} mt-1 w-full`}
                  />
                </label>
                {lifecycleCase.type === "OFFBOARDING" && (
                  <>
                    <label className="text-xs font-medium">
                      Separation type
                      <select
                        value={caseSeparationType}
                        onChange={(event) =>
                          setCaseSeparationType(event.target.value)
                        }
                        className={`${input} mt-1 w-full`}
                      >
                        <option value="RESIGNATION">Resignation</option>
                        <option value="TERMINATION">Termination</option>
                        <option value="RETIREMENT">Retirement</option>
                        <option value="OTHER">Other</option>
                      </select>
                    </label>
                    <label className="text-xs font-medium">
                      Reason
                      <textarea
                        maxLength={3000}
                        value={caseReason}
                        onChange={(event) => setCaseReason(event.target.value)}
                        className="mt-1 min-h-10 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
                      />
                    </label>
                  </>
                )}
              </div>
              <div className="mt-3 flex gap-2">
                <button
                  type="button"
                  disabled={isBusy("case:save")}
                  onClick={saveCase}
                  className="rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground"
                >
                  Save details
                </button>
                <button
                  type="button"
                  onClick={() => setEditing(false)}
                  className="rounded-lg border border-border px-3 py-2 text-sm"
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            canViewSensitiveExit && lifecycleCase.reason && (
              <div className="sm:col-span-2 lg:col-span-3">
                <p className="text-xs text-muted-foreground">Reason</p>
                <p className="mt-1 whitespace-pre-wrap text-sm">
                  {lifecycleCase.reason}
                </p>
              </div>
            )
          )}
        </div>
        {canManage && active && (
          <div className="flex flex-wrap gap-2 md:flex-col">
            {canEdit && !editing && (
              <button
                onClick={() => setEditing(true)}
                className="rounded-lg border border-border px-3 py-2 text-sm hover:bg-muted"
              >
                Edit details
              </button>
            )}
            <button
              disabled={isBusy("case:reminder")}
              onClick={() =>
                void act("case:reminder", "Reminder sent to workflow participants.", () =>
                  lifecycleApi(
                    `/lifecycle/cases/${lifecycleCase.id}/reminders`,
                    { method: "POST" },
                  ),
                )
              }
              className="rounded-lg border border-border px-3 py-2 text-sm hover:bg-muted"
            >
              Send reminder
            </button>
            <button
              disabled={isBusy("case:complete") || lifecycleCase.progress < 100}
              onClick={() =>
                void act("case:complete", "Workflow completed.", () =>
                  lifecycleApi(
                    `/lifecycle/cases/${lifecycleCase.id}/complete`,
                    { method: "POST" },
                  ),
                )
              }
              className="rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50"
            >
              Complete workflow
            </button>
            <button
              disabled={isBusy("case:cancel")}
              onClick={() =>
                void act("case:cancel", "Workflow cancelled.", () =>
                  lifecycleApi(`/lifecycle/cases/${lifecycleCase.id}/cancel`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({}),
                  }),
                )
              }
              className="rounded-lg border border-red-200 px-3 py-2 text-sm text-red-700 hover:bg-red-50 disabled:opacity-50"
            >
              Cancel case
            </button>
          </div>
        )}
      </section>

      {lifecycleCase.type === "OFFBOARDING" &&
        lifecycleCase.approvals.length > 0 && (
          <section className={card}>
            <h2 className="font-semibold">Offboarding approvals</h2>
            <div className="mt-3 grid gap-3 md:grid-cols-2">
              {lifecycleCase.approvals.map((approval) => {
                const canApprove =
                  approval.step === "MANAGER" ? canDecideManager : canApproveHr;
                const managerGate =
                  approval.step !== "HR" ||
                  !managerApproval ||
                  managerApproval.status === "APPROVED";
                return (
                  <article
                    key={approval.id}
                    className="rounded-xl border border-border p-4"
                  >
                    <div className="flex items-center justify-between">
                      <h3 className="font-semibold">
                        {approval.step === "HR"
                          ? "HR approval"
                          : "Reporting manager approval"}
                      </h3>
                      <span className="rounded-full bg-muted px-2.5 py-1 text-xs">
                        {lifecycleStatusLabel(approval.status)}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {approval.assignedTo
                        ? `Assigned to ${approval.assignedTo.firstName} ${approval.assignedTo.lastName}`
                        : approval.step === "HR"
                          ? "Awaiting an authorized HR reviewer"
                          : "Assigned reporting manager"}
                    </p>
                    {canApprove &&
                      approval.status === "PENDING" &&
                      managerGate &&
                      lifecycleCase.status === "PENDING_APPROVAL" && (
                        <div className="mt-3 flex gap-2">
                          <button
                            disabled={isBusy(`approval:${approval.step}`)}
                            onClick={() =>
                              void act(
                                `approval:${approval.step}`,
                                `${approval.step} approval recorded.`,
                                () =>
                                  lifecycleApi(
                                    `/lifecycle/cases/${lifecycleCase.id}/approvals/${approval.step}`,
                                    {
                                      method: "POST",
                                      headers: {
                                        "Content-Type": "application/json",
                                      },
                                      body: JSON.stringify({
                                        status: "APPROVED",
                                      }),
                                    },
                                  ),
                              )
                            }
                            className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-3 py-2 text-xs font-semibold text-white"
                          >
                            <Check className="h-3.5 w-3.5" />
                            Approve
                          </button>
                          <button
                            disabled={isBusy(`approval:${approval.step}`)}
                            onClick={() => {
                              const comment = window.prompt(
                                "Reason for rejection",
                              );
                              if (!comment?.trim()) return;
                              void act(`approval:${approval.step}`, "Offboarding request rejected.", () =>
                                lifecycleApi(
                                  `/lifecycle/cases/${lifecycleCase.id}/approvals/${approval.step}`,
                                  {
                                    method: "POST",
                                    headers: {
                                      "Content-Type": "application/json",
                                    },
                                    body: JSON.stringify({
                                      status: "REJECTED",
                                      comment,
                                    }),
                                  },
                                ),
                              );
                            }}
                            className="rounded-lg border border-border px-3 py-2 text-xs"
                          >
                            Reject
                          </button>
                        </div>
                      )}
                  </article>
                );
              })}
            </div>
            {lifecycleCase.status === "PENDING_APPROVAL" && canManageTasks && (
              <p className="mt-3 text-xs text-muted-foreground">
                Workflow tasks remain locked until all required approvals are
                recorded.
              </p>
            )}
          </section>
        )}

      {lifecycleCase.type === "OFFBOARDING" && (
        <section className={card}>
          <h2 className="font-semibold">Existing workflow links</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Asset returns, final payroll processing, and account-access
            revocation remain in their existing modules.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Link
              href="/assets"
              className="rounded-lg border border-border px-3 py-2 text-sm hover:bg-muted"
            >
              Asset Management
            </Link>
            <Link
              href="/payroll"
              className="rounded-lg border border-border px-3 py-2 text-sm hover:bg-muted"
            >
              Payroll
            </Link>
            <Link
              href="/settings/account-access"
              className="rounded-lg border border-border px-3 py-2 text-sm hover:bg-muted"
            >
              Account Access
            </Link>
          </div>
        </section>
      )}

      {lifecycleCase.type === "ONBOARDING" && (
        <section className={card}>
          <h2 className="font-semibold">Existing workflow links</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Required employee documents are reviewed in Documents; training
            assignments and payroll setup stay in their existing modules.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Link
              href="/documents"
              className="rounded-lg border border-border px-3 py-2 text-sm hover:bg-muted"
            >
              Documents
            </Link>
            <Link
              href="/training"
              className="rounded-lg border border-border px-3 py-2 text-sm hover:bg-muted"
            >
              Training
            </Link>
            <Link
              href="/payroll"
              className="rounded-lg border border-border px-3 py-2 text-sm hover:bg-muted"
            >
              Payroll
            </Link>
          </div>
        </section>
      )}

      <section className="space-y-4">
        {lifecycleCase.stages.map((stage) => (
          <article key={stage.id} className={card}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs uppercase tracking-wider text-muted-foreground">
                  Stage {stage.sortOrder + 1}
                </p>
                <h2 className="mt-1 text-lg font-semibold">{stage.title}</h2>
              </div>
              <span className="rounded-full bg-muted px-3 py-1 text-xs">
                {lifecycleStatusLabel(stage.status)}
              </span>
            </div>
            <div className="mt-4 space-y-3">
              {stage.tasks.map((task) => {
                const canUpdate = canManageTasks || taskIsSelf(task);
                const taskLink =
                  task.relatedEntityType === "SUPPORT_TICKET"
                    ? "/helpdesk"
                    : task.relatedEntityType === "ASSET_ASSIGNMENT"
                      ? "/assets"
                    : task.kind === "DOCUMENT"
                    ? "/documents"
                    : task.kind === "ASSET_RETURN"
                      ? "/assets"
                      : task.kind === "TRAINING"
                        ? "/training"
                        : task.kind === "PAYROLL"
                          ? "/payroll"
                          : task.kind === "IT_ACCESS"
                            ? "/settings/account-access"
                            : null;
                return (
                  <div
                    key={task.id}
                    className="rounded-xl border border-border p-4"
                  >
                    <div className="flex flex-wrap items-start gap-3">
                      <span
                        className={`mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg ${task.status === "COMPLETED" || task.status === "NOT_APPLICABLE" ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200" : "bg-muted text-muted-foreground"}`}
                      >
                        {task.status === "COMPLETED" ? (
                          <Check className="h-4 w-4" />
                        ) : (
                          <Clock3 className="h-4 w-4" />
                        )}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="font-semibold">{task.title}</h3>
                          <span className="rounded-full bg-muted px-2 py-0.5 text-[11px]">
                            {lifecycleStatusLabel(task.kind)}
                          </span>
                          {!task.required && (
                            <span className="text-xs text-muted-foreground">
                              Optional
                            </span>
                          )}
                        </div>
                        {task.description && (
                          <p className="mt-1 text-sm text-muted-foreground">
                            {task.description}
                          </p>
                        )}
                        <p className="mt-1 text-xs text-muted-foreground">
                          Status: {lifecycleStatusLabel(task.status)} ·
                          Priority: {lifecycleStatusLabel(task.priority)} · Due:{" "}
                          {lifecycleDate(task.dueAt)}
                          {task.assignedTo
                            ? ` · Assigned to ${task.assignedTo.firstName} ${task.assignedTo.lastName}`
                            : ""}
                        </p>
                        {taskLink && (
                          <Link
                            href={taskLink}
                            className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline"
                          >
                            <FileText className="h-3.5 w-3.5" />
                            Open {lifecycleStatusLabel(task.kind)} module
                          </Link>
                        )}
                        {(canManageTasks || taskIsSelf(task)) &&
                        task.attachments?.length ? (
                          <div className="mt-3 flex flex-wrap gap-2">
                            {task.attachments.map((attachment) => (
                              <button
                                key={attachment.id}
                                type="button"
                                onClick={() =>
                                  void downloadAttachment(
                                    attachment.id,
                                    attachment.filename,
                                  )
                                }
                                className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1.5 text-xs hover:bg-muted"
                              >
                                <Paperclip className="h-3.5 w-3.5" />
                                {attachment.filename}
                              </button>
                            ))}
                          </div>
                        ) : null}
                        {task.comments?.length ? (
                          <div className="mt-3 space-y-2 border-t border-border pt-3">
                            {task.comments.map((item) => (
                              <p key={item.id} className="text-sm">
                                <span className="font-medium">
                                  {item.author.firstName} {item.author.lastName}
                                  :
                                </span>{" "}
                                {item.body}
                                <span className="ml-2 text-xs text-muted-foreground">
                                  {new Date(item.createdAt).toLocaleString()}
                                </span>
                              </p>
                            ))}
                          </div>
                        ) : null}
                        <div className="mt-3 flex flex-wrap items-end gap-2">
                          {canUpdate &&
                            active &&
                            task.status !== "COMPLETED" &&
                            task.status !== "NOT_APPLICABLE" && (
                              <select
                                aria-label={`Update status for ${task.title}`}
                                disabled={
                                  isBusy(`task:update:${task.id}`) ||
                                  lifecycleCase.status === "PENDING_APPROVAL"
                                }
                                value={task.status}
                                onChange={(event) =>
                                  void updateTask(task, event.target.value)
                                }
                                className={`${input} w-40`}
                              >
                                <option value="TODO">To do</option>
                                <option value="IN_PROGRESS">In progress</option>
                                <option value="BLOCKED">Blocked</option>
                                <option value="COMPLETED">Complete</option>
                                {canManage && (
                                  <option value="NOT_APPLICABLE">
                                    Not applicable
                                  </option>
                                )}
                              </select>
                            )}
                          {canUpdate && active && (
                            <form
                              onSubmit={(event) => void addComment(event, task)}
                              className="flex min-w-[220px] flex-1 gap-2"
                            >
                              <input
                                maxLength={3000}
                                value={comment}
                                onChange={(event) =>
                                  setComment(event.target.value)
                                }
                                placeholder="Add a comment"
                                className={`${input} min-w-0 flex-1`}
                              />
                              <button
                                disabled={isBusy(`task:comment:${task.id}`) || !comment.trim()}
                                aria-label="Add task comment"
                                className="rounded-lg border border-border px-3 hover:bg-muted"
                              >
                                <MessageSquare className="h-4 w-4" />
                              </button>
                            </form>
                          )}
                          {canUpdate && active && (
                            <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-border px-3 py-2 text-xs hover:bg-muted">
                              <Paperclip className="h-3.5 w-3.5" />
                              Attach file
                              <input
                                type="file"
                                accept=".pdf,.jpg,.jpeg,.png"
                                disabled={isBusy(`task:upload:${task.id}`)}
                                className="sr-only"
                                onChange={(event) => {
                                  void uploadAttachment(
                                    task,
                                    event.target.files?.[0],
                                  );
                                  event.currentTarget.value = "";
                                }}
                              />
                            </label>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
              {!stage.tasks.length && (
                <p className="rounded-lg border border-dashed border-border p-5 text-center text-sm text-muted-foreground">
                  No tasks in this stage.
                </p>
              )}
            </div>
          </article>
        ))}
      </section>

      {canManageTasks && active && (
        <section className={card}>
          <h2 className="font-semibold">Add a task</h2>
          <form
            onSubmit={(event) => void addTask(event)}
            className="mt-3 grid gap-3 md:grid-cols-3"
          >
            <label className="text-xs font-medium">
              Stage
              <select
                required
                value={taskStageId}
                onChange={(event) => setTaskStageId(event.target.value)}
                className={`${input} mt-1 w-full`}
              >
                {lifecycleCase.stages.map((stage) => (
                  <option key={stage.id} value={stage.id}>
                    {stage.title}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs font-medium">
              Task title
              <input
                required
                minLength={2}
                maxLength={180}
                value={taskTitle}
                onChange={(event) => setTaskTitle(event.target.value)}
                className={`${input} mt-1 w-full`}
              />
            </label>
            <label className="text-xs font-medium">
              Description
              <input
                maxLength={3000}
                value={taskDescription}
                onChange={(event) => setTaskDescription(event.target.value)}
                className={`${input} mt-1 w-full`}
              />
            </label>
            <button
              disabled={isBusy("task:add") || !taskStageId}
              className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground"
            >
              Add required task
            </button>
          </form>
        </section>
      )}

      {lifecycleCase.events?.length ? (
        <section className={card}>
          <h2 className="font-semibold">Activity timeline</h2>
          <ol className="mt-3 divide-y divide-border">
            {lifecycleCase.events.map((event) => (
              <li key={event.id} className="py-3">
                <p className="text-sm">{event.message}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {event.actor
                    ? `${event.actor.firstName} ${event.actor.lastName} · `
                    : ""}
                  {new Date(event.createdAt).toLocaleString()}
                </p>
              </li>
            ))}
          </ol>
        </section>
      ) : null}
    </main>
  );
}
