'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { apiFetch } from '@/lib/http';

type Location = { id: string; name: string; address: string | null; city: string | null; country: string | null; phone: string | null; email: string | null; isActive: boolean };
async function read<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => null) as { message?: unknown } | null;
  if (!response.ok) throw new Error(typeof body?.message === 'string' ? body.message : 'Location request failed.');
  return body as T;
}

export default function OrganizationLocationsPage() {
  const [locations, setLocations] = useState<Location[]>([]);
  const [form, setForm] = useState({ name: '', address: '', city: '', country: '', phone: '', email: '' });
  const [editingId, setEditingId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try { setLocations(await apiFetch('/employees/branches/management', { cache: 'no-store' }).then(read<Location[]>)); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Locations could not be loaded.'); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const submit = async (event: FormEvent) => {
    event.preventDefault(); setSaving(true); setError('');
    try {
      await apiFetch(editingId ? `/employees/branches/${editingId}` : '/employees/branches', { method: editingId ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form) }).then(read<Location>);
      setForm({ name: '', address: '', city: '', country: '', phone: '', email: '' }); setEditingId(null); setLoading(true); await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Location could not be saved.'); }
    finally { setSaving(false); }
  };
  return <section className="mx-auto max-w-6xl space-y-5">
    <header><p className="text-xs font-semibold uppercase tracking-wide text-primary">Organization setup</p><h1 className="mt-1 text-2xl font-bold">Locations</h1><p className="mt-1 text-sm text-muted-foreground">Add actual offices and addresses. Employees and departments can then be assigned to these locations.</p><Link href="/settings/departments" className="mt-3 inline-flex text-sm font-semibold text-primary hover:underline">Continue to departments</Link></header>
    {error && <p role="alert" className="rounded-lg border border-danger/30 bg-danger/5 p-3 text-sm text-danger">{error}</p>}
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <form onSubmit={(event) => void submit(event)} className="space-y-3 rounded-xl border border-border bg-card p-5"><h2 className="font-semibold">{editingId ? 'Edit location' : 'Add a location'}</h2>
        <label className="block text-sm">Location name<input required minLength={2} maxLength={120} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} className="mt-1 block h-10 w-full rounded-lg border border-border bg-background px-3" /></label>
        <label className="block text-sm">Street address<textarea maxLength={500} rows={2} value={form.address} onChange={(event) => setForm({ ...form, address: event.target.value })} className="mt-1 block w-full rounded-lg border border-border bg-background p-3" /></label>
        <div className="grid gap-3 sm:grid-cols-2"><label className="block text-sm">City<input maxLength={120} value={form.city} onChange={(event) => setForm({ ...form, city: event.target.value })} className="mt-1 block h-10 w-full rounded-lg border border-border bg-background px-3" /></label><label className="block text-sm">Country<input maxLength={120} value={form.country} onChange={(event) => setForm({ ...form, country: event.target.value })} className="mt-1 block h-10 w-full rounded-lg border border-border bg-background px-3" /></label></div>
        <div className="grid gap-3 sm:grid-cols-2"><label className="block text-sm">Phone<input type="tel" maxLength={40} value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} className="mt-1 block h-10 w-full rounded-lg border border-border bg-background px-3" /></label><label className="block text-sm">Contact email<input type="email" maxLength={254} value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} className="mt-1 block h-10 w-full rounded-lg border border-border bg-background px-3" /></label></div>
        <div className="flex gap-2"><button disabled={saving} className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">{saving ? 'Saving…' : editingId ? 'Save location' : 'Add location'}</button>{editingId && <button type="button" onClick={() => { setEditingId(null); setForm({ name: '', address: '', city: '', country: '', phone: '', email: '' }); }} className="rounded-lg border border-border px-4 py-2 text-sm">Cancel</button>}</div>
      </form>
      <section className="rounded-xl border border-border bg-card p-5"><h2 className="font-semibold">Existing locations</h2>{loading ? <p className="mt-4 text-sm text-muted-foreground">Loading locations…</p> : locations.length ? <ul className="mt-3 divide-y divide-border">{locations.map((location) => <li key={location.id} className="flex items-start justify-between gap-3 py-3"><div><p className="font-medium">{location.name} {!location.isActive && <span className="text-xs text-warning">· Inactive</span>}</p><p className="mt-1 text-sm text-muted-foreground">{[location.address, location.city, location.country].filter(Boolean).join(', ') || 'No address recorded'}</p>{(location.phone || location.email) && <p className="mt-1 text-xs text-muted-foreground">{[location.phone, location.email].filter(Boolean).join(' · ')}</p>}</div><button type="button" onClick={() => { setEditingId(location.id); setForm({ name: location.name, address: location.address ?? '', city: location.city ?? '', country: location.country ?? '', phone: location.phone ?? '', email: location.email ?? '' }); }} className="rounded-lg border border-border px-3 py-1.5 text-xs font-semibold">Edit</button></li>)}</ul> : <p className="mt-3 rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">No locations have been configured. Add an actual office location to continue.</p>}</section>
    </div>
  </section>;
}
