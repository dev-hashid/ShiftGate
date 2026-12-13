import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPayrollCsv,
  calculateShiftBreakdown,
  escapeCsvCell,
  formatDurationHMS,
  formatHoursMinutes,
} from './payroll';
import type { EmployeeProfile, ShiftRecord, ShopSettings } from '../types';

test('calculateShiftBreakdown deducts breaks and calculates overtime above threshold', () => {
  const start = Date.UTC(2026, 11, 13, 8, 0, 0);
  // 10 hours elapsed minus 30 minutes break = 9.5 hours worked (8h regular + 1.5h overtime)
  const end = start + 10 * 3600 * 1000;
  const breakdown = calculateShiftBreakdown({
    clockInMs: start,
    clockOutMs: end,
    totalBreakSeconds: 30 * 60,
    dailyOvertimeThresholdHours: 8,
    hourlyRate: 20,
    overtimeMultiplier: 1.5,
  });

  assert.equal(breakdown.workedSeconds, 9.5 * 3600);
  assert.equal(breakdown.regularMinutes, 480);
  assert.equal(breakdown.overtimeMinutes, 90);
  assert.equal(breakdown.regularPay, 160);
  assert.equal(breakdown.overtimePay, 45);
  assert.equal(breakdown.totalPay, 205);
  assert.equal(breakdown.isOvertime, true);
});

test('calculateShiftBreakdown yields zero overtime for short shifts', () => {
  const start = Date.UTC(2026, 11, 13, 9, 0, 0);
  const end = start + 5 * 3600 * 1000;
  const breakdown = calculateShiftBreakdown({
    clockInMs: start,
    clockOutMs: end,
    totalBreakSeconds: 0,
    dailyOvertimeThresholdHours: 8,
    hourlyRate: 18,
    overtimeMultiplier: 1.5,
  });

  assert.equal(breakdown.regularMinutes, 300);
  assert.equal(breakdown.overtimeMinutes, 0);
  assert.equal(breakdown.totalPay, 90);
  assert.equal(breakdown.isOvertime, false);
});

test('escapeCsvCell handles quotes, commas, and spreadsheet formula injection', () => {
  assert.equal(escapeCsvCell('Hello, "World"'), '"Hello, ""World"""');
  assert.equal(escapeCsvCell('=SUM(A1:A2)'), "'=SUM(A1:A2)");
  assert.equal(escapeCsvCell('+1234'), "'+1234");
});

test('buildPayrollCsv exports all payroll columns including GPS and overtime pay', () => {
  const settings: ShopSettings = {
    shopName: 'Harbor Roast Shop',
    address: '410 Market St',
    latitude: 37.7749,
    longitude: -122.4194,
    radiusMeters: 100,
    strictLoginGeofence: true,
    dailyOvertimeThresholdHours: 8,
    overtimeMultiplier: 1.5,
    requireBiometricSelfie: true,
    updatedAt: 0,
    updatedBy: 'admin',
  };
  const emp: EmployeeProfile = {
    uid: 'emp_1',
    displayName: 'Priya Nair',
    email: 'priya@example.com',
    role: 'employee',
    jobTitle: 'Shift Lead',
    hourlyRate: 24,
    enrolledPhotoUrl: '/src/assets/images/employee_avatar_1_1797153413961.jpg',
    biometricEnrolled: true,
    active: true,
    createdAt: 0,
    updatedAt: 0,
  };
  const shift: ShiftRecord = {
    id: 'sh_101',
    employeeId: 'emp_1',
    employeeName: 'Priya Nair',
    status: 'completed',
    clockInAt: Date.UTC(2026, 11, 12, 8, 0, 0),
    clockOutAt: Date.UTC(2026, 11, 12, 17, 30, 0),
    clockInLat: 37.77492,
    clockInLng: -122.41938,
    clockInDistanceMeters: 12,
    clockOutLat: 37.77489,
    clockOutLng: -122.41941,
    clockOutDistanceMeters: 15,
    clockInBiometricVerified: true,
    clockInBiometricConfidence: 97,
    clockOutBiometricVerified: true,
    clockOutBiometricConfidence: 95,
    breakStartedAt: null,
    totalBreakSeconds: 1800,
    breakCount: 1,
    workedSeconds: 32400,
    regularMinutes: 480,
    overtimeMinutes: 60,
    hourlyRateSnapshot: 24,
    notes: 'Closing inventory',
    createdAt: 0,
    updatedAt: 0,
  };

  const csv = buildPayrollCsv([shift], { emp_1: emp }, settings);
  const lines = csv.split('\r\n');
  assert.equal(lines.length, 2);
  assert.match(lines[0], /Regular Hours,Overtime Hours,Total Paid Hours/);
  assert.match(lines[1], /Priya Nair,Shift Lead,completed/);
  assert.match(lines[1], /8\.00,1\.00,9\.00,24\.00,1\.50,192\.00,36\.00,228\.00/);
  assert.match(lines[1], /Verified \(97%\)/);
});

test('duration formatting helpers return tabular padded strings', () => {
  assert.equal(formatDurationHMS(3665), '01:01:05');
  assert.equal(formatHoursMinutes(510), '8h 30m');
});
