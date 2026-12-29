export type AttendanceLocationProof = { latitude: number; longitude: number; accuracy: number; capturedAt: string };

export function attachAttendanceLocation<T extends { file: File }>(proof: T, location: AttendanceLocationProof): T & { location: AttendanceLocationProof } {
  return { ...proof, location };
}

export function describeGeolocationFailure(code: number): { status: 'denied' | 'unavailable'; message: string } {
  if (code === 1) return { status: 'denied', message: 'Location access was denied. Allow location access in your browser settings and retry. Your captured selfie is still ready.' };
  if (code === 3) return { status: 'unavailable', message: 'Location capture timed out. Check device location services and retry. Your captured selfie is still ready.' };
  return { status: 'unavailable', message: 'Location could not be captured. Check device location services and retry. Your captured selfie is still ready.' };
}
