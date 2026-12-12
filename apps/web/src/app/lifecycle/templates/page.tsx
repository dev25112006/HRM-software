"use client";

import Link from "next/link";
import { FormEvent, useCallback, useEffect, useState } from "react";
import { ArrowLeft, Plus, RefreshCw, Save } from "lucide-react";
import { useAuth } from "@/lib/use-auth";
import {
  LifecycleTemplate,
  lifecycleApi,
  lifecycleStatusLabel,
} from "@/lib/employee-lifecycle";

type TemplateTaskDraft = {
  title: string;
  description: string;
  kind: string;
  priority: string;
  required: boolean;
  dueDays: number;
  assignee: string;
};
type TemplateStageDraft = {
  key: string;
  title: string;
  tasks: TemplateTaskDraft[];
};

const blankTask = (): TemplateTaskDraft => ({
  title: "",
  description: "",
  kind: "GENERAL",
  priority: "NORMAL",
  required: true,
  dueDays: 0,
  assignee: "INITIATOR",
});
const blankStage = (index: number): TemplateStageDraft => ({
  key: `stage-${index + 1}`,
  title: `Stage ${index + 1}`,
  tasks: [blankTask()],
});
const input = "h-10 rounded-lg border border-border bg-background px-3 text-sm";
const select = `${input} w-full`;

export default function EmployeeLifecycleTemplatesPage() {
  const { user, loading: authLoading } = useAuth();
  const [templates, setTemplates] = useState<LifecycleTemplate[]>([]);
  const [type, setType] = useState<"ONBOARDING" | "OFFBOARDING">("ONBOARDING");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [stages, setStages] = useState<TemplateStageDraft[]>([blankStage(0)]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [editingTemplateId, setEditingTemplateId] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError("");
    try {
      setTemplates(
        await lifecycleApi<LifecycleTemplate[]>("/lifecycle/templates"),
      );
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Lifecycle templates could not be loaded.",
      );
    } finally {
      setLoading(false);
    }
  }, [user]);
  useEffect(() => {
    void load();
  }, [load]);

  const updateStage = (index: number, patch: Partial<TemplateStageDraft>) => {
    setStages((items) =>
      items.map((item, current) =>
        current === index ? { ...item, ...patch } : item,
      ),
    );
  };
  const updateTask = (
    stageIndex: number,
    taskIndex: number,
    patch: Partial<TemplateTaskDraft>,
  ) => {
    setStages((items) =>
      items.map((stage, currentStage) =>
        currentStage === stageIndex
          ? {
              ...stage,
              tasks: stage.tasks.map((task, currentTask) =>
                currentTask === taskIndex ? { ...task, ...patch } : task,
              ),
            }
          : stage,
      ),
    );
  };

  const create = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const payload = {
        ...(editingTemplateId ? {} : { type }),
        name,
        description: description || undefined,
        stages: stages.map((stage, sortOrder) => ({
          key: stage.key,
          title: stage.title,
          sortOrder,
          tasks: stage.tasks.map((task) => ({
            ...task,
            dueDays: Number(task.dueDays),
            description: task.description || undefined,
          })),
        })),
      };
      await lifecycleApi(
        editingTemplateId
          ? `/lifecycle/templates/${editingTemplateId}`
          : "/lifecycle/templates",
        {
        method: editingTemplateId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        },
      );
      const wasEditing = Boolean(editingTemplateId);
      setEditingTemplateId(null);
      setName("");
      setDescription("");
      setStages([blankStage(0)]);
      setNotice(wasEditing ? "Workflow template updated." : "Workflow template created.");
      await load();
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "The workflow template could not be created.",
      );
    } finally {
      setBusy(false);
    }
  };

  const toggle = async (template: LifecycleTemplate) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await lifecycleApi(`/lifecycle/templates/${template.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive: !template.isActive }),
      });
      setNotice(`Template ${template.isActive ? "deactivated" : "activated"}.`);
      await load();
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Template status could not be changed.",
      );
    } finally {
      setBusy(false);
    }
  };

  const edit = (template: LifecycleTemplate) => {
    setEditingTemplateId(template.id);
    setType(template.type as "ONBOARDING" | "OFFBOARDING");
    setName(template.name);
    setDescription(template.description ?? "");
    setStages(
      template.definition.stages.map((stage) => ({
        key: stage.key,
        title: stage.title,
        tasks: stage.tasks.map((task) => ({
          title: task.title,
          description: task.description ?? "",
          kind: task.kind,
          priority: task.priority,
          required: task.required,
          dueDays: task.dueDays ?? 0,
          assignee: task.assignee ?? "INITIATOR",
        })),
      })),
    );
    setError("");
    setNotice("");
    document.getElementById("template-editor")?.scrollIntoView({ behavior: "smooth" });
  };

  if (authLoading || loading)
    return (
      <main className="mx-auto max-w-5xl space-y-4" aria-busy="true">
        <div className="h-10 w-64 animate-pulse rounded bg-muted" />
        <div className="h-72 animate-pulse rounded-2xl bg-muted" />
        <div className="h-56 animate-pulse rounded-2xl bg-muted" />
      </main>
    );
  if (!user?.permissions.includes("lifecycle.templates.manage"))
    return (
      <main className="mx-auto max-w-5xl">
        <p
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800"
        >
          You do not have permission to manage lifecycle templates.
        </p>
      </main>
    );

  return (
    <main className="mx-auto max-w-5xl space-y-6">
      <Link
        href="/lifecycle"
        className="inline-flex items-center gap-2 text-sm font-medium text-primary hover:underline"
      >
        <ArrowLeft className="h-4 w-4" />
        Back to lifecycle
      </Link>
      <header className="flex items-start gap-3">
        <span className="grid h-12 w-12 place-items-center rounded-2xl bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-200">
          <Save className="h-6 w-6" />
        </span>
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-primary">
            Workflow setup
          </p>
          <h1 className="mt-1 text-2xl font-bold">Lifecycle templates</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Create repeatable task stages for onboarding and offboarding. Tasks
            continue to use existing HR modules.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          aria-label="Refresh templates"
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
      <section id="template-editor" className="rounded-2xl border border-border bg-card p-5 shadow-sm">
        <h2 className="font-semibold">{editingTemplateId ? "Edit template" : "Create a template"}</h2>
        <form
          onSubmit={(event) => void create(event)}
          className="mt-4 space-y-5"
        >
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="text-xs font-medium">
              Workflow type
              <select
                value={type}
                disabled={Boolean(editingTemplateId)}
                onChange={(event) =>
                  setType(event.target.value as "ONBOARDING" | "OFFBOARDING")
                }
                className={`${select} mt-1`}
              >
                <option value="ONBOARDING">Onboarding</option>
                <option value="OFFBOARDING">Offboarding</option>
              </select>
            </label>
            <label className="text-xs font-medium">
              Template name
              <input
                required
                minLength={2}
                maxLength={120}
                value={name}
                onChange={(event) => setName(event.target.value)}
                className={`${input} mt-1 w-full`}
              />
            </label>
            <label className="text-xs font-medium">
              Description
              <input
                maxLength={1000}
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                className={`${input} mt-1 w-full`}
              />
            </label>
          </div>
          {stages.map((stage, stageIndex) => (
            <fieldset
              key={`${stage.key}-${stageIndex}`}
              className="rounded-xl border border-border p-4"
            >
              <legend className="px-2 text-sm font-semibold">
                Stage {stageIndex + 1}
              </legend>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="text-xs font-medium">
                  Stage key
                  <input
                    required
                    minLength={2}
                    maxLength={60}
                    value={stage.key}
                    onChange={(event) =>
                      updateStage(stageIndex, { key: event.target.value })
                    }
                    className={`${input} mt-1 w-full`}
                  />
                </label>
                <label className="text-xs font-medium">
                  Stage title
                  <input
                    required
                    minLength={2}
                    maxLength={120}
                    value={stage.title}
                    onChange={(event) =>
                      updateStage(stageIndex, { title: event.target.value })
                    }
                    className={`${input} mt-1 w-full`}
                  />
                </label>
              </div>
              <div className="mt-4 space-y-3">
                {stage.tasks.map((task, taskIndex) => (
                  <div
                    key={taskIndex}
                    className="grid gap-3 rounded-lg bg-muted/30 p-3 sm:grid-cols-2 lg:grid-cols-4"
                  >
                    <label className="text-xs font-medium lg:col-span-2">
                      Task title
                      <input
                        required
                        minLength={2}
                        maxLength={180}
                        value={task.title}
                        onChange={(event) =>
                          updateTask(stageIndex, taskIndex, {
                            title: event.target.value,
                          })
                        }
                        className={`${input} mt-1 w-full`}
                      />
                    </label>
                    <label className="text-xs font-medium lg:col-span-2">
                      Description
                      <input
                        maxLength={3000}
                        value={task.description}
                        onChange={(event) =>
                          updateTask(stageIndex, taskIndex, {
                            description: event.target.value,
                          })
                        }
                        className={`${input} mt-1 w-full`}
                      />
                    </label>
                    <label className="text-xs font-medium">
                      Task type
                      <select
                        value={task.kind}
                        onChange={(event) =>
                          updateTask(stageIndex, taskIndex, {
                            kind: event.target.value,
                          })
                        }
                        className={`${select} mt-1`}
                      >
                        {[
                          "GENERAL",
                          "EMPLOYEE_PROFILE",
                          "TRAINING",
                          "PAYROLL",
                          "IT_ACCESS",
                        ].map((value) => (
                          <option key={value} value={value}>
                            {lifecycleStatusLabel(value)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="text-xs font-medium">
                      Priority
                      <select
                        value={task.priority}
                        onChange={(event) =>
                          updateTask(stageIndex, taskIndex, {
                            priority: event.target.value,
                          })
                        }
                        className={`${select} mt-1`}
                      >
                        {["LOW", "NORMAL", "HIGH", "URGENT"].map((value) => (
                          <option key={value} value={value}>
                            {lifecycleStatusLabel(value)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="text-xs font-medium">
                      Due after (days)
                      <input
                        type="number"
                        min={0}
                        max={365}
                        value={task.dueDays}
                        onChange={(event) =>
                          updateTask(stageIndex, taskIndex, {
                            dueDays: Number(event.target.value),
                          })
                        }
                        className={`${input} mt-1 w-full`}
                      />
                    </label>
                    <label className="text-xs font-medium">
                      Assign to
                      <select
                        value={task.assignee}
                        onChange={(event) =>
                          updateTask(stageIndex, taskIndex, {
                            assignee: event.target.value,
                          })
                        }
                        className={`${select} mt-1`}
                      >
                        <option value="INITIATOR">Workflow initiator</option>
                        <option value="EMPLOYEE">Employee</option>
                        <option value="MANAGER">Reporting manager</option>
                        <option value="UNASSIGNED">Unassigned</option>
                      </select>
                    </label>
                    <label className="flex items-center gap-2 text-xs font-medium">
                      <input
                        type="checkbox"
                        checked={task.required}
                        onChange={(event) =>
                          updateTask(stageIndex, taskIndex, {
                            required: event.target.checked,
                          })
                        }
                      />
                      Required to complete workflow
                    </label>
                    {stage.tasks.length > 1 && (
                      <button
                        type="button"
                        onClick={() =>
                          setStages((items) =>
                            items.map((current, i) =>
                              i === stageIndex
                                ? {
                                    ...current,
                                    tasks: current.tasks.filter(
                                      (_, j) => j !== taskIndex,
                                    ),
                                  }
                                : current,
                            ),
                          )
                        }
                        className="justify-self-start text-xs text-red-700 hover:underline"
                      >
                        Remove task
                      </button>
                    )}
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() =>
                    updateStage(stageIndex, {
                      tasks: [...stage.tasks, blankTask()],
                    })
                  }
                  className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add task
                </button>
              </div>
              {stages.length > 1 && (
                <button
                  type="button"
                  onClick={() =>
                    setStages((items) =>
                      items.filter((_, i) => i !== stageIndex),
                    )
                  }
                  className="mt-3 text-xs text-red-700 hover:underline"
                >
                  Remove stage
                </button>
              )}
            </fieldset>
          ))}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={stages.length >= 10}
              onClick={() =>
                setStages((items) => [...items, blankStage(items.length)])
              }
              className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm hover:bg-muted"
            >
              <Plus className="h-4 w-4" />
              Add stage
            </button>
            <button
              disabled={busy || !name.trim()}
              className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground"
            >
              {busy ? "Saving..." : editingTemplateId ? "Save changes" : "Save template"}
            </button>
            {editingTemplateId && (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setEditingTemplateId(null);
                  setName("");
                  setDescription("");
                  setStages([blankStage(0)]);
                }}
                className="rounded-lg border border-border px-4 py-2 text-sm"
              >
                Cancel edit
              </button>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            Document and asset-return tasks are generated from employee records.
            Training, account access, and payroll are linked to their existing
            modules.
          </p>
        </form>
      </section>

      <section className="rounded-2xl border border-border bg-card p-5 shadow-sm">
        <h2 className="font-semibold">Existing templates</h2>
        <div className="mt-3 divide-y divide-border">
          {templates.map((template) => (
            <article
              key={template.id}
              className="flex flex-wrap items-center gap-3 py-4"
            >
              <div className="min-w-[220px] flex-1">
                <h3 className="font-semibold">{template.name}</h3>
                <p className="mt-1 text-xs text-muted-foreground">
                  {lifecycleStatusLabel(template.type)} ·{" "}
                  {template.definition.stages.length} stages ·{" "}
                  {template.definition.stages.reduce(
                    (count, stage) => count + stage.tasks.length,
                    0,
                  )}{" "}
                  tasks
                </p>
                {template.description && (
                  <p className="mt-1 text-sm text-muted-foreground">
                    {template.description}
                  </p>
                )}
              </div>
              <span
                className={`rounded-full px-2.5 py-1 text-xs ${template.isActive ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200" : "bg-muted text-muted-foreground"}`}
              >
                {template.isActive ? "Active" : "Inactive"}
              </span>
              <button
                type="button"
                disabled={busy}
                onClick={() => edit(template)}
                className="rounded-lg border border-border px-3 py-2 text-sm hover:bg-muted disabled:opacity-50"
              >
                Edit
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void toggle(template)}
                className="rounded-lg border border-border px-3 py-2 text-sm hover:bg-muted disabled:opacity-50"
              >
                {template.isActive ? "Deactivate" : "Activate"}
              </button>
            </article>
          ))}
          {!templates.length && (
            <p className="py-6 text-sm text-muted-foreground">
              No lifecycle templates have been created.
            </p>
          )}
        </div>
      </section>
    </main>
  );
}
