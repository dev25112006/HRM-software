'use client';

import { useEffect, useRef, useState } from 'react';
import { apiFetch } from '@/lib/http';
import { Button } from '@/components/ui/Button';

type Proof = { file: File; latitude?: number; longitude?: number; accuracy?: number; capturedAt?: string };

function friendlyAttendanceError(message: unknown, status?: number): string {
  if (status === 401) return 'Your session has expired. Sign in again before submitting attendance.';
  if (status === 403) return 'Attendance could not be submitted for this account. Contact your HR administrator if you think this is a mistake.';
  if (status === 503) return 'Attendance photo storage is temporarily unavailable. Your photo is still ready; contact your administrator before retrying.';
  const text = (Array.isArray(message) ? message.join(' ') : typeof message === 'string' ? message : '').toLowerCase();
  if (text.includes('accuracy')) return 'Location accuracy is too low. Please try again in an area with a better GPS signal.';
  if (text.includes('coordinates') || text.includes('location')) return 'Your location could not be verified. Check location access and try again.';
  if (text.includes('already recorded') || status === 409) return 'A punch is already recorded for today. Refresh attendance to see the latest status.';
  if (text.includes('photo') || text.includes('image')) return 'The photo could not be submitted. Retake it and try again.';
  return 'Punch could not be submitted. Your photo is still ready; try again.';
}

export function AttendanceProofCapture({ employeeId, onComplete, actionMode = 'both' }: { employeeId?: string; onComplete: () => void; actionMode?: 'both' | 'check-in' | 'check-out' }) {
  const [punch, setPunch] = useState<'check-in' | 'check-out' | null>(null);
  const [proof, setProof] = useState<Proof | null>(null);
  const [busy, setBusy] = useState(false);
  const [requireLocation, setRequireLocation] = useState(false);
  const [maxGpsAccuracyMeters, setMaxGpsAccuracyMeters] = useState(200);
  const [requirementsReady, setRequirementsReady] = useState(false);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState('');
  const [cameraAttempt, setCameraAttempt] = useState(0);
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);

  useEffect(() => {
    if (actionMode !== 'both') setPunch(actionMode);
  }, [actionMode]);

  useEffect(() => {
    let active = true;
    apiFetch('/attendance/requirements').then(async (response) => {
      if (!response.ok) return;
      const value = await response.json();
      if (!active) return;
      setRequireLocation(value.requireLocation === true);
      if (Number.isFinite(value.maxGpsAccuracyMeters) && value.maxGpsAccuracyMeters > 0) setMaxGpsAccuracyMeters(value.maxGpsAccuracyMeters);
      setRequirementsReady(true);
    }).catch(() => undefined);
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!punch) return;
    let active = true;
    setRequirementsReady(false);
    apiFetch('/attendance/requirements').then(async (response) => {
      if (!response.ok) throw new Error('Unable to load attendance requirements. Refresh and try again.');
      const value = await response.json(); if (active) { setRequireLocation(value.requireLocation === true); if (Number.isFinite(value.maxGpsAccuracyMeters) && value.maxGpsAccuracyMeters > 0) setMaxGpsAccuracyMeters(value.maxGpsAccuracyMeters); setRequirementsReady(true); }
    }).catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : 'Unable to load attendance requirements.'); });
    if (!navigator.mediaDevices?.getUserMedia) setError('This browser does not support camera capture.');
    else navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false }).then((media) => { if (active) { stream.current = media; if (video.current) video.current.srcObject = media; } else media.getTracks().forEach((track) => track.stop()); }).catch(() => { if (active) setError('Camera access was denied or unavailable. Allow camera access and try again.'); });
    return () => { active = false; stream.current?.getTracks().forEach((track) => track.stop()); stream.current = null; };
  }, [punch, cameraAttempt]);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  const close = (force = false) => { if (busy && !force) return; setPunch(null); setProof(null); setPreview(''); setError(''); };
  const capture = async () => {
    setError(''); const element = video.current;
    if (!requirementsReady) { setError('Attendance requirements are still loading. Please wait and try again.'); return; }
    if (!element || element.videoWidth === 0) { setError('The camera is not ready yet.'); return; }
    const canvas = document.createElement('canvas'); canvas.width = element.videoWidth; canvas.height = element.videoHeight;
    const context = canvas.getContext('2d'); if (!context) { setError('Unable to capture the camera image.'); return; }
    context.drawImage(element, 0, 0);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
    if (!blob) { setError('Unable to create the camera image.'); return; }
    const file = new File([blob], 'attendance.jpg', { type: 'image/jpeg' });
    const save = (position?: GeolocationPosition) => {
      stream.current?.getTracks().forEach((track) => track.stop()); stream.current = null;
      setProof({ file, latitude: position?.coords.latitude, longitude: position?.coords.longitude, accuracy: position?.coords.accuracy, capturedAt: position ? new Date(position.timestamp).toISOString() : undefined });
      setPreview(URL.createObjectURL(blob));
      if (position && position.coords.accuracy > maxGpsAccuracyMeters) {
        setError(`Location accuracy (${position.coords.accuracy} m) exceeds your organization's ${maxGpsAccuracyMeters} m attendance limit. Please try again in an area with a better GPS signal.`);
      }
    };
    if (!requireLocation) { save(); return; }
    if (!navigator.geolocation) { setError('Your organization requires location for attendance, but this browser does not support location access.'); return; }
    navigator.geolocation.getCurrentPosition(save, () => {
      if (requireLocation) setError('Attendance location could not be verified. Check device location permissions and try again.');
      else save();
    }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
  };
  const submit = async () => {
    if (!punch || !proof) return;
    setBusy(true); setError(''); const body = new FormData(); body.append('image', proof.file);
    if (proof.latitude !== undefined) body.append('latitude', String(proof.latitude));
    if (proof.longitude !== undefined) body.append('longitude', String(proof.longitude));
    if (proof.accuracy !== undefined) body.append('accuracy', String(proof.accuracy));
    if (proof.capturedAt) body.append('locationCapturedAt', proof.capturedAt);
    if (employeeId) body.append('employeeId', employeeId);
    try { const response = await apiFetch(`/attendance/${punch}`, { method: 'POST', body }); if (!response.ok) { const result = await response.json().catch(() => null); setError(friendlyAttendanceError(result?.message, response.status)); return; } close(true); onComplete(); }
    catch { setError('Punch could not be submitted. Your photo is still ready; check your connection and try again.'); }
    finally { setBusy(false); }
  };

  return <>
    {actionMode === 'both' && <div className="flex flex-wrap gap-2"><Button onClick={() => { setPunch('check-in'); setError(''); }}>Punch In</Button><Button variant="outline" onClick={() => { setPunch('check-out'); setError(''); }}>Punch Out</Button></div>}
    {error && !punch && <p role="alert" className="text-sm text-danger">{error}</p>}
    {punch && <div role="dialog" aria-modal="true" aria-labelledby="attendance-proof-title" className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto overscroll-contain bg-black/60 px-4 py-4 sm:items-center"><section className="my-auto max-h-[calc(100dvh_-_2rem)] w-full min-w-0 max-w-xl space-y-4 overflow-y-auto overscroll-contain rounded-2xl bg-card p-5 text-foreground shadow-xl">
      <div className="flex items-start justify-between gap-3"><div><h2 id="attendance-proof-title" className="text-lg font-semibold">{punch === 'check-in' ? 'Punch In' : 'Punch Out'}</h2><p className="text-sm text-muted-foreground">Take a photo to confirm your attendance.</p></div><button type="button" disabled={busy} onClick={() => close()} className="rounded px-2 py-1 disabled:opacity-50" aria-label="Close">×</button></div>
      {!proof ? <><video ref={video} autoPlay playsInline muted className="max-h-72 w-full rounded-xl bg-black object-cover"/><Button type="button" disabled={!requirementsReady || busy} onClick={capture}>Capture Photo</Button></> : <><img src={preview} alt="Captured attendance photo preview" className="max-h-72 w-full rounded-xl bg-black object-contain"/><div className="flex flex-wrap gap-2"><Button type="button" variant="outline" disabled={busy} onClick={() => { setProof(null); setPreview(''); setError(''); setCameraAttempt((value) => value + 1); }}>Retake</Button><Button type="button" onClick={submit} disabled={busy || !requirementsReady || (requireLocation && proof.latitude === undefined) || (requireLocation && proof.accuracy !== undefined && proof.accuracy > maxGpsAccuracyMeters)}>{busy ? 'Submitting…' : `Confirm ${punch === 'check-in' ? 'Punch In' : 'Punch Out'}`}</Button></div></>}
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    </section></div>}
  </>;
}
