'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import { apiFetch } from '@/lib/http';
import { localDateTimeInputValue } from '@/lib/date-input';

interface Application {
  id: string;
  stage: string;
  candidate: { firstName: string; lastName: string };
  jobOpening: { title: string };
}

const INTERVIEW_ELIGIBLE_STAGES = new Set(['SHORTLISTED', 'INTERVIEW']);
interface Interview {
  id: string;
  title: string;
  scheduledAt: string;
  status: string;
  candidate: { firstName: string; lastName: string } | null;
  jobOpening: { title: string } | null;
  feedbackEntries: Array<{ id: string; rating: number; feedback: string | null }>;
}

function messageFrom(body: unknown, fallback: string) {
  if (typeof body === 'object' && body !== null && 'message' in body) {
    const message = (body as { message?: unknown }).message;
    if (typeof message === 'string') return message;
    if (Array.isArray(message)) return message.join(', ');
  }
  return fallback;
}

export default function RecruitmentInterviewsPage() {
  const [interviews, setInterviews] = useState<Interview[]>([]);
  const [applications, setApplications] = useState<Application[]>([]);
  const [applicationId, setApplicationId] = useState('');
  const [scheduledAt, setScheduledAt] = useState(localDateTimeInputValue());
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      const responses = await Promise.all([apiFetch('/recruitment/interviews'), apiFetch('/recruitment/applications')]);
      const bodies: unknown[] = await Promise.all(responses.map((response) => response.json()));
      const failed = responses.findIndex((response) => !response.ok);
      if (failed >= 0) throw new Error(messageFrom(bodies[failed], `Request failed (${responses[failed]?.status})`));
      setInterviews(bodies[0] as Interview[]);
      setApplications(
        (bodies[1] as Application[]).filter((application) =>
          INTERVIEW_ELIGIBLE_STAGES.has(application.stage),
        ),
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to load interviews.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function schedule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const application = applications.find((item) => item.id === applicationId);
    if (!application) return;
    setBusy(true);
    setError('');
    try {
      const response = await apiFetch('/recruitment/interviews', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          applicationId,
          title: `${application.jobOpening.title} interview`,
          scheduledAt: new Date(scheduledAt).toISOString(),
          mode: 'video',
          locationOrLink: '',
        }),
      });
      const body: unknown = await response.json();
      if (!response.ok) throw new Error(messageFrom(body, `Request failed (${response.status})`));
      setApplicationId('');
      setScheduledAt(localDateTimeInputValue());
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to schedule interview.');
    } finally {
      setBusy(false);
    }
  }

  async function provideFeedback(interview: Interview) {
    const rawRating = window.prompt('Interview rating (1–5)');
    if (rawRating === null) return;
    const rating = Number(rawRating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      setError('Rating must be a whole number from 1 to 5.');
      return;
    }
    const feedback = window.prompt('Feedback (optional)') ?? '';
    setBusy(true);
    setError('');
    try {
      const response = await apiFetch(`/recruitment/interviews/${interview.id}/feedback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rating, feedback: feedback || undefined }),
      });
      const body: unknown = await response.json();
      if (!response.ok) throw new Error(messageFrom(body, `Request failed (${response.status})`));
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to submit interview feedback.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="space-y-6">
      <header>
        <h1 className="text-2xl font-semibold text-slate-900">Interviews</h1>
        <p className="mt-1 text-sm text-slate-500">Schedule interviews for existing applications and record interviewer feedback.</p>
      </header>
      {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      <form onSubmit={schedule} className="grid gap-3 rounded-xl border border-slate-200 bg-white p-5 sm:grid-cols-3">
        <label className="grid gap-1 text-sm">Application
          <select required value={applicationId} onChange={(event) => setApplicationId(event.target.value)} className="rounded-md border px-3 py-2">
            <option value="">Select application</option>
            {applications.map((item) => (
              <option key={item.id} value={item.id}>{item.candidate.firstName} {item.candidate.lastName} · {item.jobOpening.title}</option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm">Scheduled time
          <input required type="datetime-local" value={scheduledAt} onChange={(event) => setScheduledAt(event.target.value)} className="rounded-md border px-3 py-2" />
        </label>
        <button disabled={busy || loading || !applications.length} className="self-end rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
          Schedule video interview
        </button>
        {!loading && applications.length === 0 && (
          <p className="text-sm text-slate-500 sm:col-span-3">
            No shortlisted or interviewing applications are available. Move an application to one of these stages before scheduling an interview.
          </p>
        )}
      </form>

      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        {loading ? <p className="p-5 text-sm text-slate-500">Loading interviews…</p> : interviews.length === 0 ? (
          <p className="p-5 text-sm text-slate-500">No interviews scheduled.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {interviews.map((interview) => (
              <li key={interview.id} className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="font-medium text-slate-900">{interview.title}</p>
                  <p className="text-sm text-slate-500">
                    {interview.candidate ? `${interview.candidate.firstName} ${interview.candidate.lastName}` : 'Candidate'} · {interview.jobOpening?.title ?? 'Job opening'} · {new Date(interview.scheduledAt).toLocaleString()}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">{interview.status} · {interview.feedbackEntries.length} feedback entries</p>
                </div>
                <button disabled={busy} onClick={() => void provideFeedback(interview)} className="rounded-md border px-3 py-1.5 text-sm disabled:opacity-50">Add feedback</button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
