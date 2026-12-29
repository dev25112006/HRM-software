'use client';

import { useEffect, useState } from 'react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import * as L from '@/lib/leave';
import { fetchMe } from '@/lib/auth';
import { useRouter } from 'next/navigation';

export default function MyApplicationsPage() {
  const router = useRouter();
  const [items, setItems] = useState<L.LeaveApplication[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await L.fetchMyApplications({ page: 1, pageSize: 50 });
      setItems(res.data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load';
      if (msg.toLowerCase().includes('unauth') || msg.toLowerCase().includes('invalid token')) {
        window.location.href = '/login';
        return;
      }
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchMe().then((user) => { if (user.permissions.includes('leave.request') && ['employee', 'org_admin', 'hr_manager'].includes(user.role ?? '')) void load(); else router.replace('/leave'); })
      .catch(() => router.replace('/login'));
  }, [router]);

  const cancel = async (id: string) => {
    if (!confirm('Cancel this leave application?')) return;
    setMessage(null);
    try {
      await L.cancelApplication(id, 'Cancelled by the applicant');
      setMessage('Application cancelled.');
      load();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Cancellation failed');
    }
  };

  if (loading) return <div className="px-4 py-8 text-sm text-slate-500">Loading…</div>;
  if (error) return <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">My leave applications</h1>
        <p className="mt-1 text-sm text-slate-500">History and status of your leave requests.</p>
      </div>
      {message && <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700">{message}</div>}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-card">
        {items.length === 0 ? (
          <div className="px-4 py-8 text-sm text-slate-500">No applications found.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-4 py-3">Type</th>
                  <th className="px-4 py-3">Dates</th>
                  <th className="px-4 py-3">Days</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((a) => (
                  <tr key={a.id} className="hover:bg-slate-50/60">
                    <td className="px-4 py-3">{a.leaveType?.name ?? a.leaveTypeId}</td>
                    <td className="px-4 py-3">{a.startDate.slice(0, 10)} → {a.endDate.slice(0, 10)}</td>
                    <td className="px-4 py-3">{Number(a.daysRequested)}</td>
                    <td className="px-4 py-3">
                      <Badge variant={a.status === 'APPROVED' ? 'success' : a.status === 'REJECTED' ? 'danger' : a.status === 'CANCELLED' ? 'default' : 'warning'}>{a.status}</Badge>
                    </td>
                    <td className="px-4 py-3">
                      {(a.status === 'PENDING' || a.status === 'APPROVED') && (
                        <Button variant="outline" size="sm" onClick={() => cancel(a.id)}>Cancel</Button>
                      )}
                    </td>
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
