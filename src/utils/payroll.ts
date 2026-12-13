import type { EmployeeProfile, ShiftPayBreakdown, ShiftRecord, ShopSettings } from '../types';
import { formatCoordinates } from './geofence';

/**
 * Calculates net worked seconds (excluding breaks), regular vs overtime minutes,
 * and gross payroll amounts for a shift.
 */
export function calculateShiftBreakdown(params: {
  clockInMs: number;
  clockOutMs: number;
  totalBreakSeconds: number;
  dailyOvertimeThresholdHours: number;
  hourlyRate: number;
  overtimeMultiplier: number;
}): ShiftPayBreakdown {
  const rawElapsedSeconds = Math.max(0, Math.floor((params.clockOutMs - params.clockInMs) / 1000));
  const safeBreakSeconds = Math.max(0, Math.min(rawElapsedSeconds, Math.floor(params.totalBreakSeconds)));
  const workedSeconds = Math.max(0, rawElapsedSeconds - safeBreakSeconds);

  const totalWorkedMinutes = Math.round(workedSeconds / 60);
  const thresholdMinutes = Math.max(60, Math.round(params.dailyOvertimeThresholdHours * 60));

  const regularMinutes = Math.min(totalWorkedMinutes, thresholdMinutes);
  const overtimeMinutes = Math.max(0, totalWorkedMinutes - thresholdMinutes);

  const safeRate = Math.max(0, params.hourlyRate);
  const safeMultiplier = Math.max(1, params.overtimeMultiplier);

  const regularPay = roundCurrency((regularMinutes / 60) * safeRate);
  const overtimePay = roundCurrency((overtimeMinutes / 60) * safeRate * safeMultiplier);
  const totalPay = roundCurrency(regularPay + overtimePay);

  return {
    workedSeconds,
    regularMinutes,
    overtimeMinutes,
    regularPay,
    overtimePay,
    totalPay,
    isOvertime: overtimeMinutes > 0,
  };
}

export function roundCurrency(amount: number): number {
  return Math.round((amount + Number.EPSILON) * 100) / 100;
}

export function formatDurationHMS(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  return [hours, minutes, seconds].map((n) => String(n).padStart(2, '0')).join(':');
}

export function formatHoursMinutes(totalMinutes: number): string {
  const safe = Math.max(0, Math.round(totalMinutes));
  const hours = Math.floor(safe / 60);
  const mins = safe % 60;
  if (hours === 0) return `${mins}m`;
  if (mins === 0) return `${hours}h`;
  return `${hours}h ${mins}m`;
}

export function formatCurrency(amount: number): string {
  return `$${roundCurrency(amount).toFixed(2)}`;
}

/**
 * RFC-4180 CSV escaping with spreadsheet formula-injection neutralization.
 */
export function escapeCsvCell(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return '';
  let str = String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Generates a payroll-ready CSV document from filtered shift records.
 */
export function buildPayrollCsv(
  shifts: ShiftRecord[],
  employeesById: Record<string, EmployeeProfile>,
  settings: ShopSettings,
  nowMs: number = Date.now()
): string {
  const headers = [
    'Shift ID',
    'Employee ID',
    'Employee Name',
    'Job Title',
    'Status',
    'Shift Date',
    'Clock In (ISO)',
    'Clock Out (ISO)',
    'Clock In GPS',
    'Clock In Distance (m)',
    'Clock Out GPS',
    'Clock Out Distance (m)',
    'Clock In Face Match',
    'Clock Out Face Match',
    'Break Count',
    'Break Minutes',
    'Regular Hours',
    'Overtime Hours',
    'Total Paid Hours',
    'Hourly Rate ($)',
    'Overtime Multiplier',
    'Regular Pay ($)',
    'Overtime Pay ($)',
    'Gross Pay ($)',
    'Notes',
  ];

  const rows = shifts.map((shift) => {
    const employee = employeesById[shift.employeeId];
    const effectiveEndMs = shift.clockOutAt ?? nowMs;
    const liveExtraBreak =
      shift.status === 'on_break' && shift.breakStartedAt
        ? Math.max(0, Math.floor((nowMs - shift.breakStartedAt) / 1000))
        : 0;
    const totalBreakSeconds = shift.totalBreakSeconds + liveExtraBreak;

    const breakdown =
      shift.status === 'completed'
        ? {
            workedSeconds: shift.workedSeconds,
            regularMinutes: shift.regularMinutes,
            overtimeMinutes: shift.overtimeMinutes,
            regularPay: roundCurrency((shift.regularMinutes / 60) * shift.hourlyRateSnapshot),
            overtimePay: roundCurrency(
              (shift.overtimeMinutes / 60) * shift.hourlyRateSnapshot * settings.overtimeMultiplier
            ),
            totalPay: roundCurrency(
              (shift.regularMinutes / 60) * shift.hourlyRateSnapshot +
                (shift.overtimeMinutes / 60) * shift.hourlyRateSnapshot * settings.overtimeMultiplier
            ),
            isOvertime: shift.overtimeMinutes > 0,
          }
        : calculateShiftBreakdown({
            clockInMs: shift.clockInAt,
            clockOutMs: effectiveEndMs,
            totalBreakSeconds,
            dailyOvertimeThresholdHours: settings.dailyOvertimeThresholdHours,
            hourlyRate: shift.hourlyRateSnapshot || employee?.hourlyRate || 0,
            overtimeMultiplier: settings.overtimeMultiplier,
          });

    const shiftDate = new Date(shift.clockInAt).toISOString().slice(0, 10);
    const clockInIso = new Date(shift.clockInAt).toISOString();
    const clockOutIso = shift.clockOutAt ? new Date(shift.clockOutAt).toISOString() : '';
    const clockInGps = formatCoordinates(shift.clockInLat, shift.clockInLng);
    const clockOutGps =
      shift.clockOutLat !== null && shift.clockOutLng !== null
        ? formatCoordinates(shift.clockOutLat, shift.clockOutLng)
        : '';

    const regularHours = (breakdown.regularMinutes / 60).toFixed(2);
    const overtimeHours = (breakdown.overtimeMinutes / 60).toFixed(2);
    const totalPaidHours = ((breakdown.regularMinutes + breakdown.overtimeMinutes) / 60).toFixed(2);
    const breakMinutes = Math.round(totalBreakSeconds / 60);

    return [
      shift.id,
      shift.employeeId,
      shift.employeeName,
      employee?.jobTitle ?? 'Shop Associate',
      shift.status,
      shiftDate,
      clockInIso,
      clockOutIso,
      clockInGps,
      Math.round(shift.clockInDistanceMeters),
      clockOutGps,
      shift.clockOutDistanceMeters !== null ? Math.round(shift.clockOutDistanceMeters) : '',
      shift.clockInBiometricVerified ? `Verified (${shift.clockInBiometricConfidence}%)` : 'Unverified',
      shift.clockOutAt
        ? shift.clockOutBiometricVerified
          ? `Verified (${shift.clockOutBiometricConfidence}%)`
          : 'Unverified'
        : '',
      shift.breakCount,
      breakMinutes,
      regularHours,
      overtimeHours,
      totalPaidHours,
      shift.hourlyRateSnapshot.toFixed(2),
      settings.overtimeMultiplier.toFixed(2),
      breakdown.regularPay.toFixed(2),
      breakdown.overtimePay.toFixed(2),
      breakdown.totalPay.toFixed(2),
      shift.notes,
    ]
      .map(escapeCsvCell)
      .join(',');
  });

  return [headers.map(escapeCsvCell).join(','), ...rows].join('\r\n');
}
