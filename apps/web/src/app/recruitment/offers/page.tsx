'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import { apiFetch } from '@/lib/http';
import { localDateInputValue } from '@/lib/date-input';

interface Candidate { id: string; firstName: string; lastName: string; }
interface Job { id: string; title: string; }
interface Employee { id: string; employeeId: string; user: { firstName: string; lastName: string; }; }
interface Offer {
  id: string;
  designation: string;
  salary: string;
  currency?: string;
  joiningDate: string;
  expiryDate: string;
  status: string;
  linkedEmployeeProfileId: string | null;
  candidate: Candidate & { email: string };
  jobOpeningId: string | null;
  onboardingRequired?: boolean;
}

function messageFrom(body: unknown, fallback: string) {
  if (typeof body === 'object' && body !== null && 'message' in body) {
    const message = (body as { message?: unknown }).message;
    if (typeof message === 'string') return message;
    if (Array.isArray(message)) return message.join(', ');
  }
  return fallback;
}

function dateAfterDays(days: number) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return localDateInputValue(date);
}

function dateOffset(value: string, days: number) {
  const date = new Date(`${value}T00:00:00`);
  date.setDate(date.getDate() + days);
  return localDateInputValue(date);
}

export default function RecruitmentOffersPage() {
  const [offers, setOffers] = useState<Offer[]>([]);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [eligibleEmployees, setEligibleEmployees] = useState<Record<string, Employee[]>>({});
  const [candidateId, setCandidateId] = useState('');
  const [jobOpeningId, setJobOpeningId] = useState('');
  const [designation, setDesignation] = useState('');
  const [salary, setSalary] = useState('');
  const [joiningDate, setJoiningDate] = useState(() => dateAfterDays(30));
  const [expiryDate, setExpiryDate] = useState(() => dateAfterDays(7));
  const [employeeChoices, setEmployeeChoices] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      const responses = await Promise.all([
        apiFetch('/recruitment/offers'),
        apiFetch('/recruitment/candidates?page=1&pageSize=100'),
        apiFetch('/recruitment/job-openings?isArchived=false'),
      ]);
      const bodies: unknown[] = await Promise.all(responses.map((response) => response.json()));
      const failed = responses.findIndex((response) => !response.ok);
      if (failed >= 0) throw new Error(messageFrom(bodies[failed], `Request failed (${responses[failed]?.status})`));
      setOffers(bodies[0] as Offer[]);
      setCandidates((bodies[1] as { items: Candidate[] }).items);
      setJobs((bodies[2] as { items: Job[] }).items);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to load offers.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function createOffer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const response = await apiFetch('/recruitment/offers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          candidateId,
          jobOpeningId: jobOpeningId || undefined,
          designation,
          salary,
          joiningDate: new Date(`${joiningDate}T00:00:00`).toISOString(),
          expiryDate: new Date(`${expiryDate}T00:00:00`).toISOString(),
        }),
      });
      const body: unknown = await response.json();
      if (!response.ok) throw new Error(messageFrom(body, `Request failed (${response.status})`));
      setCandidateId('');
      setJobOpeningId('');
      setDesignation('');
      setSalary('');
      setJoiningDate(dateAfterDays(30));
      setExpiryDate(dateAfterDays(7));
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to create offer.');
    } finally {
      setBusy(false);
    }
  }

  async function setStatus(offer: Offer, status: 'ACCEPTED' | 'REJECTED') {
    if (!window.confirm(`${status === 'ACCEPTED' ? 'Accept' : 'Reject'} this offer?`)) return;
    setBusy(true);
    setError('');
    try {
      const response = await apiFetch(`/recruitment/offers/${offer.id}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      });
      const body: unknown = await response.json();
      if (!response.ok) throw new Error(messageFrom(body, `Request failed (${response.status})`));
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to update offer.');
    } finally {
      setBusy(false);
    }
  }

  async function linkEmployee(offer: Offer) {
    const employeeProfileId = employeeChoices[offer.id];
    if (!employeeProfileId) return;
    setBusy(true);
    setError('');
    try {
      const response = await apiFetch(`/recruitment/offers/${offer.id}/link-employee`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ employeeProfileId }),
      });
      const body: unknown = await response.json();
      if (!response.ok) throw new Error(messageFrom(body, `Request failed (${response.status})`));
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to link the onboarded employee.');
    } finally {
      setBusy(false);
    }
  }

  async function findEligibleEmployees(offer: Offer) {
    setBusy(true);
    setError('');
    try {
      const response = await apiFetch(`/recruitment/offers/${offer.id}/eligible-employees`);
      const body: unknown = await response.json();
      if (!response.ok) throw new Error(messageFrom(body, `Request failed (${response.status})`));
      setEligibleEmployees((current) => ({ ...current, [offer.id]: body as Employee[] }));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to find an onboarded employee match.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="space-y-6">
      <header>
        <h1 className="text-2xl font-semibold text-slate-900">Job offers</h1>
        <p className="mt-1 text-sm text-slate-500">Record offer decisions. Accepted offers link only to an already-onboarded employee with the candidate email.</p>
      </header>
      {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      <form onSubmit={createOffer} className="grid gap-3 rounded-xl border border-slate-200 bg-white p-5 sm:grid-cols-2 xl:grid-cols-3">
        <h2 className="font-semibold sm:col-span-2 xl:col-span-3">Create offer</h2>
        <label className="grid gap-1 text-sm">Candidate
          <select required value={candidateId} onChange={(event) => setCandidateId(event.target.value)} className="rounded-md border px-3 py-2">
            <option value="">Select candidate</option>
            {candidates.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.firstName} {candidate.lastName}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-sm">Job opening
          <select value={jobOpeningId} onChange={(event) => setJobOpeningId(event.target.value)} className="rounded-md border px-3 py-2">
            <option value="">No associated opening</option>
            {jobs.map((job) => <option key={job.id} value={job.id}>{job.title}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-sm">Designation
          <input required value={designation} onChange={(event) => setDesignation(event.target.value)} className="rounded-md border px-3 py-2" />
        </label>
        <label className="grid gap-1 text-sm">Offer salary
          <input required type="number" min="0.01" step="0.01" value={salary} onChange={(event) => setSalary(event.target.value)} className="rounded-md border px-3 py-2" />
        </label>
        <label className="grid gap-1 text-sm">Joining date
          <input required type="date" min={expiryDate ? dateOffset(expiryDate, 1) : localDateInputValue()} value={joiningDate} onChange={(event) => setJoiningDate(event.target.value)} className="rounded-md border px-3 py-2" />
        </label>
        <label className="grid gap-1 text-sm">Offer expiry
          <input required type="date" min={localDateInputValue()} max={joiningDate ? dateOffset(joiningDate, -1) : undefined} value={expiryDate} onChange={(event) => setExpiryDate(event.target.value)} className="rounded-md border px-3 py-2" />
        </label>
        <button disabled={busy || !candidates.length} className="rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
          Create offer
        </button>
      </form>

      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        {loading ? <p className="p-5 text-sm text-slate-500">Loading offers…</p> : offers.length === 0 ? (
          <p className="p-5 text-sm text-slate-500">No offers found.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {offers.map((offer) => (
              <li key={offer.id} className="space-y-3 p-5">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="font-medium text-slate-900">{offer.candidate.firstName} {offer.candidate.lastName} · {offer.designation}</p>
                    <p className="text-sm text-slate-500">{offer.candidate.email} · {offer.salary} · joins {new Date(offer.joiningDate).toLocaleDateString()}</p>
                    <p className="mt-1 text-xs text-slate-500">{offer.status}{offer.linkedEmployeeProfileId ? ' · linked to employee' : offer.status === 'ACCEPTED' ? ' · onboarding required' : ''}</p>
                  </div>
                  {offer.status === 'PENDING' && (
                    <div className="flex gap-2">
                      <button disabled={busy} onClick={() => void setStatus(offer, 'ACCEPTED')} className="rounded-md border px-3 py-1.5 text-sm disabled:opacity-50">Accept</button>
                      <button disabled={busy} onClick={() => void setStatus(offer, 'REJECTED')} className="rounded-md border border-red-200 px-3 py-1.5 text-sm text-red-700 disabled:opacity-50">Reject</button>
                    </div>
                  )}
                </div>
                {offer.status === 'ACCEPTED' && !offer.linkedEmployeeProfileId && (
                  <div className="flex flex-col gap-2 sm:flex-row">
                    {!eligibleEmployees[offer.id] && (
                      <button disabled={busy} onClick={() => void findEligibleEmployees(offer)} className="rounded-md border px-3 py-2 text-sm disabled:opacity-50">
                        Find onboarded employee
                      </button>
                    )}
                    {eligibleEmployees[offer.id]?.length === 0 && (
                      <p className="self-center text-sm text-slate-500">No same-organization employee has this email yet. Complete onboarding, then try again.</p>
                    )}
                    {!!eligibleEmployees[offer.id]?.length && (
                      <>
                    <select
                      aria-label="Select onboarded employee to link"
                      value={employeeChoices[offer.id] ?? ''}
                      onChange={(event) => setEmployeeChoices((current) => ({ ...current, [offer.id]: event.target.value }))}
                      className="rounded-md border px-3 py-2 text-sm"
                    >
                      <option value="">Select existing employee profile</option>
                      {eligibleEmployees[offer.id]?.map((employee) => (
                        <option key={employee.id} value={employee.id}>{employee.employeeId} · {employee.user.firstName} {employee.user.lastName}</option>
                      ))}
                    </select>
                    <button disabled={busy || !employeeChoices[offer.id]} onClick={() => void linkEmployee(offer)} className="rounded-md border px-3 py-2 text-sm disabled:opacity-50">
                      Link existing employee
                    </button>
                      </>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
