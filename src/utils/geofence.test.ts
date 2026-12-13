import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canAccessShopSession,
  evaluateGeofence,
  formatDistance,
  haversineDistanceMeters,
  offsetCoordinates,
} from './geofence';

const SHOP = { lat: 37.7749, lng: -122.4194 };

test('haversineDistanceMeters returns 0 for identical coordinates', () => {
  assert.equal(haversineDistanceMeters(SHOP, SHOP), 0);
});

test('evaluateGeofence allows employee inside 100m radius and blocks outside', () => {
  const insidePoint = offsetCoordinates(SHOP, 40, 20); // ~44.7m away
  const insideEval = evaluateGeofence(insidePoint, SHOP, 100);
  assert.equal(insideEval.inside, true);
  assert.equal(insideEval.excessMeters, 0);
  assert.ok(insideEval.distanceMeters > 40 && insideEval.distanceMeters < 50);

  const outsidePoint = offsetCoordinates(SHOP, 250, 0); // ~250m away
  const outsideEval = evaluateGeofence(outsidePoint, SHOP, 100);
  assert.equal(outsideEval.inside, false);
  assert.ok(outsideEval.excessMeters > 140 && outsideEval.excessMeters < 160);
});

test('canAccessShopSession blocks employee outside geofence when strictLoginGeofence is on', () => {
  const blocked = canAccessShopSession({
    role: 'employee',
    strictLoginGeofence: true,
    insideGeofence: false,
    distanceMeters: 320,
    radiusMeters: 100,
  });
  assert.equal(blocked.allowed, false);
  assert.match(blocked.reason, /320 m/);

  const allowedEmployee = canAccessShopSession({
    role: 'employee',
    strictLoginGeofence: true,
    insideGeofence: true,
    distanceMeters: 22,
    radiusMeters: 100,
  });
  assert.equal(allowedEmployee.allowed, true);

  const allowedAdmin = canAccessShopSession({
    role: 'admin',
    strictLoginGeofence: true,
    insideGeofence: false,
    distanceMeters: 5000,
    radiusMeters: 100,
  });
  assert.equal(allowedAdmin.allowed, true);
});

test('formatDistance switches cleanly from meters to kilometers', () => {
  assert.equal(formatDistance(85.4), '85 m');
  assert.equal(formatDistance(1450), '1.45 km');
});
