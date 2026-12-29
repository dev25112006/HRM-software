'use client';

import { useCallback, useEffect, useState } from 'react';

import { Badge } from '@/components/ui/Badge';

import { Button } from '@/components/ui/Button';

import * as L from '@/lib/leave';
import { fetchMe } from '@/lib/auth';

const emptyForm = { code: '', name: '', description: '', paid: '' as '' | 'true' | 'false', annualEntitlementDays: '', carryForwardDays: 0, maxConsecutiveDays: '', advanceNoticeDays: 0, requiresDocument: false, isActive: true, effectiveFrom: '', accrualFrequency: '' as '' | 'NONE' | 'ANNUAL' | 'MONTHLY', monthlyAccrualPostingDay: '', annualAccrualMonth: '', annualAccrualDay: '', joinerProrationRule: '' as '' | 'NONE' | 'DAILY' | 'MONTHLY', exitProrationRule: '' as '' | 'NONE' | 'DAILY' | 'MONTHLY', prorationRounding: '' as '' | 'DOWN' | 'NEAREST' | 'UP', effectiveDateRule: '' as '' | 'ON_EFFECTIVE_DATE' | 'NEXT_MONTH', carryForwardEligible: '' as '' | 'true' | 'false', carryForwardCapDays: '', carryForwardExpiryMonths: '', dayCountingMode: '' as '' | 'CALENDAR_DAYS' | 'BUSINESS_DAYS', countWeekends: '' as '' | 'true' | 'false', countWeeklyOffs: '' as '' | 'true' | 'false', countHolidays: '' as '' | 'true' | 'false', weeklyOffDays: '', partialDayAllowed: '' as '' | 'true' | 'false' };

export default function LeaveTypesPage() {

  const [canManage, setCanManage] = useState(false);

  const [types, setTypes] = useState<L.LeaveType[]>([]);

  const [form, setForm] = useState<typeof emptyForm>(emptyForm);

  const [editingId, setEditingId] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);

  const [saving, setSaving] = useState(false);
  const [deactivatingId, setDeactivatingId] = useState<string | null>(null);

  const [error, setError] = useState<string | null>(null);

  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => { void fetchMe().then((currentUser) => setCanManage(currentUser.permissions.includes('leave.manage.types'))).catch(() => undefined); }, []);

  const load = useCallback(async () => { setLoading(true); setError(null); try { const res = await L.fetchLeaveTypes({ ...(canManage ? { includeInactive: true } : { activeOnly: true }), pageSize: 100 }); setTypes(res.data); } catch (err) { const msg = err instanceof Error ? err.message : 'Failed to load'; if (msg.toLowerCase().includes('unauth') || msg.toLowerCase().includes('invalid token')) { window.location.href = '/login'; return; } setError(msg); } finally { setLoading(false); } }, [canManage]);

  useEffect(() => { void load(); }, [load]);

  const submit = async (e: React.FormEvent) => {

    e.preventDefault(); setSaving(true); setError(null); setMessage(null);

    if (form.paid === '' || form.annualEntitlementDays === '' || !form.effectiveFrom || !form.accrualFrequency || !form.joinerProrationRule || !form.exitProrationRule || !form.prorationRounding || !form.effectiveDateRule || form.carryForwardEligible === '' || form.carryForwardCapDays === '' || !form.dayCountingMode || form.countWeekends === '' || form.countWeeklyOffs === '' || form.countHolidays === '' || form.partialDayAllowed === '' || (form.accrualFrequency === 'MONTHLY' && !form.monthlyAccrualPostingDay) || (form.accrualFrequency === 'ANNUAL' && (!form.annualAccrualMonth || !form.annualAccrualDay))) { setError('Complete every policy field, including accrual posting and proration rules. Policy behavior must be set by an authorized policy owner.'); setSaving(false); return; }
    const weeklyOffDays = form.weeklyOffDays.split(',').map((value) => value.trim()).filter(Boolean).map(Number);
    if (weeklyOffDays.some((value) => !Number.isInteger(value) || value < 0 || value > 6) || new Set(weeklyOffDays).size !== weeklyOffDays.length) { setError('Weekly off days must be unique numbers 0–6 (Sunday–Saturday).'); setSaving(false); return; }
    if (form.carryForwardEligible === 'true' && !form.carryForwardExpiryMonths) { setError('Set the carry-forward expiry period.'); setSaving(false); return; }
    const payload: Record<string, unknown> = { code: form.code, name: form.name, description: form.description || undefined, paid: form.paid === 'true', annualEntitlementDays: Number(form.annualEntitlementDays), carryForwardDays: Number(form.carryForwardDays), maxConsecutiveDays: form.maxConsecutiveDays === '' ? null : Number(form.maxConsecutiveDays), advanceNoticeDays: Number(form.advanceNoticeDays), requiresDocument: form.requiresDocument, isActive: form.isActive };

    const policy = { effectiveFrom: form.effectiveFrom, annualEntitlementDays: Number(form.annualEntitlementDays), accrualFrequency: form.accrualFrequency, monthlyAccrualPostingDay: form.monthlyAccrualPostingDay ? Number(form.monthlyAccrualPostingDay) : null, annualAccrualMonth: form.annualAccrualMonth ? Number(form.annualAccrualMonth) : null, annualAccrualDay: form.annualAccrualDay ? Number(form.annualAccrualDay) : null, joinerProrationRule: form.joinerProrationRule, exitProrationRule: form.exitProrationRule, prorationRounding: form.prorationRounding, effectiveDateRule: form.effectiveDateRule, carryForwardEligible: form.carryForwardEligible === 'true', carryForwardCapDays: Number(form.carryForwardCapDays), carryForwardExpiryMonths: form.carryForwardEligible === 'true' ? Number(form.carryForwardExpiryMonths) : null, dayCountingMode: form.dayCountingMode, countWeekends: form.countWeekends === 'true', countWeeklyOffs: form.countWeeklyOffs === 'true', countHolidays: form.countHolidays === 'true', weeklyOffDays, partialDayAllowed: form.partialDayAllowed === 'true' } as Omit<L.LeavePolicy, 'id'>;
    try { let typeId = editingId; if (typeId) await L.updateLeaveType(typeId, payload); else typeId = (await L.createLeaveType(payload)).id; await L.createLeavePolicy(typeId, policy); setMessage('Leave type and dated policy version saved. Existing policy versions and historical applications were preserved.'); setForm(emptyForm); setEditingId(null); load(); } catch (err) { setError(err instanceof Error ? err.message : 'Save failed'); } finally { setSaving(false); }

  };

  const edit = (t: L.LeaveType) => { const p = t.policies?.[0]; setEditingId(t.id); setForm({ code: t.code, name: t.name, description: t.description ?? '', paid: String(t.paid) as 'true' | 'false', annualEntitlementDays: String(p?.annualEntitlementDays ?? t.annualEntitlementDays), carryForwardDays: t.carryForwardDays, maxConsecutiveDays: t.maxConsecutiveDays == null ? '' : String(t.maxConsecutiveDays), advanceNoticeDays: t.advanceNoticeDays, requiresDocument: t.requiresDocument, isActive: t.isActive, effectiveFrom: '', accrualFrequency: p?.accrualFrequency ?? '', monthlyAccrualPostingDay: p?.monthlyAccrualPostingDay == null ? '' : String(p.monthlyAccrualPostingDay), annualAccrualMonth: p?.annualAccrualMonth == null ? '' : String(p.annualAccrualMonth), annualAccrualDay: p?.annualAccrualDay == null ? '' : String(p.annualAccrualDay), joinerProrationRule: p?.joinerProrationRule ?? '', exitProrationRule: p?.exitProrationRule ?? '', prorationRounding: p?.prorationRounding ?? '', effectiveDateRule: p?.effectiveDateRule ?? '', carryForwardEligible: p ? String(p.carryForwardEligible) as 'true' | 'false' : '', carryForwardCapDays: p ? String(p.carryForwardCapDays) : '', carryForwardExpiryMonths: p?.carryForwardExpiryMonths == null ? '' : String(p.carryForwardExpiryMonths), dayCountingMode: p?.dayCountingMode ?? '', countWeekends: p ? String(p.countWeekends) as 'true' | 'false' : '', countWeeklyOffs: p ? String(p.countWeeklyOffs) as 'true' | 'false' : '', countHolidays: p ? String(p.countHolidays) as 'true' | 'false' : '', weeklyOffDays: p?.weeklyOffDays.join(',') ?? '', partialDayAllowed: p ? String(p.partialDayAllowed) as 'true' | 'false' : '' }); };

  const remove = async (id: string) => {
    if (!canManage || deactivatingId || !window.confirm('Deactivate this leave type? Existing leave requests and balances will be retained.')) return;
    setDeactivatingId(id); setError(null); setMessage(null);
    try {
      await L.updateLeaveType(id, { isActive: false });
      setMessage('Leave type deactivated. Existing leave history was retained.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Leave type could not be deactivated.');
    } finally {
      setDeactivatingId(null);
    }
  };

  if (loading) return <div className="px-4 py-8 text-sm text-slate-500">Loading…</div>;

  return (

    <div className="space-y-6">

      <div><h1 className="text-2xl font-semibold tracking-tight text-slate-900">Leave types</h1><p className="mt-1 text-sm text-slate-500">Configure supported leave types using your organization’s approved leave policy.</p></div>

      {canManage && types.length === 0 && <div className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-900">Set up your first leave type below. Paid status and annual allowance must be chosen explicitly; no policy defaults are added for your organization.</div>}

      {error && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}

      {message && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700">{message}</div>}

      {canManage && <form onSubmit={submit} className="grid gap-4 rounded-xl border border-slate-200 bg-white p-6 shadow-card sm:grid-cols-2">

        <input placeholder="Code" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} className="rounded-lg border border-slate-200 px-3 py-2 text-sm" required />

        <input placeholder="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="rounded-lg border border-slate-200 px-3 py-2 text-sm" required />

        <input placeholder="Description" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className="rounded-lg border border-slate-200 px-3 py-2 text-sm sm:col-span-2" />

        <select aria-label="Paid status" value={form.paid} onChange={(e) => setForm({ ...form, paid: e.target.value as typeof form.paid })} className="rounded-lg border border-slate-200 px-3 py-2 text-sm" required><option value="">Choose paid status</option><option value="true">Paid</option><option value="false">Unpaid</option></select>

        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.requiresDocument} onChange={(e) => setForm({ ...form, requiresDocument: e.target.checked })} /> Requires document</label>

        <input type="number" min="0" step="0.5" placeholder="Annual entitlement" aria-label="Annual entitlement in days" value={form.annualEntitlementDays} onChange={(e) => setForm({ ...form, annualEntitlementDays: e.target.value })} className="rounded-lg border border-slate-200 px-3 py-2 text-sm" required />

        <input type="number" placeholder="Carry forward" value={form.carryForwardDays} onChange={(e) => setForm({ ...form, carryForwardDays: Number(e.target.value) })} className="rounded-lg border border-slate-200 px-3 py-2 text-sm" />

        <fieldset className="grid gap-3 rounded-lg border border-slate-200 p-4 sm:col-span-2 sm:grid-cols-2"><legend className="px-1 text-sm font-semibold">Dated leave policy (all rules are explicit)</legend>
          <label className="text-xs text-slate-600">Effective from<input type="date" required value={form.effectiveFrom} onChange={(e) => setForm({ ...form, effectiveFrom: e.target.value })} className="mt-1 block w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" /></label>
          <label className="text-xs text-slate-600">Accrual frequency<select required value={form.accrualFrequency} onChange={(e) => setForm({ ...form, accrualFrequency: e.target.value as typeof form.accrualFrequency })} className="mt-1 block w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"><option value="">Choose policy</option><option value="NONE">No scheduled accrual</option><option value="ANNUAL">Annual</option><option value="MONTHLY">Monthly</option></select></label>
          {form.accrualFrequency === 'MONTHLY' && <label className="text-xs text-slate-600">Monthly posting day<input required type="number" min="1" max="31" value={form.monthlyAccrualPostingDay} onChange={(e) => setForm({ ...form, monthlyAccrualPostingDay: e.target.value })} className="mt-1 block w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" /></label>}
          {form.accrualFrequency === 'ANNUAL' && <><label className="text-xs text-slate-600">Annual posting month<input required type="number" min="1" max="12" value={form.annualAccrualMonth} onChange={(e) => setForm({ ...form, annualAccrualMonth: e.target.value })} className="mt-1 block w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" /></label><label className="text-xs text-slate-600">Annual posting day<input required type="number" min="1" max="31" value={form.annualAccrualDay} onChange={(e) => setForm({ ...form, annualAccrualDay: e.target.value })} className="mt-1 block w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" /></label></>}
          <label className="text-xs text-slate-600">Joiner proration<select required value={form.joinerProrationRule} onChange={(e) => setForm({ ...form, joinerProrationRule: e.target.value as typeof form.joinerProrationRule })} className="mt-1 block w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"><option value="">Choose policy</option><option value="NONE">No proration</option><option value="DAILY">Prorate by days</option><option value="MONTHLY">Prorate by months</option></select></label>
          <label className="text-xs text-slate-600">Exit proration<select required value={form.exitProrationRule} onChange={(e) => setForm({ ...form, exitProrationRule: e.target.value as typeof form.exitProrationRule })} className="mt-1 block w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"><option value="">Choose policy</option><option value="NONE">No proration</option><option value="DAILY">Prorate by days</option><option value="MONTHLY">Prorate by months</option></select></label>
          <label className="text-xs text-slate-600">Proration rounding<select required value={form.prorationRounding} onChange={(e) => setForm({ ...form, prorationRounding: e.target.value as typeof form.prorationRounding })} className="mt-1 block w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"><option value="">Choose policy</option><option value="DOWN">Round down</option><option value="NEAREST">Round to nearest 0.01 day</option><option value="UP">Round up</option></select></label>
          <label className="text-xs text-slate-600">Effective-date rule<select required value={form.effectiveDateRule} onChange={(e) => setForm({ ...form, effectiveDateRule: e.target.value as typeof form.effectiveDateRule })} className="mt-1 block w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"><option value="">Choose policy</option><option value="ON_EFFECTIVE_DATE">Starts on effective date</option><option value="NEXT_MONTH">Starts next month</option></select></label>
          <label className="text-xs text-slate-600">Carry-forward eligible<select required value={form.carryForwardEligible} onChange={(e) => setForm({ ...form, carryForwardEligible: e.target.value as typeof form.carryForwardEligible })} className="mt-1 block w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"><option value="">Choose policy</option><option value="true">Yes</option><option value="false">No</option></select></label>
          <label className="text-xs text-slate-600">Carry-forward cap in days<input required type="number" min="0" step="0.5" value={form.carryForwardCapDays} onChange={(e) => setForm({ ...form, carryForwardCapDays: e.target.value })} className="mt-1 block w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" /></label>
          <label className="text-xs text-slate-600">Carry-forward expiry in months<input required={form.carryForwardEligible === 'true'} disabled={form.carryForwardEligible === 'false'} type="number" min="1" max="60" value={form.carryForwardExpiryMonths} onChange={(e) => setForm({ ...form, carryForwardExpiryMonths: e.target.value })} className="mt-1 block w-full rounded-lg border border-slate-200 px-3 py-2 text-sm disabled:bg-slate-100" /></label>
          <label className="text-xs text-slate-600">Count mode<select required value={form.dayCountingMode} onChange={(e) => setForm({ ...form, dayCountingMode: e.target.value as typeof form.dayCountingMode })} className="mt-1 block w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"><option value="">Choose policy</option><option value="CALENDAR_DAYS">Calendar days</option><option value="BUSINESS_DAYS">Business days</option></select></label>
          <label className="text-xs text-slate-600">Count Saturdays/Sundays<select required value={form.countWeekends} onChange={(e) => setForm({ ...form, countWeekends: e.target.value as typeof form.countWeekends })} className="mt-1 block w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"><option value="">Choose policy</option><option value="true">Yes</option><option value="false">No</option></select></label>
          <label className="text-xs text-slate-600">Count configured weekly offs<select required value={form.countWeeklyOffs} onChange={(e) => setForm({ ...form, countWeeklyOffs: e.target.value as typeof form.countWeeklyOffs })} className="mt-1 block w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"><option value="">Choose policy</option><option value="true">Yes</option><option value="false">No</option></select></label>
          <label className="text-xs text-slate-600">Count organization holidays<select required value={form.countHolidays} onChange={(e) => setForm({ ...form, countHolidays: e.target.value as typeof form.countHolidays })} className="mt-1 block w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"><option value="">Choose policy</option><option value="true">Yes</option><option value="false">No</option></select></label>
          <label className="text-xs text-slate-600">Weekly off weekdays (0 Sunday…6 Saturday; comma separated)<input value={form.weeklyOffDays} onChange={(e) => setForm({ ...form, weeklyOffDays: e.target.value })} className="mt-1 block w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" /></label>
          <label className="text-xs text-slate-600">Allow half-day requests<select required value={form.partialDayAllowed} onChange={(e) => setForm({ ...form, partialDayAllowed: e.target.value as typeof form.partialDayAllowed })} className="mt-1 block w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"><option value="">Choose policy</option><option value="true">Yes</option><option value="false">No</option></select></label>
        </fieldset>

        <input type="number" placeholder="Max consecutive days" value={form.maxConsecutiveDays} onChange={(e) => setForm({ ...form, maxConsecutiveDays: e.target.value })} className="rounded-lg border border-slate-200 px-3 py-2 text-sm" />

        <input type="number" placeholder="Advance notice days" value={form.advanceNoticeDays} onChange={(e) => setForm({ ...form, advanceNoticeDays: Number(e.target.value) })} className="rounded-lg border border-slate-200 px-3 py-2 text-sm" />

        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} /> Active</label>

        <div className="sm:col-span-2 flex gap-2">

          <Button type="submit" disabled={saving}>{saving ? 'Saving…' : editingId ? 'Update type' : 'Create type'}</Button>

          {editingId && <Button type="button" variant="outline" onClick={() => { setEditingId(null); setForm(emptyForm); }}>Cancel edit</Button>}

        </div>

      </form>}

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-card">

        {types.length === 0 ? (

          <div className="px-4 py-8 text-sm text-slate-500">No leave types found.</div>

        ) : (

          <div className="overflow-x-auto">

            <table className="min-w-full text-left text-sm">

              <thead className="bg-slate-50 text-xs uppercase tracking-wider text-slate-500">

                <tr><th className="px-4 py-3">Code</th><th className="px-4 py-3">Name</th><th className="px-4 py-3">Entitlement</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Applications</th><th className="px-4 py-3">Balances</th>{canManage && <th className="px-4 py-3">Actions</th>}</tr>

              </thead>

              <tbody className="divide-y divide-slate-100">

                {types.map((t) => (

                  <tr key={t.id} className="hover:bg-slate-50/60">

                    <td className="px-4 py-3">{t.code}</td>

                    <td className="px-4 py-3">{t.name}</td>

                    <td className="px-4 py-3">{t.policies?.[0] ? `${Number(t.policies[0].annualEntitlementDays)} · ${t.policies[0].dayCountingMode} · effective ${t.policies[0].effectiveFrom.slice(0, 10)}` : <span className="text-amber-700">Policy configuration required</span>}</td>

                    <td className="px-4 py-3"><Badge variant={t.isActive ? 'success' : 'default'}>{t.isActive ? 'Active' : 'Inactive'}</Badge></td>

                    <td className="px-4 py-3">{t.usage?.applications ?? 0}</td>
                    <td className="px-4 py-3">{t.usage?.balances ?? 0}</td>
                    {canManage && <td className="px-4 py-3 flex gap-2">

                      <Button variant="outline" size="sm" onClick={() => edit(t)}>Edit</Button>

                      {t.isActive ? <Button variant="outline" size="sm" disabled={deactivatingId === t.id} onClick={() => void remove(t.id)}>{deactivatingId === t.id ? 'Deactivating…' : 'Deactivate'}</Button> : <Button variant="outline" size="sm" onClick={async () => { try { await L.updateLeaveType(t.id, { isActive: true }); setMessage('Leave type activated.'); await load(); } catch (err) { setError(err instanceof Error ? err.message : 'Activation failed'); } }}>Activate</Button>}

                    </td>}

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

