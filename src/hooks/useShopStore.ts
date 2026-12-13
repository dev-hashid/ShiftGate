import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  auth,
  BOOTSTRAPPED_ADMIN_EMAIL,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
} from '../lib/firebase';
import {
  INITIAL_SHOP_SETTINGS,
  SEED_EMPLOYEES,
  SEED_NOTIFICATIONS,
  SEED_SHIFTS,
} from '../data/seedData';
import type {
  AdminNotification,
  BiometricVerifyResult,
  Coordinates,
  EmployeeProfile,
  ShiftRecord,
  ShopSettings,
  UserRole,
} from '../types';
import { evaluateGeofence, offsetCoordinates } from '../utils/geofence';
import { calculateShiftBreakdown, formatHoursMinutes } from '../utils/payroll';

const DEMO_STORAGE_KEY = 'shiftgate_demo_state_v1';

interface DemoPersistedState {
  shopSettings: ShopSettings;
  employees: EmployeeProfile[];
  shifts: ShiftRecord[];
  notifications: AdminNotification[];
}

function loadDemoState(): DemoPersistedState {
  try {
    const raw = localStorage.getItem(DEMO_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as DemoPersistedState;
      if (parsed?.shopSettings && Array.isArray(parsed.employees) && Array.isArray(parsed.shifts)) {
        return parsed;
      }
    }
  } catch {
    // ignore corrupted cache
  }
  return {
    shopSettings: INITIAL_SHOP_SETTINGS,
    employees: SEED_EMPLOYEES,
    shifts: SEED_SHIFTS,
    notifications: SEED_NOTIFICATIONS,
  };
}

function toMs(val: unknown): number {
  if (val instanceof Timestamp) return val.toMillis();
  if (typeof val === 'number') return val;
  if (val && typeof val === 'object' && 'seconds' in val) {
    return Number((val as { seconds: number }).seconds) * 1000;
  }
  return Date.now();
}

function toOptionalMs(val: unknown): number | null {
  if (val === null || val === undefined) return null;
  return toMs(val);
}

function generateId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now()}_${rand}`;
}

export type SessionMode = 'unauthenticated' | 'demo' | 'firebase';

export function useShopStore() {
  const [sessionMode, setSessionMode] = useState<SessionMode>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('autostart') === '1' ? 'demo' : 'unauthenticated';
  });

  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [isFirebaseAdmin, setIsFirebaseAdmin] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Active persona in Demo mode (Admin vs Employee switching so owner can preview both sides)
  const [demoRole, setDemoRole] = useState<UserRole>('employee');
  const [demoEmployeeId, setDemoEmployeeId] = useState<string>('emp_priya');

  // Demo persisted state
  const [demoState, setDemoState] = useState<DemoPersistedState>(() => loadDemoState());

  // Firebase live state
  const [fbSettings, setFbSettings] = useState<ShopSettings>(INITIAL_SHOP_SETTINGS);
  const [fbEmployees, setFbEmployees] = useState<EmployeeProfile[]>([]);
  const [fbShifts, setFbShifts] = useState<ShiftRecord[]>([]);
  const [fbNotifications, setFbNotifications] = useState<AdminNotification[]>([]);

  // Device Geolocation state
  const [gpsSource, setGpsSource] = useState<'live' | 'sim_inside' | 'sim_outside'>('sim_inside');
  const [liveGpsCoords, setLiveGpsCoords] = useState<Coordinates | null>(null);
  const [gpsAccuracyMeters, setGpsAccuracyMeters] = useState<number | null>(12);
  const [gpsError, setGpsError] = useState<string | null>(null);

  const shopSettings = sessionMode === 'firebase' ? fbSettings : demoState.shopSettings;
  const employees = sessionMode === 'firebase' ? fbEmployees : demoState.employees;
  const shifts = sessionMode === 'firebase' ? fbShifts : demoState.shifts;
  const notifications = sessionMode === 'firebase' ? fbNotifications : demoState.notifications;

  // Persist demo state changes
  useEffect(() => {
    if (sessionMode !== 'demo') return;
    try {
      localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(demoState));
    } catch {
      // ignore storage quota
    }
  }, [demoState, sessionMode]);

  // Subscribe to Firebase Auth state
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      if (user) {
        const isBootstrappedAdmin =
          Boolean(user.emailVerified) &&
          user.email?.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase();
        let adminDocExists = false;
        if (!isBootstrappedAdmin) {
          try {
            const snap = await getDoc(doc(db, 'admins', user.uid));
            adminDocExists = snap.exists();
          } catch {
            adminDocExists = false;
          }
        }
        const adminFlag = isBootstrappedAdmin || adminDocExists;
        setIsFirebaseAdmin(adminFlag);
        setSessionMode('firebase');

        // Ensure employee profile exists for the signed-in user
        try {
          const empRef = doc(db, 'employees', user.uid);
          const empSnap = await getDoc(empRef);
          if (!empSnap.exists()) {
            await setDoc(empRef, {
              uid: user.uid,
              displayName: (user.displayName || user.email?.split('@')[0] || 'Shop Staff').slice(0, 80),
              email: (user.email || 'staff@shop.local').slice(0, 120),
              role: adminFlag ? 'admin' : 'employee',
              jobTitle: adminFlag ? 'Store Manager' : 'Shop Associate',
              hourlyRate: adminFlag ? 32 : 20,
              enrolledPhotoUrl: '',
              biometricEnrolled: false,
              active: true,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
        } catch (err) {
          console.error('Profile bootstrap warning:', err);
        }

        // Ensure shopSettings/default exists if admin signs in for the first time
        if (adminFlag) {
          try {
            const settingsRef = doc(db, 'shopSettings', 'default');
            const settingsSnap = await getDoc(settingsRef);
            if (!settingsSnap.exists()) {
              await setDoc(settingsRef, {
                shopName: INITIAL_SHOP_SETTINGS.shopName,
                address: INITIAL_SHOP_SETTINGS.address,
                latitude: INITIAL_SHOP_SETTINGS.latitude,
                longitude: INITIAL_SHOP_SETTINGS.longitude,
                radiusMeters: INITIAL_SHOP_SETTINGS.radiusMeters,
                strictLoginGeofence: INITIAL_SHOP_SETTINGS.strictLoginGeofence,
                dailyOvertimeThresholdHours: INITIAL_SHOP_SETTINGS.dailyOvertimeThresholdHours,
                overtimeMultiplier: INITIAL_SHOP_SETTINGS.overtimeMultiplier,
                requireBiometricSelfie: INITIAL_SHOP_SETTINGS.requireBiometricSelfie,
                updatedAt: serverTimestamp(),
                updatedBy: user.uid,
              });
            }
          } catch (err) {
            console.error('Settings bootstrap warning:', err);
          }
        }
      } else {
        setIsFirebaseAdmin(false);
      }
      setAuthReady(true);
    });
    return unsub;
  }, []);

  // Attach Firestore real-time listeners when authenticated in Firebase mode
  useEffect(() => {
    if (sessionMode !== 'firebase' || !authReady || !firebaseUser) return;
    const uid = firebaseUser.uid;

    const unsubSettings = onSnapshot(
      doc(db, 'shopSettings', 'default'),
      (snap) => {
        if (snap.exists()) {
          const d = snap.data();
          setFbSettings({
            shopName: String(d.shopName || INITIAL_SHOP_SETTINGS.shopName),
            address: String(d.address || ''),
            latitude: Number(d.latitude ?? INITIAL_SHOP_SETTINGS.latitude),
            longitude: Number(d.longitude ?? INITIAL_SHOP_SETTINGS.longitude),
            radiusMeters: Number(d.radiusMeters ?? 100),
            strictLoginGeofence: Boolean(d.strictLoginGeofence),
            dailyOvertimeThresholdHours: Number(d.dailyOvertimeThresholdHours ?? 8),
            overtimeMultiplier: Number(d.overtimeMultiplier ?? 1.5),
            requireBiometricSelfie: Boolean(d.requireBiometricSelfie),
            updatedAt: toMs(d.updatedAt),
            updatedBy: String(d.updatedBy || ''),
          });
        }
      },
      (err) => {
        console.error('Shop settings listener warning:', err);
      }
    );

    const employeesQuery = isFirebaseAdmin
      ? query(collection(db, 'employees'), limit(50))
      : query(collection(db, 'employees'), where('uid', '==', uid), limit(5));

    const unsubEmployees = onSnapshot(
      employeesQuery,
      (snap) => {
        const list: EmployeeProfile[] = snap.docs.map((docSnap) => {
          const d = docSnap.data();
          return {
            uid: String(d.uid || docSnap.id),
            displayName: String(d.displayName || 'Staff'),
            email: String(d.email || ''),
            role: d.role === 'admin' ? 'admin' : 'employee',
            jobTitle: String(d.jobTitle || 'Associate'),
            hourlyRate: Number(d.hourlyRate ?? 20),
            enrolledPhotoUrl: String(d.enrolledPhotoUrl || ''),
            biometricEnrolled: Boolean(d.biometricEnrolled),
            active: d.active !== false,
            createdAt: toMs(d.createdAt),
            updatedAt: toMs(d.updatedAt),
          };
        });
        setFbEmployees(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'employees')
    );

    const shiftsQuery = isFirebaseAdmin
      ? query(collection(db, 'shifts'), orderBy('clockInAt', 'desc'), limit(100))
      : query(
          collection(db, 'shifts'),
          where('employeeId', '==', uid),
          orderBy('clockInAt', 'desc'),
          limit(50)
        );

    const unsubShifts = onSnapshot(
      shiftsQuery,
      (snap) => {
        const list: ShiftRecord[] = snap.docs.map((docSnap) => {
          const d = docSnap.data();
          return {
            id: docSnap.id,
            employeeId: String(d.employeeId),
            employeeName: String(d.employeeName),
            status: d.status === 'on_break' ? 'on_break' : d.status === 'completed' ? 'completed' : 'active',
            clockInAt: toMs(d.clockInAt),
            clockOutAt: toOptionalMs(d.clockOutAt),
            clockInLat: Number(d.clockInLat ?? 0),
            clockInLng: Number(d.clockInLng ?? 0),
            clockInDistanceMeters: Number(d.clockInDistanceMeters ?? 0),
            clockOutLat: d.clockOutLat != null ? Number(d.clockOutLat) : null,
            clockOutLng: d.clockOutLng != null ? Number(d.clockOutLng) : null,
            clockOutDistanceMeters: d.clockOutDistanceMeters != null ? Number(d.clockOutDistanceMeters) : null,
            clockInBiometricVerified: Boolean(d.clockInBiometricVerified),
            clockInBiometricConfidence: Number(d.clockInBiometricConfidence ?? 0),
            clockOutBiometricVerified: Boolean(d.clockOutBiometricVerified),
            clockOutBiometricConfidence: Number(d.clockOutBiometricConfidence ?? 0),
            breakStartedAt: toOptionalMs(d.breakStartedAt),
            totalBreakSeconds: Number(d.totalBreakSeconds ?? 0),
            breakCount: Number(d.breakCount ?? 0),
            workedSeconds: Number(d.workedSeconds ?? 0),
            regularMinutes: Number(d.regularMinutes ?? 0),
            overtimeMinutes: Number(d.overtimeMinutes ?? 0),
            hourlyRateSnapshot: Number(d.hourlyRateSnapshot ?? 20),
            notes: String(d.notes || ''),
            createdAt: toMs(d.createdAt),
            updatedAt: toMs(d.updatedAt),
          };
        });
        setFbShifts(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'shifts')
    );

    const notifQuery = isFirebaseAdmin
      ? query(collection(db, 'notifications'), orderBy('createdAt', 'desc'), limit(60))
      : query(
          collection(db, 'notifications'),
          where('employeeId', '==', uid),
          orderBy('createdAt', 'desc'),
          limit(25)
        );

    const unsubNotifications = onSnapshot(
      notifQuery,
      (snap) => {
        const list: AdminNotification[] = snap.docs.map((docSnap) => {
          const d = docSnap.data();
          return {
            id: docSnap.id,
            type: d.type || 'clock_in',
            employeeId: String(d.employeeId),
            employeeName: String(d.employeeName),
            shiftId: String(d.shiftId || ''),
            message: String(d.message || ''),
            latitude: Number(d.latitude ?? 0),
            longitude: Number(d.longitude ?? 0),
            distanceMeters: Number(d.distanceMeters ?? 0),
            withinGeofence: Boolean(d.withinGeofence),
            biometricVerified: Boolean(d.biometricVerified),
            biometricConfidence: Number(d.biometricConfidence ?? 0),
            read: Boolean(d.read),
            createdAt: toMs(d.createdAt),
          };
        });
        setFbNotifications(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'notifications')
    );

    return () => {
      unsubSettings();
      unsubEmployees();
      unsubShifts();
      unsubNotifications();
    };
  }, [sessionMode, authReady, firebaseUser, isFirebaseAdmin]);

  // Live HTML5 Geolocation watcher when gpsSource === 'live'
  useEffect(() => {
    if (gpsSource !== 'live') return;
    if (!navigator.geolocation) {
      setGpsError('Browser geolocation is unavailable on this device.');
      return;
    }
    setGpsError(null);
    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        setLiveGpsCoords({
          lat: Math.round(pos.coords.latitude * 1_000_000) / 1_000_000,
          lng: Math.round(pos.coords.longitude * 1_000_000) / 1_000_000,
        });
        setGpsAccuracyMeters(Math.round(pos.coords.accuracy));
        setGpsError(null);
      },
      (err) => {
        setGpsError(err.message || 'Location permission denied.');
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 5000 }
    );
    return () => navigator.geolocation.clearWatch(watchId);
  }, [gpsSource]);

  const currentCoords: Coordinates = useMemo(() => {
    const shopCenter = { lat: shopSettings.latitude, lng: shopSettings.longitude };
    if (gpsSource === 'live' && liveGpsCoords) {
      return liveGpsCoords;
    }
    if (gpsSource === 'sim_outside') {
      return offsetCoordinates(shopCenter, Math.max(shopSettings.radiusMeters + 240, 340), 90);
    }
    return offsetCoordinates(shopCenter, 14, -12); // ~18m from shop center
  }, [gpsSource, liveGpsCoords, shopSettings.latitude, shopSettings.longitude, shopSettings.radiusMeters]);

  const geofenceEval = useMemo(
    () =>
      evaluateGeofence(
        currentCoords,
        { lat: shopSettings.latitude, lng: shopSettings.longitude },
        shopSettings.radiusMeters
      ),
    [currentCoords, shopSettings.latitude, shopSettings.longitude, shopSettings.radiusMeters]
  );

  const currentRole: UserRole =
    sessionMode === 'firebase' ? (isFirebaseAdmin ? 'admin' : 'employee') : demoRole;

  const currentEmployee: EmployeeProfile | null = useMemo(() => {
    if (sessionMode === 'firebase' && firebaseUser) {
      return (
        employees.find((e) => e.uid === firebaseUser.uid) ?? {
          uid: firebaseUser.uid,
          displayName: firebaseUser.displayName || firebaseUser.email || 'Shop User',
          email: firebaseUser.email || '',
          role: isFirebaseAdmin ? 'admin' : 'employee',
          jobTitle: isFirebaseAdmin ? 'Store Manager' : 'Shop Associate',
          hourlyRate: isFirebaseAdmin ? 32 : 20,
          enrolledPhotoUrl: '',
          biometricEnrolled: false,
          active: true,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        }
      );
    }
    if (sessionMode === 'demo') {
      if (demoRole === 'admin') {
        return employees.find((e) => e.role === 'admin') ?? employees[0] ?? null;
      }
      return employees.find((e) => e.uid === demoEmployeeId) ?? employees[0] ?? null;
    }
    return null;
  }, [sessionMode, firebaseUser, employees, isFirebaseAdmin, demoRole, demoEmployeeId]);

  const activeShiftForCurrentUser: ShiftRecord | null = useMemo(() => {
    if (!currentEmployee) return null;
    return (
      shifts.find(
        (s) => s.employeeId === currentEmployee.uid && (s.status === 'active' || s.status === 'on_break')
      ) ?? null
    );
  }, [shifts, currentEmployee]);

  // --- Auth Actions ---
  const loginWithGoogle = useCallback(async () => {
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
      setGpsSource('live');
    } catch (err: unknown) {
      setAuthError(err instanceof Error ? err.message : 'Google sign-in failed.');
    }
  }, []);

  const enterDemoMode = useCallback((initialRole: UserRole = 'employee') => {
    setDemoRole(initialRole);
    setSessionMode('demo');
  }, []);

  const logout = useCallback(async () => {
    if (sessionMode === 'firebase') {
      await signOut(auth);
    }
    setSessionMode('unauthenticated');
  }, [sessionMode]);

  // --- Notification Emitter ---
  const emitNotification = useCallback(
    async (payload: Omit<AdminNotification, 'id' | 'read' | 'createdAt'>) => {
      const notifId = generateId('notif');
      if (sessionMode === 'demo') {
        const entry: AdminNotification = {
          ...payload,
          id: notifId,
          read: false,
          createdAt: Date.now(),
        };
        setDemoState((prev) => ({
          ...prev,
          notifications: [entry, ...prev.notifications].slice(0, 80),
        }));
        return;
      }

      if (sessionMode === 'firebase') {
        try {
          await setDoc(doc(db, 'notifications', notifId), {
            type: payload.type,
            employeeId: payload.employeeId,
            employeeName: payload.employeeName.slice(0, 80),
            shiftId: payload.shiftId.slice(0, 128),
            message: payload.message.slice(0, 240),
            latitude: payload.latitude,
            longitude: payload.longitude,
            distanceMeters: payload.distanceMeters,
            withinGeofence: payload.withinGeofence,
            biometricVerified: payload.biometricVerified,
            biometricConfidence: payload.biometricConfidence,
            read: false,
            createdAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, `notifications/${notifId}`);
        }
      }
    },
    [sessionMode]
  );

  // --- Shift Actions ---
  const recordBlockedGeofenceAttempt = useCallback(async () => {
    if (!currentEmployee) return;
    await emitNotification({
      type: 'geofence_blocked',
      employeeId: currentEmployee.uid,
      employeeName: currentEmployee.displayName,
      shiftId: '',
      message: `Check-in blocked outside ${Math.round(shopSettings.radiusMeters)} m geofence (${Math.round(geofenceEval.distanceMeters)} m away).`,
      latitude: currentCoords.lat,
      longitude: currentCoords.lng,
      distanceMeters: geofenceEval.distanceMeters,
      withinGeofence: false,
      biometricVerified: false,
      biometricConfidence: 0,
    });
  }, [currentEmployee, emitNotification, shopSettings.radiusMeters, geofenceEval.distanceMeters, currentCoords]);

  const clockIn = useCallback(
    async (biometric: BiometricVerifyResult, notes = '') => {
      if (!currentEmployee) return { ok: false, error: 'No active employee profile.' };
      if (!geofenceEval.inside) {
        await recordBlockedGeofenceAttempt();
        return {
          ok: false,
          error: `Clock-in blocked: you are ${Math.round(geofenceEval.distanceMeters)} m from the shop (limit ${Math.round(shopSettings.radiusMeters)} m).`,
        };
      }

      const shiftId = generateId('shift');
      const nowMs = Date.now();
      const safeNotes = notes.trim().slice(0, 300);

      if (sessionMode === 'demo') {
        const newShift: ShiftRecord = {
          id: shiftId,
          employeeId: currentEmployee.uid,
          employeeName: currentEmployee.displayName,
          status: 'active',
          clockInAt: nowMs,
          clockOutAt: null,
          clockInLat: currentCoords.lat,
          clockInLng: currentCoords.lng,
          clockInDistanceMeters: geofenceEval.distanceMeters,
          clockOutLat: null,
          clockOutLng: null,
          clockOutDistanceMeters: null,
          clockInBiometricVerified: biometric.verified,
          clockInBiometricConfidence: biometric.confidence,
          clockOutBiometricVerified: false,
          clockOutBiometricConfidence: 0,
          breakStartedAt: null,
          totalBreakSeconds: 0,
          breakCount: 0,
          workedSeconds: 0,
          regularMinutes: 0,
          overtimeMinutes: 0,
          hourlyRateSnapshot: currentEmployee.hourlyRate,
          notes: safeNotes,
          createdAt: nowMs,
          updatedAt: nowMs,
        };
        setDemoState((prev) => ({
          ...prev,
          shifts: [newShift, ...prev.shifts],
        }));
      } else if (sessionMode === 'firebase') {
        try {
          await setDoc(doc(db, 'shifts', shiftId), {
            employeeId: currentEmployee.uid,
            employeeName: currentEmployee.displayName.slice(0, 80),
            status: 'active',
            clockInAt: serverTimestamp(),
            clockOutAt: null,
            clockInLat: currentCoords.lat,
            clockInLng: currentCoords.lng,
            clockInDistanceMeters: geofenceEval.distanceMeters,
            clockOutLat: null,
            clockOutLng: null,
            clockOutDistanceMeters: null,
            clockInBiometricVerified: biometric.verified,
            clockInBiometricConfidence: biometric.confidence,
            clockOutBiometricVerified: false,
            clockOutBiometricConfidence: 0,
            breakStartedAt: null,
            totalBreakSeconds: 0,
            breakCount: 0,
            workedSeconds: 0,
            regularMinutes: 0,
            overtimeMinutes: 0,
            hourlyRateSnapshot: currentEmployee.hourlyRate,
            notes: safeNotes,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, `shifts/${shiftId}`);
        }
      }

      await emitNotification({
        type: 'clock_in',
        employeeId: currentEmployee.uid,
        employeeName: currentEmployee.displayName,
        shiftId,
        message: `Clocked in inside geofence (${Math.round(geofenceEval.distanceMeters)} m) with ${biometric.confidence}% facial match.`,
        latitude: currentCoords.lat,
        longitude: currentCoords.lng,
        distanceMeters: geofenceEval.distanceMeters,
        withinGeofence: true,
        biometricVerified: biometric.verified,
        biometricConfidence: biometric.confidence,
      });

      return { ok: true };
    },
    [
      currentEmployee,
      geofenceEval,
      shopSettings.radiusMeters,
      currentCoords,
      sessionMode,
      emitNotification,
      recordBlockedGeofenceAttempt,
    ]
  );

  const startBreak = useCallback(async () => {
    if (!currentEmployee || !activeShiftForCurrentUser || activeShiftForCurrentUser.status !== 'active') return;
    const shift = activeShiftForCurrentUser;
    const nowMs = Date.now();

    if (sessionMode === 'demo') {
      setDemoState((prev) => ({
        ...prev,
        shifts: prev.shifts.map((s) =>
          s.id === shift.id
            ? { ...s, status: 'on_break', breakStartedAt: nowMs, breakCount: s.breakCount + 1, updatedAt: nowMs }
            : s
        ),
      }));
    } else if (sessionMode === 'firebase') {
      try {
        await updateDoc(doc(db, 'shifts', shift.id), {
          status: 'on_break',
          breakStartedAt: serverTimestamp(),
          breakCount: shift.breakCount + 1,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `shifts/${shift.id}`);
      }
    }

    await emitNotification({
      type: 'break_start',
      employeeId: currentEmployee.uid,
      employeeName: currentEmployee.displayName,
      shiftId: shift.id,
      message: `Entered break mode (#${shift.breakCount + 1}) at ${Math.round(geofenceEval.distanceMeters)} m from shop.`,
      latitude: currentCoords.lat,
      longitude: currentCoords.lng,
      distanceMeters: geofenceEval.distanceMeters,
      withinGeofence: geofenceEval.inside,
      biometricVerified: shift.clockInBiometricVerified,
      biometricConfidence: shift.clockInBiometricConfidence,
    });
  }, [currentEmployee, activeShiftForCurrentUser, sessionMode, emitNotification, geofenceEval, currentCoords]);

  const endBreak = useCallback(async () => {
    if (!currentEmployee || !activeShiftForCurrentUser || activeShiftForCurrentUser.status !== 'on_break') return;
    const shift = activeShiftForCurrentUser;
    const nowMs = Date.now();
    const breakElapsed = shift.breakStartedAt
      ? Math.max(1, Math.floor((nowMs - shift.breakStartedAt) / 1000))
      : 0;
    const updatedBreakTotal = shift.totalBreakSeconds + breakElapsed;

    if (sessionMode === 'demo') {
      setDemoState((prev) => ({
        ...prev,
        shifts: prev.shifts.map((s) =>
          s.id === shift.id
            ? { ...s, status: 'active', breakStartedAt: null, totalBreakSeconds: updatedBreakTotal, updatedAt: nowMs }
            : s
        ),
      }));
    } else if (sessionMode === 'firebase') {
      try {
        await updateDoc(doc(db, 'shifts', shift.id), {
          status: 'active',
          breakStartedAt: null,
          totalBreakSeconds: updatedBreakTotal,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `shifts/${shift.id}`);
      }
    }

    await emitNotification({
      type: 'break_end',
      employeeId: currentEmployee.uid,
      employeeName: currentEmployee.displayName,
      shiftId: shift.id,
      message: `Resumed shift after ${Math.max(1, Math.round(breakElapsed / 60))}m break.`,
      latitude: currentCoords.lat,
      longitude: currentCoords.lng,
      distanceMeters: geofenceEval.distanceMeters,
      withinGeofence: geofenceEval.inside,
      biometricVerified: shift.clockInBiometricVerified,
      biometricConfidence: shift.clockInBiometricConfidence,
    });
  }, [currentEmployee, activeShiftForCurrentUser, sessionMode, emitNotification, geofenceEval, currentCoords]);

  const clockOut = useCallback(
    async (biometric: BiometricVerifyResult, notes = '') => {
      if (!currentEmployee || !activeShiftForCurrentUser) return { ok: false, error: 'No active shift found.' };
      if (!geofenceEval.inside) {
        await recordBlockedGeofenceAttempt();
        return {
          ok: false,
          error: `Clock-out blocked: move inside the ${Math.round(shopSettings.radiusMeters)} m shop boundary.`,
        };
      }

      const shift = activeShiftForCurrentUser;
      const nowMs = Date.now();
      const extraBreak =
        shift.status === 'on_break' && shift.breakStartedAt
          ? Math.max(0, Math.floor((nowMs - shift.breakStartedAt) / 1000))
          : 0;
      const totalBreakSeconds = shift.totalBreakSeconds + extraBreak;

      const breakdown = calculateShiftBreakdown({
        clockInMs: shift.clockInAt,
        clockOutMs: nowMs,
        totalBreakSeconds,
        dailyOvertimeThresholdHours: shopSettings.dailyOvertimeThresholdHours,
        hourlyRate: shift.hourlyRateSnapshot || currentEmployee.hourlyRate,
        overtimeMultiplier: shopSettings.overtimeMultiplier,
      });

      const mergedNotes = (notes.trim() || shift.notes).slice(0, 300);

      if (sessionMode === 'demo') {
        setDemoState((prev) => ({
          ...prev,
          shifts: prev.shifts.map((s) =>
            s.id === shift.id
              ? {
                  ...s,
                  status: 'completed',
                  clockOutAt: nowMs,
                  clockOutLat: currentCoords.lat,
                  clockOutLng: currentCoords.lng,
                  clockOutDistanceMeters: geofenceEval.distanceMeters,
                  clockOutBiometricVerified: biometric.verified,
                  clockOutBiometricConfidence: biometric.confidence,
                  breakStartedAt: null,
                  totalBreakSeconds,
                  workedSeconds: breakdown.workedSeconds,
                  regularMinutes: breakdown.regularMinutes,
                  overtimeMinutes: breakdown.overtimeMinutes,
                  notes: mergedNotes,
                  updatedAt: nowMs,
                }
              : s
          ),
        }));
      } else if (sessionMode === 'firebase') {
        try {
          await updateDoc(doc(db, 'shifts', shift.id), {
            status: 'completed',
            clockOutAt: serverTimestamp(),
            clockOutLat: currentCoords.lat,
            clockOutLng: currentCoords.lng,
            clockOutDistanceMeters: geofenceEval.distanceMeters,
            clockOutBiometricVerified: biometric.verified,
            clockOutBiometricConfidence: biometric.confidence,
            breakStartedAt: null,
            totalBreakSeconds,
            workedSeconds: breakdown.workedSeconds,
            regularMinutes: breakdown.regularMinutes,
            overtimeMinutes: breakdown.overtimeMinutes,
            notes: mergedNotes,
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `shifts/${shift.id}`);
        }
      }

      const otSuffix =
        breakdown.overtimeMinutes > 0
          ? ` Logged ${formatHoursMinutes(breakdown.overtimeMinutes)} overtime.`
          : '';
      await emitNotification({
        type: 'clock_out',
        employeeId: currentEmployee.uid,
        employeeName: currentEmployee.displayName,
        shiftId: shift.id,
        message: `Clocked out (${Math.round(geofenceEval.distanceMeters)} m) with ${biometric.confidence}% facial match.${otSuffix}`,
        latitude: currentCoords.lat,
        longitude: currentCoords.lng,
        distanceMeters: geofenceEval.distanceMeters,
        withinGeofence: true,
        biometricVerified: biometric.verified,
        biometricConfidence: biometric.confidence,
      });

      return { ok: true };
    },
    [
      currentEmployee,
      activeShiftForCurrentUser,
      geofenceEval,
      shopSettings,
      currentCoords,
      sessionMode,
      emitNotification,
      recordBlockedGeofenceAttempt,
    ]
  );

  // --- Biometric Enrollment ---
  const updateBiometricEnrollment = useCallback(
    async (photoUrl: string) => {
      if (!currentEmployee) return;
      const nowMs = Date.now();
      if (sessionMode === 'demo') {
        setDemoState((prev) => ({
          ...prev,
          employees: prev.employees.map((e) =>
            e.uid === currentEmployee.uid
              ? { ...e, enrolledPhotoUrl: photoUrl, biometricEnrolled: true, updatedAt: nowMs }
              : e
          ),
        }));
      } else if (sessionMode === 'firebase') {
        try {
          await updateDoc(doc(db, 'employees', currentEmployee.uid), {
            enrolledPhotoUrl: photoUrl.slice(0, 300),
            biometricEnrolled: true,
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `employees/${currentEmployee.uid}`);
        }
      }
    },
    [currentEmployee, sessionMode]
  );

  // --- Admin Actions ---
  const saveShopSettings = useCallback(
    async (next: Omit<ShopSettings, 'updatedAt' | 'updatedBy'>) => {
      const nowMs = Date.now();
      const updater = currentEmployee?.uid || 'admin_owner';
      const sanitized: ShopSettings = {
        shopName: next.shopName.trim().slice(0, 100) || 'My Shop',
        address: next.address.trim().slice(0, 250),
        latitude: Math.max(-90, Math.min(90, next.latitude)),
        longitude: Math.max(-180, Math.min(180, next.longitude)),
        radiusMeters: Math.max(25, Math.min(2000, Math.round(next.radiusMeters))),
        strictLoginGeofence: Boolean(next.strictLoginGeofence),
        dailyOvertimeThresholdHours: Math.max(1, Math.min(24, Number(next.dailyOvertimeThresholdHours) || 8)),
        overtimeMultiplier: Math.max(1, Math.min(3, Number(next.overtimeMultiplier) || 1.5)),
        requireBiometricSelfie: Boolean(next.requireBiometricSelfie),
        updatedAt: nowMs,
        updatedBy: updater,
      };

      if (sessionMode === 'demo') {
        setDemoState((prev) => ({ ...prev, shopSettings: sanitized }));
        return;
      }
      if (sessionMode === 'firebase') {
        try {
          await setDoc(doc(db, 'shopSettings', 'default'), {
            ...sanitized,
            updatedAt: serverTimestamp(),
            updatedBy: updater,
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.WRITE, 'shopSettings/default');
        }
      }
    },
    [currentEmployee, sessionMode]
  );

  const markNotificationRead = useCallback(
    async (notificationId: string) => {
      if (sessionMode === 'demo') {
        setDemoState((prev) => ({
          ...prev,
          notifications: prev.notifications.map((n) => (n.id === notificationId ? { ...n, read: true } : n)),
        }));
        return;
      }
      if (sessionMode === 'firebase') {
        try {
          await updateDoc(doc(db, 'notifications', notificationId), { read: true });
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `notifications/${notificationId}`);
        }
      }
    },
    [sessionMode]
  );

  const markAllNotificationsRead = useCallback(async () => {
    const unread = notifications.filter((n) => !n.read);
    if (unread.length === 0) return;

    if (sessionMode === 'demo') {
      setDemoState((prev) => ({
        ...prev,
        notifications: prev.notifications.map((n) => ({ ...n, read: true })),
      }));
      return;
    }

    if (sessionMode === 'firebase') {
      await Promise.all(
        unread.map((n) =>
          updateDoc(doc(db, 'notifications', n.id), { read: true }).catch((err) =>
            handleFirestoreError(err, OperationType.UPDATE, `notifications/${n.id}`)
          )
        )
      );
    }
  }, [notifications, sessionMode]);

  const addEmployee = useCallback(
    async (input: { displayName: string; email: string; jobTitle: string; hourlyRate: number }) => {
      const uid = generateId('emp');
      const nowMs = Date.now();
      const newEmp: EmployeeProfile = {
        uid,
        displayName: input.displayName.trim().slice(0, 80),
        email: input.email.trim().toLowerCase().slice(0, 120),
        role: 'employee',
        jobTitle: input.jobTitle.trim().slice(0, 60) || 'Shop Associate',
        hourlyRate: Math.max(0, Math.min(500, Number(input.hourlyRate) || 18)),
        enrolledPhotoUrl: '',
        biometricEnrolled: false,
        active: true,
        createdAt: nowMs,
        updatedAt: nowMs,
      };

      if (sessionMode === 'demo') {
        setDemoState((prev) => ({ ...prev, employees: [newEmp, ...prev.employees] }));
        return;
      }
      if (sessionMode === 'firebase') {
        try {
          await setDoc(doc(db, 'employees', uid), {
            ...newEmp,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, `employees/${uid}`);
        }
      }
    },
    [sessionMode]
  );

  const updateEmployeeRate = useCallback(
    async (uid: string, hourlyRate: number, active: boolean) => {
      const clampedRate = Math.max(0, Math.min(500, Number(hourlyRate) || 0));
      const nowMs = Date.now();
      if (sessionMode === 'demo') {
        setDemoState((prev) => ({
          ...prev,
          employees: prev.employees.map((e) =>
            e.uid === uid ? { ...e, hourlyRate: clampedRate, active, updatedAt: nowMs } : e
          ),
        }));
        return;
      }
      if (sessionMode === 'firebase') {
        try {
          await updateDoc(doc(db, 'employees', uid), {
            hourlyRate: clampedRate,
            active,
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `employees/${uid}`);
        }
      }
    },
    [sessionMode]
  );

  const resetDemoData = useCallback(() => {
    localStorage.removeItem(DEMO_STORAGE_KEY);
    setDemoState({
      shopSettings: INITIAL_SHOP_SETTINGS,
      employees: SEED_EMPLOYEES,
      shifts: SEED_SHIFTS,
      notifications: SEED_NOTIFICATIONS,
    });
  }, []);

  return {
    sessionMode,
    authReady,
    authError,
    currentRole,
    currentEmployee,
    demoRole,
    setDemoRole,
    demoEmployeeId,
    setDemoEmployeeId,
    shopSettings,
    employees,
    shifts,
    notifications,
    activeShiftForCurrentUser,
    gpsSource,
    setGpsSource,
    currentCoords,
    gpsAccuracyMeters,
    gpsError,
    geofenceEval,
    loginWithGoogle,
    enterDemoMode,
    logout,
    clockIn,
    startBreak,
    endBreak,
    clockOut,
    recordBlockedGeofenceAttempt,
    updateBiometricEnrollment,
    saveShopSettings,
    markNotificationRead,
    markAllNotificationsRead,
    addEmployee,
    updateEmployeeRate,
    resetDemoData,
  };
}
