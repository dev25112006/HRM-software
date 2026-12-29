import assert from 'node:assert/strict';
import test from 'node:test';
import { attachAttendanceLocation, describeGeolocationFailure } from './attendance-proof.ts';

test('location retry attaches fresh coordinates without replacing the captured selfie', () => {
  const photo = new File(['private selfie'], 'attendance.jpg', { type: 'image/jpeg' });
  const updated = attachAttendanceLocation({ file: photo }, { latitude: 12.97, longitude: 77.59, accuracy: 15, capturedAt: '2026-12-28T09:00:00.000Z' });
  assert.equal(updated.file, photo);
  assert.deepEqual(updated.location, { latitude: 12.97, longitude: 77.59, accuracy: 15, capturedAt: '2026-12-28T09:00:00.000Z' });
});

test('location permission denial and timeout keep an actionable retry message', () => {
  assert.deepEqual(describeGeolocationFailure(1), {
    status: 'denied',
    message: 'Location access was denied. Allow location access in your browser settings and retry. Your captured selfie is still ready.',
  });
  assert.match(describeGeolocationFailure(3).message, /timed out.*retry/i);
});
