'use client';

import { useCallback, useEffect, useState } from 'react';
import * as P from '@/lib/platform';

function date(value?: string | null) {
  return value ? new Date(value).toLocaleString() : '—';
}

function deliveryLabel(status?: string) {
  if (!status || status === 'NOT_SENT') return 'Not sent';
  if (status === 'SENT') return 'Accepted by provider';
  if (status === 'PENDING' || status === 'PROCESSING' || status === 'RETRYING') return 'Queued';
  return status.toLowerCase().replaceAll('_', ' ');
}

export default function PlatformInvitationsPage() {
  const [invitations, setInvitations] = useState<Array<P.PlatformInvitation & P.PlatformInvitationDelivery>>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try { setInvitations(await P.fetchPlatformInvitations()); }
    catch (err) { setError(err instanceof Error ? err.message : 'Failed to load invitations'); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const copyLink = async (invitation: P.PlatformInvitation) => {
    setBusyId(invitation.id); setError(null); setMessage(null);
    try {
      const result = await P.issuePlatformInvitationLink(invitation.id);
      await navigator.clipboard.writeText(result.activationUrl);
      setMessage(`A fresh activation link for ${invitation.email} was copied. It expires ${date(result.expiresAt)}.`);
      await load();
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not issue or copy the invitation link'); }
    finally { setBusyId(null); }
  };

  const resend = async (invitation: P.PlatformInvitation) => {
    setBusyId(invitation.id); setError(null); setMessage(null);
    try {
      const result = await P.resendPlatformInvitation(invitation.id);
      setMessage(result.emailDelivery.status === 'SENT'
        ? `The email provider accepted a fresh invitation for ${invitation.email}.`
        : `A fresh invitation for ${invitation.email} was queued. Current status: ${deliveryLabel(result.emailDelivery.status)}.`);
      await load();
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not resend the invitation'); }
    finally { setBusyId(null); }
  };

  const reinvite = async (invitation: P.PlatformInvitation) => {
    if (!window.confirm(`Create a fresh invitation for ${invitation.email}? Any previous invitation token will remain invalid.`)) return;
    setBusyId(invitation.id); setError(null); setMessage(null);
    try {
      const result = await P.reinviteOrganizationUser(invitation.id);
      await navigator.clipboard.writeText(result.activationUrl);
      setMessage(`A new invitation was created and emailed to ${invitation.email}; its link was copied. Delivery: ${deliveryLabel(result.emailDelivery.status)}. Expires ${date(result.expiresAt)}.`);
      await load();
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not create a new invitation'); }
    finally { setBusyId(null); }
  };

  const resetOwnerPassword = async (invitation: P.PlatformInvitation) => {
    if (!window.confirm(`Send a time-limited password reset link to ${invitation.email}?`)) return;
    setBusyId(invitation.id); setError(null); setMessage(null);
    try {
      await P.resetOrganizationInvitationOwner(invitation.id);
      setMessage(`A password reset link was queued for ${invitation.email}.`);
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not send the password reset link'); }
    finally { setBusyId(null); }
  };

  const revoke = async (invitation: P.PlatformInvitation) => {
    if (!window.confirm(`Revoke the pending invitation for ${invitation.email}?`)) return;
    setBusyId(invitation.id); setError(null); setMessage(null);
    try { await P.revokePlatformInvitation(invitation.id, 'Revoked by platform admin'); setMessage(`Invitation for ${invitation.email} revoked.`); await load(); }
    catch (err) { setError(err instanceof Error ? err.message : 'Failed to revoke invitation'); }
    finally { setBusyId(null); }
  };

  if (loading && invitations.length === 0) return <div className="text-sm text-muted-foreground">Loading invitations…</div>;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3"><div><h1 className="text-2xl font-semibold tracking-tight">Member invitation history</h1><p className="mt-1 text-sm text-muted-foreground">Review organization invitations and their email queue status. Provider acceptance does not confirm inbox delivery.</p></div><button type="button" onClick={() => void load()} disabled={loading} className="rounded-lg border border-border px-3 py-2 text-sm disabled:opacity-50">{loading ? 'Refreshing…' : 'Refresh status'}</button></div>
      {error && <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</div>}
      {message && <div role="status" className="rounded-lg border border-border bg-muted px-3 py-2 text-sm">{message}</div>}

      <div className="overflow-hidden rounded-xl border border-border bg-card shadow-card">
        {invitations.length === 0 ? <div className="px-4 py-8 text-sm text-muted-foreground">No invitations.</div> : (
          <div className="overflow-x-auto">
            <table className="min-w-full text-left text-sm">
              <thead className="bg-muted text-xs uppercase tracking-wider text-muted-foreground">
                <tr><th className="px-4 py-3">Recipient</th><th className="px-4 py-3">Organization</th><th className="px-4 py-3">Role</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Created</th><th className="px-4 py-3">Expires</th><th className="px-4 py-3">Last email attempt</th><th className="px-4 py-3">Email status</th><th className="px-4 py-3">Actions</th></tr>
              </thead>
              <tbody className="divide-y divide-border">
                {invitations.map((invitation) => {
                  const eligible = invitation.status === 'PENDING';
                  const closed = ['REVOKED', 'EXPIRED', 'FAILED'].includes(invitation.status) || (invitation.status === 'PENDING' && invitation.deliveryStatus === 'FAILED');
                  const busy = busyId === invitation.id;
                  return <tr key={invitation.id} className="hover:bg-muted/50">
                    <td className="whitespace-nowrap px-4 py-3">{invitation.email}</td>
                    <td className="px-4 py-3">{invitation.organization?.name ?? invitation.organizationId}</td>
                    <td className="px-4 py-3">{invitation.role?.name ?? 'Unassigned'}</td>
                    <td className="px-4 py-3">{invitation.status}</td>
                    <td className="whitespace-nowrap px-4 py-3">{date(invitation.createdAt)}</td>
                    <td className="whitespace-nowrap px-4 py-3">{date(invitation.expiresAt)}</td>
                    <td className="whitespace-nowrap px-4 py-3">{date(invitation.lastEmailAttemptAt)}</td>
                    <td className="px-4 py-3"><span>{deliveryLabel(invitation.deliveryStatus)}</span>{invitation.deliveryFailureMessage && <p className="mt-1 max-w-xs whitespace-normal text-xs text-destructive" title={invitation.deliveryFailureReason ?? undefined}>{invitation.deliveryFailureMessage}</p>}</td>
                    <td className="whitespace-nowrap px-4 py-3"><div className="flex gap-3">
                      {eligible && !closed && <button type="button" disabled={busy} onClick={() => void copyLink(invitation)} className="font-medium text-primary underline disabled:opacity-50">{busy ? 'Working…' : 'Copy invite link'}</button>}
                      {eligible && !closed && <button type="button" disabled={busy} onClick={() => void resend(invitation)} className="font-medium text-primary underline disabled:opacity-50">Resend</button>}
                      {eligible && !closed && <button type="button" disabled={busy} onClick={() => void revoke(invitation)} className="font-medium text-destructive underline disabled:opacity-50">Revoke</button>}
                      {closed && <button type="button" disabled={busy} onClick={() => void reinvite(invitation)} className="font-medium text-primary underline disabled:opacity-50">{busy ? 'Working…' : 'Re-invite / create new invite'}</button>}
                      {invitation.status === 'REDEEMED' && invitation.role?.key === 'org_admin' && <button type="button" disabled={busy} onClick={() => void resetOwnerPassword(invitation)} className="font-medium text-primary underline disabled:opacity-50">Reset owner password</button>}
                    </div></td>
                  </tr>;
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
