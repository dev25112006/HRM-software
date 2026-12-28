import { distanceBetweenCoordinatesMeters, findContainingGeofence } from './geofence';

describe('attendance geofence', () => {
  const office = { id: 'office-1', name: 'Main office', latitude: 12.9716, longitude: 77.5946, allowedRadiusMeters: 200 };

  it('measures the office coordinate as zero distance', () => {
    expect(distanceBetweenCoordinatesMeters(office, office)).toBe(0);
  });

  it('accepts a point whose distance plus accuracy is within the allowed radius', () => {
    expect(findContainingGeofence({ latitude: 12.972, longitude: 77.5946, accuracy: 20 }, [office])?.office.id).toBe(office.id);
  });

  it('rejects a point outside the radius and an uncertain point that crosses the boundary', () => {
    expect(findContainingGeofence({ latitude: 12.974, longitude: 77.5946, accuracy: 5 }, [office])).toBeNull();
    expect(findContainingGeofence({ latitude: 12.9727, longitude: 77.5946, accuracy: 180 }, [office])).toBeNull();
  });

  it('accepts an employee at any active configured office when no branch is assigned', () => {
    const second = { ...office, id: 'office-2', name: 'Remote office', latitude: 19.076, longitude: 72.8777 };
    expect(findContainingGeofence({ latitude: second.latitude, longitude: second.longitude, accuracy: 10 }, [office, second])?.office.id).toBe(second.id);
  });
});
