'use client';

import { useEffect, useState } from 'react';
import { API_BASE_URL, apiFetch, resolveAvatarUrl } from '@/lib/http';
import { PrivateImage } from '@/components/PrivateImage';

type Props = { userId?: string; value: string | null; uploadPath: string; removePath: string; previewPath?: string; resourceLabel?: string; onChange: (value: string | null) => void; disabled?: boolean };

async function requestError(response: Response, maxBytes: number, resourceLabel: string): Promise<string> {
  if (response.status === 401) return 'Your session has expired. Sign in again and retry.';
  if (response.status === 403) return `You are not authorized to update this ${resourceLabel.toLowerCase()}.`;
  if (response.status === 404) return `${resourceLabel} upload is unavailable. Refresh the page and try again.`;
  if (response.status === 413) return `Images must be ${Math.max(1, Math.floor(maxBytes / 1024 / 1024))} MB or smaller.`;
  if (response.status >= 500) return `People Pilot could not save the ${resourceLabel.toLowerCase()} right now. Try again later.`;
  try {
    const body = await response.json() as { message?: unknown };
    const message = Array.isArray(body.message) ? body.message.join(', ') : typeof body.message === 'string' ? body.message : '';
    if (/Cannot (POST|GET|DELETE)\b/i.test(message)) return `${resourceLabel} upload is unavailable. Refresh the page and try again.`;
    return message || `${resourceLabel} could not be saved. Check the file and try again.`;
  } catch { return `${resourceLabel} could not be saved. Check the file and try again.`; }
}

export function ProfilePhotoUpload({ userId, value, uploadPath, removePath, previewPath, resourceLabel = 'Profile photo', onChange, disabled = false }: Props) {
  const [file, setFile] = useState<File | null>(null); const [preview, setPreview] = useState(''); const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [notice, setNotice] = useState(''); const [maxBytes, setMaxBytes] = useState(5 * 1024 * 1024);
  useEffect(() => { let active = true; void apiFetch('/settings/upload-limits').then((response) => response.ok ? response.json() : null).then((limits: { imageMaxBytes?: number; profilePhotoMaxBytes?: number } | null) => { const limit = resourceLabel === 'Profile photo' ? limits?.profilePhotoMaxBytes ?? limits?.imageMaxBytes : limits?.imageMaxBytes; if (active && Number.isSafeInteger(limit) && limit! > 0) setMaxBytes(limit!); }).catch(() => {}); return () => { active = false; }; }, [resourceLabel]);
  useEffect(() => { if (!file) { setPreview(''); return; } const url = URL.createObjectURL(file); setPreview(url); return () => URL.revokeObjectURL(url); }, [file]);
  const select = (selected?: File) => {
    setError(''); setNotice('');
    if (!selected) { setFile(null); return; }
    const extension = selected.name.split('.').at(-1)?.toLowerCase();
    const mimeOk = selected.type === 'image/png' || selected.type === 'image/jpeg';
    const extensionOk = selected.type === 'image/png' ? extension === 'png' : selected.type === 'image/jpeg' && ['jpg', 'jpeg'].includes(extension ?? '');
    if (!mimeOk || !extensionOk) { setFile(null); setError('Choose a PNG or JPG/JPEG image file.'); return; }
    if (selected.size > maxBytes) { setFile(null); setError(`Images must be ${Math.max(1, Math.floor(maxBytes / 1024 / 1024))} MB or smaller.`); return; }
    setFile(selected);
  };
  const upload = async () => {
    if (!file) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const form = new FormData(); form.append('file', file);
      const response = await apiFetch(uploadPath, { method: 'POST', body: form });
      if (!response.ok) throw new Error(await requestError(response, maxBytes, resourceLabel));
      const body = await response.json().catch(() => ({}));
      const next = body.profilePhoto ?? body.avatarUrl ?? body.companyLogoRef ?? null; onChange(next); window.dispatchEvent(new CustomEvent(resourceLabel === 'Company logo' ? 'company-logo-updated' : 'profile-photo-updated', { detail: next })); setFile(null); setNotice(`${resourceLabel} saved.`);
    } catch (cause) { setError(cause instanceof TypeError ? 'Could not reach People Pilot. Check your connection and try again.' : cause instanceof Error ? cause.message : `${resourceLabel} upload failed. Try again.`); }
    finally { setBusy(false); }
  };
  const remove = async () => {
    if (!window.confirm(`Remove this ${resourceLabel.toLowerCase()}?`)) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const response = await apiFetch(removePath, { method: 'DELETE' });
      if (!response.ok) throw new Error(await requestError(response, maxBytes, resourceLabel));
      onChange(null); window.dispatchEvent(new CustomEvent(resourceLabel === 'Company logo' ? 'company-logo-updated' : 'profile-photo-updated', { detail: null })); setFile(null); setNotice(`${resourceLabel} removed.`);
    } catch (cause) { setError(cause instanceof TypeError ? 'Could not reach People Pilot. Check your connection and try again.' : cause instanceof Error ? cause.message : `${resourceLabel} could not be removed.`); }
    finally { setBusy(false); }
  };
  const storedImage = value?.startsWith('company-logo:') && previewPath ? `${API_BASE_URL}${previewPath}` : resolveAvatarUrl(value, userId);
  const image = preview || storedImage;
  return <div className="flex flex-wrap items-center gap-3" aria-label="Profile photo controls">
    {image && <PrivateImage src={image} alt={`${resourceLabel} preview`} className="h-16 w-16 rounded-full border border-border object-cover" />}
    <div className="flex flex-wrap items-center gap-2"><label className="cursor-pointer rounded-lg border border-border px-3 py-2 text-sm font-medium hover:bg-muted">{value ? `Replace ${resourceLabel.toLowerCase()}` : `Choose ${resourceLabel.toLowerCase()}`}<input disabled={disabled || busy} type="file" accept="image/png,image/jpeg,.png,.jpg,.jpeg" className="sr-only" onChange={(event) => select(event.currentTarget.files?.[0])} /></label>{file && <><button type="button" disabled={busy} onClick={() => void upload()} className="rounded-lg bg-blue-600 px-3 py-2 text-sm font-semibold text-white disabled:opacity-60">{busy ? 'Uploading…' : `Upload ${resourceLabel.toLowerCase()}`}</button><button type="button" disabled={busy} onClick={() => setFile(null)} className="rounded-lg border border-border px-3 py-2 text-sm">Cancel</button></>}{value && !file && <button type="button" disabled={disabled || busy} onClick={() => void remove()} className="rounded-lg border border-border px-3 py-2 text-sm text-red-700">Remove</button>}</div>
    <span className="w-full text-xs text-muted-foreground">PNG or JPG/JPEG, up to {Math.max(1, Math.floor(maxBytes / 1024 / 1024))} MB. Your selection is previewed before upload.</span>
    {error && <p role="alert" className="w-full text-xs text-red-700">{error}</p>}{notice && <p role="status" className="w-full text-xs text-emerald-700">{notice}</p>}
  </div>;
}
