'use client';

import { useCallback, useEffect, useState } from 'react';

import { Button } from '@/components/ui/Button';

import { fetchDepartments, fetchEmployees } from '@/lib/employees';
import { useAuth } from '@/lib/use-auth';

import * as L from '@/lib/leave';

export default function LeaveBalancesPage() {
  const { user } = useAuth();
  const canManage = Boolean(user?.permissions.includes('leave.manage.balances'));

  const [balances, setBalances] = useState<L.LeaveBalance[]>([]);

  const [employees, setEmployees] = useState<{ id: string; name: string }[]>([]);
  const [departments, setDepartments] = useState<{ id: string; name: string }[]>([]);
  const [policies, setPolicies] = useState<L.DepartmentLeavePolicy[]>([]);

  const [leaveTypes, setLeaveTypes] = useState<L.LeaveType[]>([]);

  const [employeeId, setEmployeeId] = useState('');

  const [leaveTypeId, setLeaveTypeId] = useState('');

  const [loading, setLoading] = useState(true);

  const [error, setError] = useState<string | null>(null);

  const [message, setMessage] = useState<string | null>(null);

  const [adjusting, setAdjusting] = useState<L.LeaveBalance | null>(null);

  const [initializing, setInitializing] = useState(false);

  const [amount, setAmount] = useState('');

  const [reason, setReason] = useState('');

  const [txType, setTxType] = useState('ADJUSTMENT');
  const [policyDepartmentId, setPolicyDepartmentId] = useState('');
  const [policyLeaveTypeId, setPolicyLeaveTypeId] = useState('');
  const [policyYear, setPolicyYear] = useState(new Date().getFullYear());
  const [policyEntitlement, setPolicyEntitlement] = useState('');

  const load = useCallback(async () => {

    setLoading(true); setError(null);

    try {

      const params: Record<string, string | undefined> = {};

      if (employeeId) params.employeeId = employeeId;

      if (leaveTypeId) params.leaveTypeId = leaveTypeId;

      const bals = await L.fetchBalances({ ...params, pageSize: 100 });

      setBalances(bals.data);

      if (!employees.length) {

        const emps = await fetchEmployees({ pageSize: 100 });

        setEmployees(emps.data.map((e) => ({ id: e.id, name: `${e.user.firstName} ${e.user.lastName}` })));

      }

      if (!leaveTypes.length) {

        const types = await L.fetchLeaveTypes({ pageSize: 100 });

        setLeaveTypes(types.data);

      }
      if (canManage) {
        const [departmentRows, policyRows] = await Promise.all([fetchDepartments(), L.fetchDepartmentLeavePolicies(policyYear)]);
        setDepartments(departmentRows);
        setPolicies(policyRows);
      }

    } catch (err) {

      const msg = err instanceof Error ? err.message : 'Failed to load';

      if (msg.toLowerCase().includes('unauth') || msg.toLowerCase().includes('invalid token')) { window.location.href = '/login'; return; }

      setError(msg);

    } finally { setLoading(false); }

  }, [canManage, employeeId, employees.length, leaveTypes.length, leaveTypeId, policyYear]);

  useEffect(() => { void load(); }, [load]);

  const saveDepartmentPolicy = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!policyDepartmentId || !policyLeaveTypeId || policyEntitlement === '') return;
    setError(null);
    setMessage(null);
    try {
      await L.setDepartmentLeavePolicy({ departmentId: policyDepartmentId, leaveTypeId: policyLeaveTypeId, year: policyYear, entitlementDays: Number(policyEntitlement) });
      setMessage('Department leave policy saved and current employee balances synchronized.');
      setPolicies(await L.fetchDepartmentLeavePolicies(policyYear));
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Department policy could not be saved.');
    }
  };

  const submitAdjust = async (e: React.FormEvent) => {

    e.preventDefault();

    const targetEmployeeId = adjusting?.employeeProfileId ?? (initializing ? employeeId : '');
    const targetLeaveTypeId = adjusting?.leaveTypeId ?? (initializing ? leaveTypeId : '');
    if (!targetEmployeeId || !targetLeaveTypeId || (initializing && Number(amount) <= 0)) return;

    try {

      await L.adjustBalance({ employeeId: targetEmployeeId, leaveTypeId: targetLeaveTypeId, amount: Number(amount), reason, transactionType: txType });

      setMessage(initializing ? 'Initial leave allocation created.' : 'Balance adjusted.');

      setAdjusting(null); setInitializing(false); setAmount(''); setReason('');

      load();

    } catch (err) { setError(err instanceof Error ? err.message : 'Adjustment failed'); }

  };

  if (loading) return <div className="px-4 py-8 text-sm text-slate-500">Loading…</div>;

  return (

    <div className="space-y-6">

      <div><h1 className="text-2xl font-semibold tracking-tight text-slate-900">Leave balances</h1><p className="mt-1 text-sm text-slate-500">View and adjust employee leave balances.</p></div>

      {error && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}

      {message && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700">{message}</div>}

      <div className="flex flex-wrap gap-3">

        <select value={employeeId} onChange={(e) => setEmployeeId(e.target.value)} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm">

          <option value="">All employees</option>

          {employees.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}

        </select>

        <select value={leaveTypeId} onChange={(e) => setLeaveTypeId(e.target.value)} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm">

          <option value="">All leave types</option>

          {leaveTypes.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}

        </select>
        {employeeId && leaveTypeId && !balances.some((balance) => balance.employeeProfileId === employeeId && balance.leaveTypeId === leaveTypeId) && <Button type="button" onClick={() => { setInitializing(true); setAdjusting(null); setAmount(''); setReason(''); }}>Create initial allocation</Button>}

      </div>

      {canManage && <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-card">
        <div><h2 className="font-semibold text-slate-900">Department leave allocations</h2><p className="mt-1 text-sm text-slate-500">Set the yearly entitlement by department and leave type. Existing used, pending, and manual adjustment amounts are preserved.</p></div>
        <form onSubmit={saveDepartmentPolicy} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <label className="text-sm">Department<select required value={policyDepartmentId} onChange={(event) => setPolicyDepartmentId(event.target.value)} className="mt-1 h-10 w-full rounded-lg border border-slate-200 bg-white px-3"><option value="">Select department</option>{departments.map((department) => <option key={department.id} value={department.id}>{department.name}</option>)}</select></label>
          <label className="text-sm">Leave type<select required value={policyLeaveTypeId} onChange={(event) => setPolicyLeaveTypeId(event.target.value)} className="mt-1 h-10 w-full rounded-lg border border-slate-200 bg-white px-3"><option value="">Select leave type</option>{leaveTypes.map((type) => <option key={type.id} value={type.id}>{type.name}</option>)}</select></label>
          <label className="text-sm">Policy year<input type="number" min="2000" max="2100" value={policyYear} onChange={(event) => setPolicyYear(Number(event.target.value))} className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3"/></label>
          <label className="text-sm">Days per year<input required type="number" min="0" max="9999.99" step="0.5" value={policyEntitlement} onChange={(event) => setPolicyEntitlement(event.target.value)} className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3"/></label>
          <button type="submit" className="self-end rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground">Save allocation</button>
        </form>
        <div className="overflow-x-auto rounded-lg border border-slate-200">
          <table className="min-w-full text-left text-sm"><thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="px-3 py-2">Department</th><th className="px-3 py-2">Leave type</th><th className="px-3 py-2">Year</th><th className="px-3 py-2">Allocated days</th></tr></thead><tbody className="divide-y divide-slate-100">{policies.map((policy) => <tr key={policy.id}><td className="px-3 py-2">{policy.department.name}</td><td className="px-3 py-2">{policy.leaveType.name}</td><td className="px-3 py-2">{policy.year}</td><td className="px-3 py-2">{Number(policy.entitlementDays).toFixed(2)}</td></tr>)}{policies.length === 0 && <tr><td className="px-3 py-3 text-slate-500" colSpan={4}>No department policies are configured for {policyYear}.</td></tr>}</tbody></table>
        </div>
      </section>}

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-card">

        {balances.length === 0 ? <div className="px-4 py-8 text-sm text-slate-500">No balances found.</div> : (

          <div className="overflow-x-auto">

            <table className="min-w-full text-left text-sm">

              <thead className="bg-slate-50 text-xs uppercase tracking-wider text-slate-500">

                <tr><th className="px-4 py-3">Employee</th><th className="px-4 py-3">Leave type</th><th className="px-4 py-3">Available</th><th className="px-4 py-3">Used</th><th className="px-4 py-3">Pending</th><th className="px-4 py-3">Action</th></tr>

              </thead>

              <tbody className="divide-y divide-slate-100">

                {balances.map((b) => (

                  <tr key={b.id} className="hover:bg-slate-50/60">

                    <td className="px-4 py-3">{b.employeeProfile?.user ? `${b.employeeProfile.user.firstName} ${b.employeeProfile.user.lastName}` : b.employeeProfileId}</td>

                    <td className="px-4 py-3">{b.leaveType?.name ?? b.leaveTypeId}</td>

                    <td className="px-4 py-3">{Number(b.availableDays).toFixed(1)}</td>

                    <td className="px-4 py-3">{Number(b.usedDays).toFixed(1)}</td>

                    <td className="px-4 py-3">{Number(b.pendingDays).toFixed(1)}</td>

                    <td className="px-4 py-3"><Button variant="outline" size="sm" onClick={() => setAdjusting(b)}>Adjust</Button></td>

                  </tr>

                ))}

              </tbody>

            </table>

          </div>

        )}

      </div>

      {(adjusting || initializing) && (

        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">

          <form onSubmit={submitAdjust} className="w-full max-w-md space-y-4 rounded-xl bg-white p-6 shadow-xl">

            <h2 className="text-lg font-semibold text-slate-900">{initializing ? 'Create initial allocation' : 'Adjust balance'}</h2>

            <p className="text-sm text-slate-500">{initializing ? `${employees.find((employee) => employee.id === employeeId)?.name ?? employeeId} — ${leaveTypes.find((type) => type.id === leaveTypeId)?.name ?? leaveTypeId}. Allocation period: ${new Date().getFullYear()}.` : `${adjusting?.employeeProfile?.user?.firstName} ${adjusting?.employeeProfile?.user?.lastName} — ${adjusting?.leaveType?.name}`}</p>

            <input type="number" min={initializing ? '0.5' : undefined} step="0.5" placeholder={initializing ? 'Allocation days' : 'Amount (positive or negative)'} value={amount} onChange={(e) => setAmount(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" required />

            <select value={txType} onChange={(e) => setTxType(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm">

              <option value="ADJUSTMENT">Adjustment</option>

            </select>

            <textarea placeholder="Reason (required)" value={reason} onChange={(e) => setReason(e.target.value)} rows={3} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" required />

            <div className="flex gap-2">

              <Button type="submit">{initializing ? 'Create allocation' : 'Save adjustment'}</Button>

              <Button type="button" variant="outline" onClick={() => { setAdjusting(null); setInitializing(false); }}>Cancel</Button>

            </div>

          </form>

        </div>

      )}

    </div>

  );

}
