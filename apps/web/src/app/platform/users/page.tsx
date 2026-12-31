'use client';

import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import * as P from '@/lib/platform';
import { useAuth } from '@/lib/use-auth';

export default function PlatformUsersPage() {
  const searchParams = useSearchParams();
  const { user: authUser } = useAuth();
  const canManageUsers = authUser?.permissions.includes('platform.users.manage') ?? false;
  const [users, setUsers] = useState<P.PlatformUserRecord[]>([]);
  const [roles, setRoles] = useState<{ id: string; key: string; name: string }[]>([]);
  const [search, setSearch] = useState(() => searchParams?.get('search') ?? '');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const [editing, setEditing] = useState<P.PlatformUserRecord | null>(null);
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [roleId, setRoleId] = useState('');
  const [saving, setSaving] = useState(false);
  const [resetBusyId, setResetBusyId] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const [u, r] = await Promise.all([P.fetchPlatformUsers({ search, pageSize: 50 }), P.fetchPlatformRoles()]);
      setUsers(u.data);
      setRoles(r);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load platform users');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const openEdit = (u: P.PlatformUserRecord) => {
    setEditing(u);
    setFirstName(u.firstName);
    setLastName(u.lastName);
    setRoleId(u.platformRoleId || '');
    setMessage(null);
    setError(null);
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      await P.updatePlatformUser(editing.id, { firstName, lastName, platformRoleId: roleId || undefined });
      setMessage('Platform user updated.');
      setEditing(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update user');
    } finally {
      setSaving(false);
    }
  };

  const toggleStatus = async (u: P.PlatformUserRecord) => {
    if (!confirm(`${u.isActive ? 'Deactivate' : 'Activate'} this platform user?`)) return;
    try {
      await P.updatePlatformUserStatus(u.id, !u.isActive);
      setMessage('Platform user status updated.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update status');
    }
  };

  const resetPassword = async (u: P.PlatformUserRecord) => {
    if (!window.confirm(`Send a secure, time-limited password reset link to ${u.email}?`)) return;
    setResetBusyId(u.id); setError(null); setMessage(null);
    try { await P.resetPlatformUserPassword(u.id); setMessage(`A password reset request was accepted for ${u.email}. If delivery is configured, a time-limited link will arrive by email.`); }
    catch (err) { setError(err instanceof Error ? err.message : 'Could not initiate password reset'); }
    finally { setResetBusyId(null); }
  };

  const date = (value?: string | null) => value ? new Date(value).toLocaleString() : 'Never';

  if (loading) return <div className="text-sm text-slate-500">Loading platform users...</div>;

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Platform users</h1>
      {error && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}
      {message && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700">{message}</div>}

      <div className="flex gap-3">
        <input placeholder="Search users" value={search} onChange={(e) => setSearch(e.target.value)} className="rounded-lg border border-slate-200 px-3 py-2 text-sm" />
        <button onClick={load} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white">Search</button>
      </div>

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-card">
        {users.length === 0 ? <div className="px-4 py-8 text-sm text-slate-500">No platform users found.</div> : (
          <div className="overflow-x-auto">
            <table className="min-w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wider text-slate-500">
                <tr><th className="px-4 py-3">Name</th><th className="px-4 py-3">Email</th><th className="px-4 py-3">Role</th><th className="px-4 py-3">Last login</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Actions</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {users.map((u) => (
                  <tr key={u.id} className="hover:bg-slate-50/60">
                    <td className="px-4 py-3">{u.firstName} {u.lastName}</td>
                    <td className="px-4 py-3">{u.email}</td>
                    <td className="px-4 py-3">{u.platformRole?.name ?? u.platformRoleId}</td>
                    <td className="px-4 py-3">{date(u.lastLoginAt)}</td>
                    <td className="px-4 py-3">{u.isActive ? 'Active' : 'Inactive'}</td>
                    <td className="px-4 py-3 flex gap-2">
                      <button onClick={() => openEdit(u)} className="text-blue-600">Edit</button>
                      {canManageUsers && <button type="button" disabled={!u.isActive || resetBusyId === u.id} onClick={() => void resetPassword(u)} className="text-blue-600 disabled:opacity-50">{resetBusyId === u.id ? 'Sending…' : 'Reset password'}</button>}
                      <button onClick={() => toggleStatus(u)} className={u.isActive ? 'text-red-600' : 'text-emerald-600'}>{u.isActive ? 'Deactivate' : 'Activate'}</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {editing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <form onSubmit={save} className="w-full max-w-md space-y-4 rounded-xl bg-white p-6 shadow-xl">
            <h2 className="text-lg font-semibold text-slate-900">Edit platform user</h2>
            <input value={firstName} onChange={(e) => setFirstName(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" required />
            <input value={lastName} onChange={(e) => setLastName(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" required />
            <select value={roleId} onChange={(e) => setRoleId(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm">
              <option value="">Select platform role</option>
              {roles.map((r) => <option key={r.id} value={r.id}>{r.name} ({r.key})</option>)}
            </select>
            <div className="flex gap-2">
              <button disabled={saving} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-60">{saving ? 'Saving...' : 'Save'}</button>
              <button type="button" onClick={() => setEditing(null)} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium">Cancel</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
