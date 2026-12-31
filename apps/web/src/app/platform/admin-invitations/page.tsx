'use client';

import { useEffect, useState } from 'react';
import * as P from '@/lib/platform';

export default function PlatformAdminInvitationsPage() {
  const [invitations, setInvitations] = useState<P.PlatformAdminInvitation[]>([]);
  const [roles, setRoles] = useState<{ id: string; key: string; name: string }[]>([]);
  const [email, setEmail] = useState('');
  const [roleId, setRoleId] = useState('');
  const [expiresInDays, setExpiresInDays] = useState(7);
  const [status, setStatus] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [devToken, setDevToken] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const [invs, r] = await Promise.all([P.fetchPlatformAdminInvitations({ status: status || undefined }), P.fetchPlatformRoles()]);
      setInvitations(invs.data);
      setRoles(r.filter((role) => role.key === 'platform_admin'));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load invitations');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, [status]);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);
    setDevToken(null);
    try {
      if (!roles.some((role) => role.id === roleId && role.key === 'platform_admin')) throw new Error('Select a valid platform role.');
      const result = await P.createPlatformAdminInvitation({ email, platformRoleId: roleId, expiresInDays });
      setMessage('Platform invitation created.');
      if (result.invitationToken) setDevToken(result.invitationToken);
      setEmail('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create invitation');
    }
  };

  const revoke = async (id: string) => {
    if (!confirm('Revoke this platform invitation?')) return;
    try {
      await P.revokePlatformAdminInvitation(id, 'Revoked by platform administrator');
      setMessage('Invitation revoked.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to revoke invitation');
    }
  };

  const copyLink = async () => {
    if (!devToken) return;
    const link = `${window.location.origin}/accept-platform-invitation#token=${devToken}`;
    await navigator.clipboard.writeText(link);
    setMessage('Invitation link copied.');
  };

  if (loading) return <div className="text-sm text-slate-500">Loading platform invitations...</div>;

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Platform admin invitations</h1>
      {error && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}
      {message && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700">{message}</div>}
      {devToken && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
          <p className="font-medium">Development invitation link (shown once)</p>
          <p className="mt-1 break-all">{`${typeof window !== 'undefined' ? window.location.origin : ''}/accept-platform-invitation#token=${devToken}`}</p>
          <button onClick={copyLink} className="mt-2 rounded-lg bg-amber-600 px-3 py-1 text-xs font-medium text-white">Copy link</button>
        </div>
      )}

      <form onSubmit={create} className="grid gap-3 rounded-xl border border-slate-200 bg-white p-5 shadow-card sm:grid-cols-4">
        <input placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} className="rounded-lg border border-slate-200 px-3 py-2 text-sm" required />
        <select value={roleId} onChange={(e) => setRoleId(e.target.value)} className="rounded-lg border border-slate-200 px-3 py-2 text-sm" required>
          <option value="">Select platform role</option>
          {roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select>
        <label className="grid gap-1 text-xs font-medium text-slate-600">Expires in days<input aria-label="Expires in days" type="number" min={1} max={30} value={expiresInDays} onChange={(e) => setExpiresInDays(Number(e.target.value))} className="rounded-lg border border-slate-200 px-3 py-2 text-sm" required /></label>
        <button className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white">Create invitation</button>
      </form>

      <select value={status} onChange={(e) => setStatus(e.target.value)} className="rounded-lg border border-slate-200 px-3 py-2 text-sm">
        <option value="">All statuses</option>
        <option value="PENDING">Pending</option>
        <option value="REDEEMED">Redeemed</option>
        <option value="EXPIRED">Expired</option>
        <option value="REVOKED">Revoked</option>
      </select>

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-card">
        {invitations.length === 0 ? <div className="px-4 py-8 text-sm text-slate-500">No platform invitations.</div> : (
          <div className="overflow-x-auto">
            <table className="min-w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wider text-slate-500">
                <tr><th className="px-4 py-3">Email</th><th className="px-4 py-3">Role</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Expires</th><th className="px-4 py-3">Action</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {invitations.map((i) => (
                  <tr key={i.id} className="hover:bg-slate-50/60">
                    <td className="px-4 py-3">{i.email}</td>
                    <td className="px-4 py-3">{i.platformRole?.name ?? i.platformRoleId}</td>
                    <td className="px-4 py-3">{i.status}</td>
                    <td className="px-4 py-3">{i.expiresAt.slice(0, 10)}</td>
                    <td className="px-4 py-3">{i.status === 'PENDING' && <button onClick={() => revoke(i.id)} className="text-red-600">Revoke</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
