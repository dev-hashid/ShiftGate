import type { Coordinates, GeofenceEvaluation, UserRole } from '../types';

const EARTH_RADIUS_METERS = 6_371_000;

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

/**
 * Computes the great-circle distance in meters between two WGS84 coordinates
 * using the Haversine formula.
 */
export function haversineDistanceMeters(a: Coordinates, b: Coordinates): number {
  if (!Number.isFinite(a.lat) || !Number.isFinite(a.lng) || !Number.isFinite(b.lat) || !Number.isFinite(b.lng)) {
    throw new Error('Coordinates must be finite numbers');
  }

  const dLat = toRadians(b.lat - a.lat);
  const dLng = toRadians(b.lng - a.lng);
  const lat1 = toRadians(a.lat);
  const lat2 = toRadians(b.lat);

  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);

  const h = sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng;
  const clamped = Math.min(1, Math.max(0, h));
  const c = 2 * Math.atan2(Math.sqrt(clamped), Math.sqrt(1 - clamped));

  return Math.round(EARTH_RADIUS_METERS * c * 10) / 10;
}

/**
 * Evaluates whether a device GPS position lies within the admin-configured shop geofence.
 */
export function evaluateGeofence(
  userCoords: Coordinates,
  shopCoords: Coordinates,
  radiusMeters: number
): GeofenceEvaluation {
  const safeRadius = Math.max(10, radiusMeters);
  const distanceMeters = haversineDistanceMeters(userCoords, shopCoords);
  const inside = distanceMeters <= safeRadius;
  const excessMeters = inside ? 0 : Math.round((distanceMeters - safeRadius) * 10) / 10;

  return {
    inside,
    distanceMeters,
    excessMeters,
    radiusMeters: safeRadius,
  };
}

/**
 * Enforces the shop's geofenced login restriction: employees can only enter/clock in
 * from inside the shop boundary when strictLoginGeofence is active; shop admins
 * retain remote oversight access.
 */
export function canAccessShopSession(params: {
  role: UserRole;
  strictLoginGeofence: boolean;
  insideGeofence: boolean;
  distanceMeters?: number;
  radiusMeters?: number;
}): { allowed: boolean; reason: string } {
  if (params.role === 'admin') {
    return { allowed: true, reason: 'Admin remote console access granted.' };
  }
  if (!params.strictLoginGeofence) {
    return { allowed: true, reason: 'Geofence login lock is disabled by admin.' };
  }
  if (params.insideGeofence) {
    return { allowed: true, reason: 'Device verified inside shop geofence.' };
  }

  const distText =
    typeof params.distanceMeters === 'number' && typeof params.radiusMeters === 'number'
      ? `You are ${formatDistance(params.distanceMeters)} from the shop (limit ${Math.round(params.radiusMeters)} m).`
      : 'Your current GPS location is outside the authorized shop perimeter.';

  return {
    allowed: false,
    reason: `Shop geofence restriction active. ${distText} Move inside the shop to sign in or clock in.`,
  };
}

export function formatDistance(meters: number): string {
  if (!Number.isFinite(meters) || meters < 0) return '0 m';
  if (meters < 1000) {
    return `${Math.round(meters)} m`;
  }
  return `${(meters / 1000).toFixed(2)} km`;
}

export function formatCoordinates(lat: number, lng: number): string {
  return `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
}

/**
 * Offsets a coordinate by meters North and East (useful for realistic geofence testing).
 */
export function offsetCoordinates(origin: Coordinates, northMeters: number, eastMeters: number): Coordinates {
  const dLat = northMeters / 111_320;
  const cosLat = Math.max(0.01, Math.cos(toRadians(origin.lat)));
  const dLng = eastMeters / (111_320 * cosLat);
  return {
    lat: Math.round((origin.lat + dLat) * 1_000_000) / 1_000_000,
    lng: Math.round((origin.lng + dLng) * 1_000_000) / 1_000_000,
  };
}
