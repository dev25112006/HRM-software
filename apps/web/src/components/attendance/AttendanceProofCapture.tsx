'use client';

import { ChangeEvent, useEffect, useRef, useState } from 'react';
import { apiFetch } from '@/lib/http';
import { Button } from '@/components/ui/Button';
import { attachAttendanceLocation, describeGeolocationFailure } from '@/lib/attendance-proof';

type LocationProof = { latitude: number; longitude: number; accuracy: number; capturedAt: string };
type Proof = { file: File; location?: LocationProof };
type Requirements = {
  requireLocation: boolean;
  maxGpsAccuracyMeters: number;
  allowImageUploadFallback: boolean;
  allowWfh: boolean;
  allowRemote: boolean;
  geofenceRequired: boolean;
  officeLocations: Array<{ id: string; name: string; latitude: number; longitude: number; allowedRadiusMeters: number }>;
};

function friendlyAttendanceError(message: unknown, status?: number): string {
  if (status === 401) return 'Your session has expired. Sign in again before submitting attendance.';
  if (status === 403) return 'Your punch could not be verified against the organization attendance policy. Check the location and contact HR if you need help.';
  if (status === 503) return 'Attendance photo storage is temporarily unavailable. Your photo is still ready; try again later.';
  const text = (Array.isArray(message) ? message.join(' ') : typeof message === 'string' ? message : '').toLowerCase();
  if (text.includes('accuracy')) return 'Location accuracy is too low. Please try again in an area with a better GPS signal.';
  if (text.includes('outside') || text.includes('geofence')) return 'You appear to be outside the allowed office area. Move closer to the office and retry your location.';
  if (text.includes('coordinates') || text.includes('location')) return 'Your location could not be verified. Check location access and try again.';
  if (text.includes('already recorded') || status === 409) return 'A punch is already recorded for today. Refresh attendance to see the latest status.';
  if (text.includes('photo') || text.includes('image')) return 'The photo could not be submitted. Retake it and try again.';
  return 'Punch could not be submitted. Your photo is still ready; try again.';
}

export function AttendanceProofCapture({ employeeId, onComplete, actionMode = 'both' }: { employeeId?: string; onComplete: () => void; actionMode?: 'both' | 'check-in' | 'check-out' }) {
  const [punch, setPunch] = useState<'check-in' | 'check-out' | null>(null);
  const [proof, setProof] = useState<Proof | null>(null);
  const [requirements, setRequirements] = useState<Requirements | null>(null);
  const [requirementsReady, setRequirementsReady] = useState(false);
  const [workLocation, setWorkLocation] = useState<'OFFICE' | 'WFH' | 'REMOTE'>('OFFICE');
  const [busy, setBusy] = useState(false);
  const [cameraAttempt, setCameraAttempt] = useState(0);
  const [cameraError, setCameraError] = useState('');
  const [locationStatus, setLocationStatus] = useState<'not-requested' | 'requesting' | 'captured' | 'inaccurate' | 'denied' | 'unavailable'>('not-requested');
  const [error, setError] = useState('');
  const [preview, setPreview] = useState('');
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const requireLocation = requirements?.requireLocation === true;
  const maxGpsAccuracyMeters = requirements?.maxGpsAccuracyMeters ?? 200;

  useEffect(() => {
    if (actionMode !== 'both') setPunch(actionMode);
  }, [actionMode]);

  useEffect(() => {
    if (!punch) return;
    let active = true;
    setRequirementsReady(false);
    apiFetch('/attendance/requirements', { cache: 'no-store' }).then(async (response) => {
      if (!response.ok) throw new Error('Unable to load attendance requirements. Refresh and try again.');
      const value = await response.json() as Requirements;
      if (active) { setRequirements(value); setRequirementsReady(true); }
    }).catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : 'Unable to load attendance requirements.'); });
    return () => { active = false; };
  }, [punch]);

  useEffect(() => {
    if (!punch || proof) return;
    let active = true;
    const stopStream = () => {
      stream.current?.getTracks().forEach((track) => track.stop());
      stream.current = null;
    };
    setCameraError('');
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('This browser does not support camera capture.');
      return () => { active = false; stopStream(); };
    }
    navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false }).then((media) => {
      if (!active) { media.getTracks().forEach((track) => track.stop()); return; }
      stream.current = media;
      if (video.current) video.current.srcObject = media;
      const track = media.getVideoTracks()[0];
      if (track?.readyState !== 'live') setCameraError('The camera did not start. Retry access or use the organization-approved image upload fallback.');
    }).catch(() => {
      if (active) setCameraError('Camera access was denied or unavailable. Allow camera access and retry.');
    });
    return () => { active = false; stopStream(); };
  }, [punch, cameraAttempt, proof]);

  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  const reset = (force = false) => {
    if (busy && !force) return;
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = null;
    setPunch(null); setProof(null); setPreview(''); setError(''); setCameraError('');
    setRequirements(null); setRequirementsReady(false); setLocationStatus('not-requested');
    setWorkLocation('OFFICE');
  };

  const captureLocation = () => {
    if (!navigator.geolocation) {
      setLocationStatus('unavailable');
      setError(requireLocation ? 'Your organization requires location for attendance, but this browser does not support location access.' : 'This browser does not support location access.');
      return;
    }
    setError('');
    setLocationStatus('requesting');
    navigator.geolocation.getCurrentPosition((position) => {
      const location = { latitude: position.coords.latitude, longitude: position.coords.longitude, accuracy: position.coords.accuracy, capturedAt: new Date(position.timestamp).toISOString() };
      setProof((current) => current ? attachAttendanceLocation(current, location) : current);
      if (position.coords.accuracy > maxGpsAccuracyMeters) {
        setLocationStatus('inaccurate');
        setError(`Location accuracy (${Math.round(position.coords.accuracy)} m) exceeds your organization's ${maxGpsAccuracyMeters} m limit. Retry location in an area with a better GPS signal.`);
      } else {
        setLocationStatus('captured');
      }
    }, (cause) => {
      const failure = describeGeolocationFailure(cause.code);
      setLocationStatus(failure.status);
      setError(failure.message);
    }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
  };

  const capture = async () => {
    setError('');
    const element = video.current;
    if (!requirementsReady) { setError('Attendance requirements are still loading. Please wait and try again.'); return; }
    if (!element || element.videoWidth === 0 || element.videoHeight === 0) { setCameraError('The camera preview is not ready. Retry camera access and try again.'); return; }
    const canvas = document.createElement('canvas'); canvas.width = element.videoWidth; canvas.height = element.videoHeight;
    const context = canvas.getContext('2d'); if (!context) { setError('Unable to capture the camera image.'); return; }
    context.drawImage(element, 0, 0);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
    if (!blob) { setError('Unable to create the camera image.'); return; }
    const file = new File([blob], 'attendance.jpg', { type: 'image/jpeg' });
    stream.current?.getTracks().forEach((track) => track.stop()); stream.current = null;
    setProof({ file });
    setPreview(URL.createObjectURL(blob));
    setLocationStatus('not-requested');
    if (requireLocation) window.setTimeout(() => captureLocation(), 0);
  };

  const useUpload = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 5 * 1024 * 1024) {
      setError('Choose a JPEG, PNG, or WebP image that is 5 MB or smaller.');
      return;
    }
    setProof({ file });
    setPreview(URL.createObjectURL(file));
    setError('');
    setLocationStatus('not-requested');
    if (requireLocation) window.setTimeout(() => captureLocation(), 0);
  };

  const submit = async () => {
    if (!punch || !proof) return;
    if (requireLocation && !proof.location) { setError('Capture a current location before submitting this punch.'); return; }
    if (requireLocation && proof.location && proof.location.accuracy > maxGpsAccuracyMeters) { setError('Location accuracy is outside the organization limit. Retry location before submitting.'); return; }
    setBusy(true); setError('');
    const body = new FormData(); body.append('image', proof.file);
    if (proof.location) {
      body.append('latitude', String(proof.location.latitude));
      body.append('longitude', String(proof.location.longitude));
      body.append('accuracy', String(proof.location.accuracy));
      body.append('locationCapturedAt', proof.location.capturedAt);
    }
    if (employeeId) body.append('employeeId', employeeId);
    if (punch === 'check-in') body.append('workLocation', workLocation);
    try {
      const response = await apiFetch(`/attendance/${punch}`, { method: 'POST', body });
      if (!response.ok) { const result = await response.json().catch(() => null); setError(friendlyAttendanceError(result?.message, response.status)); return; }
      reset(true); onComplete();
    } catch { setError('Punch could not be submitted. Your photo and location are still ready; check your connection and try again.'); }
    finally { setBusy(false); }
  };

  const mapUrl = proof?.location ? `https://www.openstreetmap.org/?mlat=${encodeURIComponent(proof.location.latitude)}&mlon=${encodeURIComponent(proof.location.longitude)}#map=17/${encodeURIComponent(proof.location.latitude)}/${encodeURIComponent(proof.location.longitude)}` : '';
  const locationReady = !requireLocation || Boolean(proof?.location && proof.location.accuracy <= maxGpsAccuracyMeters);

  return <>
    {actionMode === 'both' && <div className="flex flex-wrap gap-2"><Button onClick={() => { setPunch('check-in'); setError(''); }}>Punch In</Button><Button variant="outline" onClick={() => { setPunch('check-out'); setError(''); }}>Punch Out</Button></div>}
    {error && !punch && <p role="alert" className="text-sm text-danger">{error}</p>}
    {punch && <div role="dialog" aria-modal="true" aria-labelledby="attendance-proof-title" className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto overscroll-contain bg-black/60 px-4 py-4 sm:items-center"><section className="my-auto max-h-[calc(100dvh_-_2rem)] w-full min-w-0 max-w-xl space-y-4 overflow-y-auto overscroll-contain rounded-2xl bg-card p-5 text-foreground shadow-xl">
      <div className="flex items-start justify-between gap-3"><div><h2 id="attendance-proof-title" className="text-lg font-semibold">{punch === 'check-in' ? 'Punch In' : 'Punch Out'}</h2><p className="text-sm text-muted-foreground">Capture the required attendance photo and location.</p></div><button type="button" disabled={busy} onClick={() => reset()} className="rounded px-2 py-1 disabled:opacity-50" aria-label="Close">×</button></div>
      {requirementsReady && punch === 'check-in' && <label className="block text-sm font-medium">Work location<select aria-label="Work location" value={workLocation} onChange={(event) => setWorkLocation(event.target.value as typeof workLocation)} disabled={busy} className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3"><option value="OFFICE">Office</option>{requirements?.allowWfh && <option value="WFH">Work from home</option>}{requirements?.allowRemote && <option value="REMOTE">Remote location</option>}</select><span className="mt-1 block text-xs font-normal text-muted-foreground">Options follow your organization’s attendance policy.</span></label>}
      {!proof ? <><video ref={video} autoPlay playsInline muted className="max-h-72 w-full rounded-xl bg-black object-cover" aria-label="Camera preview"/>{cameraError && <p role="status" className="text-sm text-warning">{cameraError}</p>}<div className="flex flex-wrap gap-2"><Button type="button" disabled={!requirementsReady || busy || Boolean(cameraError)} onClick={capture}>Capture Photo</Button>{cameraError && <Button type="button" variant="outline" disabled={busy} onClick={() => { setCameraError(''); setCameraAttempt((value) => value + 1); }}>Retry camera</Button>}</div>{requirements?.allowImageUploadFallback && <label className="block text-sm">Approved image upload fallback<input type="file" accept="image/jpeg,image/png,image/webp" onChange={useUpload} className="mt-2 block w-full text-sm"/></label>}</> : <><img src={preview} alt="Captured attendance photo preview" className="max-h-72 w-full rounded-xl bg-black object-contain"/><div className="flex flex-wrap gap-2"><Button type="button" variant="outline" disabled={busy} onClick={() => { setProof(null); setPreview(''); setError(''); setCameraError(''); setLocationStatus('not-requested'); setCameraAttempt((value) => value + 1); }}>Retake photo</Button><Button type="button" onClick={submit} disabled={busy || !requirementsReady || !locationReady}>{busy ? 'Submitting…' : `Confirm ${punch === 'check-in' ? 'Punch In' : 'Punch Out'}`}</Button></div></>}
      {requireLocation && <section className="rounded-lg border border-border p-3" aria-live="polite"><div className="flex flex-wrap items-center justify-between gap-2"><p className="text-sm font-medium">Location: {locationStatus === 'captured' ? 'captured' : locationStatus === 'inaccurate' ? 'accuracy too low' : locationStatus === 'denied' ? 'permission denied' : locationStatus === 'unavailable' ? 'unavailable' : locationStatus === 'requesting' ? 'requesting permission…' : 'required'}</p>{proof && <Button type="button" variant="outline" disabled={busy || locationStatus === 'requesting'} onClick={captureLocation}>Retry location</Button>}</div>{proof?.location && <><p className="mt-1 text-xs text-muted-foreground">Accuracy ±{Math.round(proof.location.accuracy)} m · captured {new Date(proof.location.capturedAt).toLocaleTimeString()}</p><a href={mapUrl} target="_blank" rel="noreferrer" className="mt-2 inline-flex text-xs font-semibold text-primary underline">Open location preview in map</a></>}{requirements?.geofenceRequired && <ul className="mt-2 space-y-1 text-xs text-muted-foreground">{requirements.officeLocations.map((office) => <li key={office.id}>{office.name} · allowed radius {office.allowedRadiusMeters} m</li>)}</ul>}</section>}
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    </section></div>}
  </>;
}
