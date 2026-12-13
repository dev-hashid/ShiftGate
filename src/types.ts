export type UserRole = 'admin' | 'employee';

export type ShiftStatus = 'active' | 'on_break' | 'completed';

export type NotificationType =
  | 'clock_in'
  | 'clock_out'
  | 'break_start'
  | 'break_end'
  | 'geofence_blocked'
  | 'overtime_alert';

export interface Coordinates {
  lat: number;
  lng: number;
}

export interface ShopSettings {
  shopName: string;
  address: string;
  latitude: number;
  longitude: number;
  radiusMeters: number;
  strictLoginGeofence: boolean;
  dailyOvertimeThresholdHours: number;
  overtimeMultiplier: number;
  requireBiometricSelfie: boolean;
  updatedAt: number;
  updatedBy: string;
}

export interface EmployeeProfile {
  uid: string;
  displayName: string;
  email: string;
  role: UserRole;
  jobTitle: string;
  hourlyRate: number;
  enrolledPhotoUrl: string;
  biometricEnrolled: boolean;
  active: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface ShiftRecord {
  id: string;
  employeeId: string;
  employeeName: string;
  status: ShiftStatus;
  clockInAt: number;
  clockOutAt: number | null;
  clockInLat: number;
  clockInLng: number;
  clockInDistanceMeters: number;
  clockOutLat: number | null;
  clockOutLng: number | null;
  clockOutDistanceMeters: number | null;
  clockInBiometricVerified: boolean;
  clockInBiometricConfidence: number;
  clockOutBiometricVerified: boolean;
  clockOutBiometricConfidence: number;
  breakStartedAt: number | null;
  totalBreakSeconds: number;
  breakCount: number;
  workedSeconds: number;
  regularMinutes: number;
  overtimeMinutes: number;
  hourlyRateSnapshot: number;
  notes: string;
  createdAt: number;
  updatedAt: number;
}

export interface AdminNotification {
  id: string;
  type: NotificationType;
  employeeId: string;
  employeeName: string;
  shiftId: string;
  message: string;
  latitude: number;
  longitude: number;
  distanceMeters: number;
  withinGeofence: boolean;
  biometricVerified: boolean;
  biometricConfidence: number;
  read: boolean;
  createdAt: number;
}

export interface GeofenceEvaluation {
  inside: boolean;
  distanceMeters: number;
  excessMeters: number;
  radiusMeters: number;
}

export interface BiometricVerifyResult {
  verified: boolean;
  faceDetected: boolean;
  confidence: number;
  livenessCheck: string;
  reason: string;
}

export interface ShiftPayBreakdown {
  workedSeconds: number;
  regularMinutes: number;
  overtimeMinutes: number;
  regularPay: number;
  overtimePay: number;
  totalPay: number;
  isOvertime: boolean;
}
