export type OfficeGeofence = {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  allowedRadiusMeters: number;
};

const EARTH_RADIUS_METERS = 6_371_000;

export function distanceBetweenCoordinatesMeters(
  from: { latitude: number; longitude: number },
  to: { latitude: number; longitude: number },
): number {
  const radians = (degrees: number) => degrees * (Math.PI / 180);
  const latitudeDelta = radians(to.latitude - from.latitude);
  const longitudeDelta = radians(to.longitude - from.longitude);
  const fromLatitude = radians(from.latitude);
  const toLatitude = radians(to.latitude);
  const haversine = Math.sin(latitudeDelta / 2) ** 2
    + Math.cos(fromLatitude) * Math.cos(toLatitude) * Math.sin(longitudeDelta / 2) ** 2;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(haversine)));
}

export function findContainingGeofence(
  point: { latitude: number; longitude: number; accuracy: number },
  offices: OfficeGeofence[],
): { office: OfficeGeofence; distanceMeters: number } | null {
  for (const office of offices) {
    const distanceMeters = distanceBetweenCoordinatesMeters(point, office);
    // Browser accuracy is an estimated uncertainty radius. Accept only when the
    // full uncertainty circle remains inside the configured office radius.
    if (distanceMeters + point.accuracy <= office.allowedRadiusMeters) return { office, distanceMeters };
  }
  return null;
}
