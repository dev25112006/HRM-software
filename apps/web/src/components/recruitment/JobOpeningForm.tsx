'use client';

import Link from 'next/link';
import { FormEvent, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Briefcase } from 'lucide-react';
import { apiFetch } from '@/lib/http';
import { localDateInputValue } from '@/lib/date-input';
import { COMMON_CURRENCIES, currencyLabel } from '@/lib/currency';

function message(body: unknown) { if (typeof body !== 'object' || body === null || !('message' in body)) return 'Request failed'; const value = (body as { message?: unknown }).message; return typeof value === 'string' ? value : Array.isArray(value) ? value.join(', ') : 'Request failed'; }

export function JobOpeningForm() {
  const router = useRouter(); const [busy,setBusy]=useState(false); const [error,setError]=useState('');
  async function create(event:FormEvent<HTMLFormElement>){event.preventDefault();setBusy(true);setError('');const form=event.currentTarget;const values=Object.fromEntries([...new FormData(form).entries()].filter(([,value])=>value!==''));const payload={...values,skills:typeof values.skills==='string'?values.skills.split(',').map((value)=>value.trim()).filter(Boolean):[]};try{const response=await apiFetch('/recruitment/job-openings',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});const body:unknown=await response.json();if(!response.ok)throw new Error(message(body));router.push('/recruitment/jobs');}catch(cause){setError(cause instanceof Error?cause.message:'Could not create job.');}finally{setBusy(false);}}
  const field='mt-1.5 w-full rounded-md border border-[#dfe3e8] bg-white px-3 py-2.5 text-sm text-[#152b49] outline-none transition focus:border-[#fb6120] focus:ring-2 focus:ring-[#fb6120]/10';
  return <main className="mx-auto max-w-5xl space-y-5 text-[#142b4b]"><div><Link href="/recruitment/jobs" className="inline-flex items-center gap-2 text-sm text-[#66788e] hover:text-[#fb6120]"><ArrowLeft className="h-4 w-4"/> Jobs</Link><div className="mt-4 flex items-center gap-3"><span className="grid h-11 w-11 place-items-center rounded-full bg-[#fff0e9] text-[#fb6120]"><Briefcase className="h-5 w-5"/></span><div><h1 className="text-2xl font-semibold">Create Job</h1><p className="text-sm text-[#6f7f94]">Create a draft opening and publish it when it is ready.</p></div></div></div>
    {error&&<p role="alert" className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
    <form onSubmit={create} className="overflow-hidden rounded-md border border-[#e5e7eb] bg-white shadow-[0_1px_1px_rgba(15,23,42,.08)]"><div className="border-b border-[#e8eaed] px-5 py-4"><h2 className="font-semibold">Basic Information</h2><p className="mt-1 text-xs text-[#748398]">Fields marked <span className="text-red-600">*</span> are required.</p></div><div className="grid gap-x-5 gap-y-4 p-5 sm:grid-cols-2">
      <label className="text-sm font-medium">Job title <span className="text-red-600">*</span><input name="title" required minLength={2} maxLength={160} className={field}/></label>
      <label className="text-sm font-medium">Location<input name="location" maxLength={160} placeholder="City, country or remote" className={field}/></label>
      <label className="text-sm font-medium sm:col-span-2">Job description <span className="text-red-600">*</span><textarea name="description" required rows={5} maxLength={10000} className={field}/></label>
      <label className="text-sm font-medium">Employment type<select name="employmentType" className={field}><option value="">Select type</option>{['FULL_TIME','PART_TIME','CONTRACT','INTERN','SEASONAL'].map(v=><option key={v} value={v}>{v.replaceAll('_',' ')}</option>)}</select></label>
      <label className="text-sm font-medium">Vacancy count<input name="vacancyCount" type="number" min="1" max="10000" defaultValue="1" className={field}/></label>
      <label className="text-sm font-medium">Job expires on<input name="expiresAt" type="date" min={localDateInputValue()} defaultValue={localDateInputValue(new Date(Date.now()+30*24*60*60*1000))} className={field}/></label>
      <label className="text-sm font-medium">Hire by<input name="hireBy" type="date" className={field}/></label>
      <label className="text-sm font-medium sm:col-span-2">Responsibilities<textarea name="responsibilities" rows={3} maxLength={10000} className={field}/></label>
      <label className="text-sm font-medium sm:col-span-2">Requirements<textarea name="requirements" rows={3} maxLength={10000} className={field}/></label>
      <label className="text-sm font-medium sm:col-span-2">Qualifications<textarea name="qualifications" rows={2} maxLength={10000} className={field}/></label>
      <label className="text-sm font-medium sm:col-span-2">Required skills <span className="font-normal text-[#718096]">(comma separated)</span><input name="skills" className={field}/></label>
      <div className="sm:col-span-2 grid gap-4 rounded-md bg-[#f7f8fa] p-4 sm:grid-cols-2"><label className="flex items-center gap-2 text-sm"><input type="checkbox" name="salaryVisible" value="true"/> Show compensation range publicly</label><label className="text-sm font-medium">Currency<select name="salaryCurrency" defaultValue="USD" className={field}>{COMMON_CURRENCIES.map((item)=><option key={item.code} value={item.code}>{currencyLabel(item.code)}</option>)}</select></label><label className="text-sm font-medium">Minimum salary<input name="salaryMinimum" type="number" min="0" step="0.01" className={field}/></label><label className="text-sm font-medium">Maximum salary<input name="salaryMaximum" type="number" min="0" step="0.01" className={field}/></label></div>
    </div><div className="flex flex-wrap justify-end gap-2 border-t border-[#e8eaed] px-5 py-4"><Link href="/recruitment/jobs" className="rounded-md border border-[#dfe3e8] px-4 py-2 text-sm">Cancel</Link><button disabled={busy} className="rounded-md bg-[#fb6120] px-5 py-2 text-sm font-semibold text-white hover:bg-[#e95313] disabled:opacity-50">{busy?'Creating…':'Save & Next'}</button></div></form>
  </main>;
}
