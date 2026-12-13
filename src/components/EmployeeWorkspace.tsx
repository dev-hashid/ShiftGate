import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertOctagon,
  Camera,
  CheckCircle2,
  Clock,
  Coffee,
  History,
  Lock,
  MapPin,
  Navigation,
  Play,
  ScanFace,
  ShieldCheck,
  Square,
} from 'lucide-react';
import { BiometricCameraModal } from './BiometricCameraModal';
import { GeofenceMap } from './GeofenceMap';
import type {
  BiometricVerifyResult,
  Coordinates,
  EmployeeProfile,
  GeofenceEvaluation,
  ShiftRecord,
  ShopSettings,
} from '../types';
import { canAccessShopSession, formatCoordinates, formatDistance } from '../utils/geofence';
import { calculateShiftBreakdown, formatDurationHMS, formatHoursMinutes } from '../utils/payroll';

type EmployeeTab = 'clock' | 'history' | 'biometric';

interface EmployeeWorkspaceProps {
  employee: EmployeeProfile;
  allDemoEmployees: EmployeeProfile[];
  isDemoMode: boolean;
  onSelectDemoEmployee: (uid: string) => void;
  shopSettings: ShopSettings;
  shifts: ShiftRecord[];
  activeShift: ShiftRecord | null;
  gpsSource: 'live' | 'sim_inside' | 'sim_outside';
  onChangeGpsSource: (source: 'live' | 'sim_inside' | 'sim_outside') => void;
  currentCoords: Coordinates;
  gpsAccuracyMeters: number | null;
  gpsError: string | null;
  geofenceEval: GeofenceEvaluation;
  onClockIn: (biometric: BiometricVerifyResult, notes?: string) => Promise<{ ok: boolean; error?: string }>;
  onStartBreak: () => Promise<void>;
  onEndBreak: () => Promise<void>;
  onClockOut: (biometric: BiometricVerifyResult, notes?: string) => Promise<{ ok: boolean; error?: string }>;
  onRecordBlockedAttempt: () => Promise<void>;
  onUpdateBiometricPhoto: (photoUrl: string) => Promise<void>;
}

export const EmployeeWorkspace: React.FC<EmployeeWorkspaceProps> = ({
  employee,
  allDemoEmployees,
  isDemoMode,
  onSelectDemoEmployee,
  shopSettings,
  shifts,
  activeShift,
  gpsSource,
  onChangeGpsSource,
  currentCoords,
  gpsAccuracyMeters,
  gpsError,
  geofenceEval,
  onClockIn,
  onStartBreak,
  onEndBreak,
  onClockOut,
  onRecordBlockedAttempt,
  onUpdateBiometricPhoto,
}) => {
  const [activeTab, setActiveTab] = useState<EmployeeTab>('clock');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [shiftNote, setShiftNote] = useState('');
  const [cameraModal, setCameraModal] = useState<'clock_in' | 'clock_out' | 'enroll' | null>(null);
  const [statusFeedback, setStatusFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const myShifts = useMemo(
    () =>
      shifts
        .filter((s) => s.employeeId === employee.uid)
        .sort((a, b) => b.clockInAt - a.clockInAt),
    [shifts, employee.uid]
  );

  const sessionAccess = canAccessShopSession({
    role: 'employee',
    strictLoginGeofence: shopSettings.strictLoginGeofence,
    insideGeofence: geofenceEval.inside,
    distanceMeters: geofenceEval.distanceMeters,
    radiusMeters: shopSettings.radiusMeters,
  });

  // Compute live active shift elapsed & overtime counters
  const liveMetrics = useMemo(() => {
    if (!activeShift) {
      return { workedSeconds: 0, currentBreakSeconds: 0, totalBreakSeconds: 0, overtimeSeconds: 0, pct: 0 };
    }
    const ongoingBreak =
      activeShift.status === 'on_break' && activeShift.breakStartedAt
        ? Math.max(0, Math.floor((nowMs - activeShift.breakStartedAt) / 1000))
        : 0;
    const totalBreakSeconds = activeShift.totalBreakSeconds + ongoingBreak;
    const rawElapsed = Math.max(0, Math.floor((nowMs - activeShift.clockInAt) / 1000));
    const workedSeconds = Math.max(0, rawElapsed - totalBreakSeconds);
    const thresholdSeconds = shopSettings.dailyOvertimeThresholdHours * 3600;
    const overtimeSeconds = Math.max(0, workedSeconds - thresholdSeconds);
    const pct = Math.min(100, Math.round((workedSeconds / Math.max(1, thresholdSeconds)) * 100));
    return { workedSeconds, currentBreakSeconds: ongoingBreak, totalBreakSeconds, overtimeSeconds, pct };
  }, [activeShift, nowMs, shopSettings.dailyOvertimeThresholdHours]);

  const weeklySummary = useMemo(() => {
    let regMins = 0;
    let otMins = 0;
    let breakMins = 0;
    for (const s of myShifts) {
      if (s.status === 'completed') {
        regMins += s.regularMinutes;
        otMins += s.overtimeMinutes;
        breakMins += Math.round(s.totalBreakSeconds / 60);
      }
    }
    return { regMins, otMins, breakMins, count: myShifts.filter((s) => s.status === 'completed').length };
  }, [myShifts]);

  const handleClockInClick = async () => {
    setStatusFeedback(null);
    if (!geofenceEval.inside) {
      await onRecordBlockedAttempt();
      setStatusFeedback({
        type: 'error',
        text: `Check-in blocked: you are ${formatDistance(geofenceEval.distanceMeters)} away (${formatDistance(geofenceEval.excessMeters)} outside the ${formatDistance(shopSettings.radiusMeters)} shop geofence). Admin has been notified.`,
      });
      return;
    }

    if (shopSettings.requireBiometricSelfie) {
      setCameraModal('clock_in');
    } else {
      const res = await onClockIn(
        { verified: true, faceDetected: true, confidence: 100, livenessCheck: 'Optional', reason: 'Selfie optional' },
        shiftNote
      );
      if (res.ok) {
        setShiftNote('');
        setStatusFeedback({ type: 'success', text: 'Clocked in inside shop geofence. Admin notified.' });
      } else if (res.error) {
        setStatusFeedback({ type: 'error', text: res.error });
      }
    }
  };

  const handleClockOutClick = async () => {
    setStatusFeedback(null);
    if (!geofenceEval.inside) {
      await onRecordBlockedAttempt();
      setStatusFeedback({
        type: 'error',
        text: `Clock-out blocked outside shop perimeter (${formatDistance(geofenceEval.distanceMeters)} away). Return inside ${formatDistance(shopSettings.radiusMeters)} to clock out.`,
      });
      return;
    }
    if (shopSettings.requireBiometricSelfie) {
      setCameraModal('clock_out');
    } else {
      const res = await onClockOut(
        { verified: true, faceDetected: true, confidence: 100, livenessCheck: 'Optional', reason: 'Selfie optional' },
        shiftNote
      );
      if (res.ok) {
        setShiftNote('');
        setStatusFeedback({ type: 'success', text: 'Shift completed and sent to payroll reports.' });
      } else if (res.error) {
        setStatusFeedback({ type: 'error', text: res.error });
      }
    }
  };

  const handleBiometricSuccess = async (result: BiometricVerifyResult, savedUrl?: string) => {
    const currentModal = cameraModal;
    setCameraModal(null);

    if (currentModal === 'enroll') {
      if (savedUrl) {
        await onUpdateBiometricPhoto(savedUrl);
      }
      setStatusFeedback({
        type: 'success',
        text: `Biometric face reference enrolled (${result.confidence}% clarity score).`,
      });
      return;
    }

    if (currentModal === 'clock_in') {
      const res = await onClockIn(result, shiftNote);
      if (res.ok) {
        setShiftNote('');
        setStatusFeedback({
          type: 'success',
          text: `Clocked in at ${formatDistance(geofenceEval.distanceMeters)} from shop (${result.confidence}% face match). Admin notified.`,
        });
      } else if (res.error) {
        setStatusFeedback({ type: 'error', text: res.error });
      }
    } else if (currentModal === 'clock_out') {
      const res = await onClockOut(result, shiftNote);
      if (res.ok) {
        setShiftNote('');
        setStatusFeedback({
          type: 'success',
          text: `Clocked out with ${result.confidence}% face match. Detailed shift entry logged for payroll.`,
        });
      } else if (res.error) {
        setStatusFeedback({ type: 'error', text: res.error });
      }
    }
  };

  const staffChoices = allDemoEmployees.filter((e) => e.role === 'employee');

  return (
    <div className="w-full max-w-6xl mx-auto px-3.5 sm:px-6 lg:px-8 pt-3 sm:pt-5 pb-24 lg:pb-10">
      {/* Desktop Sub-Navigation Tabs + Demo Employee Selector */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 sm:gap-4 mb-3.5 sm:mb-6">
        <div className="hidden lg:flex items-center gap-1 p-1 bg-slate-100 rounded-xl border border-slate-200">
          <button
            type="button"
            onClick={() => setActiveTab('clock')}
            className={`px-4 py-2 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap ${
              activeTab === 'clock'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Clock In / Out
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('history')}
            className={`px-4 py-2 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap ${
              activeTab === 'history'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            My Shifts ({myShifts.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('biometric')}
            className={`px-4 py-2 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap ${
              activeTab === 'biometric'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Biometric Face ID
          </button>
        </div>

        {/* GPS Location Control Bar (Real GPS + Demo Geofence Boundary Testing) */}
        <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto justify-between lg:justify-end">
          {isDemoMode && staffChoices.length > 0 && (
            <label className="flex items-center gap-1.5 text-xs text-slate-600">
              <span className="hidden sm:inline font-medium">Staff:</span>
              <select
                aria-label="Select demo employee"
                value={employee.uid}
                onChange={(e) => onSelectDemoEmployee(e.target.value)}
                className="min-h-[36px] px-2 py-1 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-900 max-w-[132px] sm:max-w-none"
              >
                {staffChoices.map((emp) => (
                  <option key={emp.uid} value={emp.uid}>
                    {emp.displayName}
                  </option>
                ))}
              </select>
            </label>
          )}

          <div
            className="flex items-center gap-0.5 p-0.5 sm:p-1 bg-slate-100 rounded-xl border border-slate-200"
            role="group"
            aria-label="GPS location source"
          >
            <button
              type="button"
              onClick={() => onChangeGpsSource('sim_inside')}
              className={`px-2 sm:px-2.5 py-1.5 rounded-lg text-[11px] sm:text-xs font-semibold transition-colors whitespace-nowrap ${
                gpsSource === 'sim_inside'
                  ? 'bg-emerald-600 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              At Shop
            </button>
            <button
              type="button"
              onClick={() => onChangeGpsSource('sim_outside')}
              className={`px-2 sm:px-2.5 py-1.5 rounded-lg text-[11px] sm:text-xs font-semibold transition-colors whitespace-nowrap ${
                gpsSource === 'sim_outside'
                  ? 'bg-red-600 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Outside Fence
            </button>
            <button
              type="button"
              onClick={() => onChangeGpsSource('live')}
              className={`px-2 sm:px-2.5 py-1.5 rounded-lg text-[11px] sm:text-xs font-semibold transition-colors whitespace-nowrap ${
                gpsSource === 'live'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Live GPS
            </button>
          </div>
        </div>
      </div>

      {/* Feedback Banner */}
      {statusFeedback && (
        <div
          role={statusFeedback.type === 'error' ? 'alert' : 'status'}
          className={`mb-4 rounded-xl px-4 py-3 border text-sm flex items-start gap-2.5 ${
            statusFeedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
              : 'bg-red-50 border-red-200 text-red-900'
          }`}
        >
          {statusFeedback.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-700 mt-0.5 shrink-0" />
          ) : (
            <AlertOctagon className="w-4 h-4 text-red-600 mt-0.5 shrink-0" />
          )}
          <span>{statusFeedback.text}</span>
        </div>
      )}

      {/* TAB 1: CLOCK IN / OUT */}
      {activeTab === 'clock' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-6 items-start">
          {/* Primary Attendance Action Column */}
          <div className="lg:col-span-7 space-y-5">
            {/* Employee Header + Geofence Lock Status */}
            <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-6">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  {employee.enrolledPhotoUrl ? (
                    <img
                      src={employee.enrolledPhotoUrl}
                      alt={employee.displayName}
                      referrerPolicy="no-referrer"
                      className="w-11 h-11 sm:w-12 sm:h-12 rounded-full object-cover border border-slate-200 shrink-0"
                    />
                  ) : (
                    <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-full bg-slate-900 text-white font-display font-bold flex items-center justify-center shrink-0">
                      {employee.displayName.slice(0, 2).toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0">
                    <h1 className="text-base sm:text-lg font-bold text-slate-900 truncate">{employee.displayName}</h1>
                    <p className="text-xs text-slate-500 truncate">
                      {employee.jobTitle} · {shopSettings.shopName}
                    </p>
                  </div>
                </div>

                <div className="text-right shrink-0">
                  <p className="text-[11px] text-slate-500">Status</p>
                  <p
                    className={`text-sm font-bold ${
                      activeShift?.status === 'active'
                        ? 'text-emerald-700'
                        : activeShift?.status === 'on_break'
                          ? 'text-amber-700'
                          : 'text-slate-700'
                    }`}
                  >
                    {activeShift?.status === 'active'
                      ? 'On Shift'
                      : activeShift?.status === 'on_break'
                        ? 'On Break'
                        : 'Off Duty'}
                  </p>
                </div>
              </div>

              {/* Strict Geofence Gate Readout */}
              <div
                className={`mt-3.5 sm:mt-5 rounded-xl p-3.5 sm:p-4 border ${
                  geofenceEval.inside
                    ? 'bg-emerald-50/70 border-emerald-200'
                    : 'bg-red-50 border-red-200'
                }`}
              >
                <div className="flex items-start justify-between gap-2.5">
                  <div className="flex items-start gap-2">
                    {geofenceEval.inside ? (
                      <MapPin className="w-4 h-4 sm:w-5 sm:h-5 text-emerald-700 mt-0.5 shrink-0" />
                    ) : (
                      <Lock className="w-4 h-4 sm:w-5 sm:h-5 text-red-600 mt-0.5 shrink-0" />
                    )}
                    <div>
                      <p
                        className={`text-xs sm:text-sm font-bold ${
                          geofenceEval.inside ? 'text-emerald-950' : 'text-red-950'
                        }`}
                      >
                        {geofenceEval.inside
                          ? 'Inside Shop Geofence — Authorized'
                          : 'Outside Shop Geofence — Login & Clock-In Locked'}
                      </p>
                      <p
                        className={`mt-0.5 text-[11px] sm:text-xs ${
                          geofenceEval.inside ? 'text-emerald-800' : 'text-red-800'
                        }`}
                      >
                        {geofenceEval.inside
                          ? `${formatDistance(geofenceEval.distanceMeters)} from shop center · Allowed perimeter ${formatDistance(shopSettings.radiusMeters)}`
                          : sessionAccess.reason}
                      </p>
                    </div>
                  </div>

                  <span className="font-mono-tabular text-xs font-semibold text-slate-700 whitespace-nowrap shrink-0">
                    {formatDistance(geofenceEval.distanceMeters)}
                  </span>
                </div>

                <div className="mt-2 pt-2 border-t border-black/5 flex flex-wrap items-center justify-between gap-1.5 text-[11px] font-mono-tabular text-slate-600">
                  <span>GPS: {formatCoordinates(currentCoords.lat, currentCoords.lng)}</span>
                  <span>
                    {gpsSource === 'live'
                      ? gpsError
                        ? `GPS alert: ${gpsError}`
                        : `Live accuracy ±${gpsAccuracyMeters ?? 15}m`
                      : gpsSource === 'sim_inside'
                        ? 'Simulated GPS · Shop floor'
                        : 'Simulated GPS · Off-site'}
                  </span>
                </div>
              </div>

              {/* Live Shift Timer & Overtime Tracker */}
              <div className="mt-4 sm:mt-5 pt-3.5 sm:pt-5 border-t border-slate-100">
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <div>
                    <p className="text-xs font-medium text-slate-500">
                      {activeShift?.status === 'on_break'
                        ? 'Break Timer Active (Paid Clock Paused)'
                        : 'Net Shift Duration'}
                    </p>
                    <p className="mt-0.5 font-mono-tabular text-3xl sm:text-5xl font-bold tracking-tight text-slate-900">
                      {activeShift?.status === 'on_break'
                        ? formatDurationHMS(liveMetrics.currentBreakSeconds)
                        : formatDurationHMS(liveMetrics.workedSeconds)}
                    </p>
                  </div>

                  <div className="flex items-center gap-4 sm:gap-5 text-xs">
                    <div>
                      <p className="text-slate-500">Break Total</p>
                      <p className="font-mono-tabular font-semibold text-slate-900 mt-0.5">
                        {formatDurationHMS(liveMetrics.totalBreakSeconds)}
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-500">Overtime</p>
                      <p
                        className={`font-mono-tabular font-semibold mt-0.5 ${
                          liveMetrics.overtimeSeconds > 0 ? 'text-amber-700' : 'text-slate-900'
                        }`}
                      >
                        {formatDurationHMS(liveMetrics.overtimeSeconds)}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Daily Overtime Progress Bar */}
                <div className="mt-3 sm:mt-4">
                  <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
                    <span>
                      Daily Regular Threshold ({shopSettings.dailyOvertimeThresholdHours}h · OT{' '}
                      {shopSettings.overtimeMultiplier}x)
                    </span>
                    <span className="font-mono-tabular font-medium text-slate-700">
                      {liveMetrics.pct}%
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        liveMetrics.overtimeSeconds > 0
                          ? 'bg-amber-500'
                          : activeShift?.status === 'on_break'
                            ? 'bg-amber-400'
                            : 'bg-emerald-600'
                      }`}
                      style={{ width: `${liveMetrics.pct}%` }}
                    />
                  </div>
                </div>
              </div>

              {/* Optional Shift Note */}
              <div className="mt-3.5 sm:mt-5">
                <label htmlFor="shift-note-input" className="block text-xs font-medium text-slate-600 mb-1">
                  Shift Note (optional)
                </label>
                <input
                  id="shift-note-input"
                  type="text"
                  maxLength={300}
                  value={shiftNote}
                  onChange={(e) => setShiftNote(e.target.value)}
                  placeholder="e.g., Opening register, stock delivery, closing cleanup"
                  className="w-full min-h-[40px] sm:min-h-[44px] px-3 py-1.5 sm:px-3.5 sm:py-2 rounded-xl border border-slate-200 bg-slate-50/70 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600"
                />
              </div>

              {/* Primary Thumb-Zone Action Buttons */}
              <div className="mt-3.5 sm:mt-5 space-y-2.5 sm:space-y-3">
                {!activeShift ? (
                  <button
                    type="button"
                    onClick={() => void handleClockInClick()}
                    className={`w-full min-h-[50px] sm:min-h-[54px] px-5 py-3 rounded-xl text-sm font-bold transition-colors flex items-center justify-center gap-2.5 ${
                      geofenceEval.inside
                        ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                        : 'bg-red-600 text-white hover:bg-red-700'
                    }`}
                  >
                    {geofenceEval.inside ? (
                      <>
                        <Camera className="w-5 h-5" />
                        {shopSettings.requireBiometricSelfie
                          ? 'Clock In with Facial Selfie'
                          : 'Clock In Inside Geofence'}
                      </>
                    ) : (
                      <>
                        <Lock className="w-5 h-5" />
                        Blocked Outside Shop Geofence
                      </>
                    )}
                  </button>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:gap-3">
                    {activeShift.status === 'active' ? (
                      <button
                        type="button"
                        onClick={() => void onStartBreak()}
                        className="min-h-[48px] sm:min-h-[52px] px-4 py-2.5 rounded-xl border border-amber-300 bg-amber-50 text-amber-950 text-sm font-bold hover:bg-amber-100 transition-colors flex items-center justify-center gap-2"
                      >
                        <Coffee className="w-4 h-4 text-amber-700" />
                        Start Break Mode
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void onEndBreak()}
                        className="min-h-[48px] sm:min-h-[52px] px-4 py-2.5 rounded-xl bg-amber-500 text-white text-sm font-bold hover:bg-amber-600 transition-colors flex items-center justify-center gap-2"
                      >
                        <Play className="w-4 h-4" />
                        Resume Shift
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => void handleClockOutClick()}
                      className="min-h-[48px] sm:min-h-[52px] px-4 py-2.5 rounded-xl bg-slate-900 text-white text-sm font-bold hover:bg-slate-800 transition-colors flex items-center justify-center gap-2"
                    >
                      <Square className="w-4 h-4" />
                      {shopSettings.requireBiometricSelfie ? 'Clock Out with Selfie' : 'Clock Out'}
                    </button>
                  </div>
                )}
              </div>
            </section>
          </div>

          {/* Right Column: Interactive Geofence Perimeter Map + Quick Stats */}
          <div className="lg:col-span-5 space-y-5">
            <section className="bg-white border border-slate-200 rounded-2xl p-5">
              <div className="flex items-center justify-between gap-2 mb-3">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">Shop Geofence Perimeter</h2>
                  <p className="text-xs text-slate-500">
                    Authorized radius: {formatDistance(shopSettings.radiusMeters)} around {shopSettings.shopName}
                  </p>
                </div>
                <Navigation className="w-4 h-4 text-slate-400 shrink-0" />
              </div>

              <GeofenceMap
                shopCoords={{ lat: shopSettings.latitude, lng: shopSettings.longitude }}
                shopName={shopSettings.shopName}
                radiusMeters={shopSettings.radiusMeters}
                userCoords={currentCoords}
                isUserInside={geofenceEval.inside}
                heightClass="h-64"
              />

              <div className="mt-4 grid grid-cols-3 gap-3 pt-4 border-t border-slate-100 text-center">
                <div>
                  <p className="text-[11px] text-slate-500">Completed</p>
                  <p className="font-mono-tabular text-base font-bold text-slate-900 mt-0.5">
                    {weeklySummary.count}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-slate-500">Regular Hrs</p>
                  <p className="font-mono-tabular text-base font-bold text-slate-900 mt-0.5">
                    {formatHoursMinutes(weeklySummary.regMins)}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-slate-500">Overtime</p>
                  <p className="font-mono-tabular text-base font-bold text-amber-700 mt-0.5">
                    {formatHoursMinutes(weeklySummary.otMins)}
                  </p>
                </div>
              </div>
            </section>
          </div>
        </div>
      )}

      {/* TAB 2: PERSONAL SHIFT HISTORY */}
      {activeTab === 'history' && (
        <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-bold text-slate-900">My Shift History</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {myShifts.length} recorded shifts · Breaks excluded from paid hours
              </p>
            </div>
            <div className="text-right font-mono-tabular text-xs text-slate-600">
              Total OT: <strong className="text-amber-700">{formatHoursMinutes(weeklySummary.otMins)}</strong>
            </div>
          </div>

          {myShifts.length === 0 ? (
            <div className="p-10 text-center">
              <Clock className="w-8 h-8 text-slate-300 mx-auto mb-2" />
              <p className="text-sm font-semibold text-slate-900">No shifts logged yet</p>
              <p className="text-xs text-slate-500 mt-1">
                Clock in from inside the shop geofence to start your first timecard.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {myShifts.map((shift) => {
                const liveBreakdown =
                  shift.status === 'completed'
                    ? null
                    : calculateShiftBreakdown({
                        clockInMs: shift.clockInAt,
                        clockOutMs: nowMs,
                        totalBreakSeconds: shift.totalBreakSeconds,
                        dailyOvertimeThresholdHours: shopSettings.dailyOvertimeThresholdHours,
                        hourlyRate: shift.hourlyRateSnapshot,
                        overtimeMultiplier: shopSettings.overtimeMultiplier,
                      });

                const regMins = liveBreakdown ? liveBreakdown.regularMinutes : shift.regularMinutes;
                const otMins = liveBreakdown ? liveBreakdown.overtimeMinutes : shift.overtimeMinutes;

                return (
                  <div key={shift.id} className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                        <span>{new Date(shift.clockInAt).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}</span>
                        <span className="text-slate-300">·</span>
                        <span className="font-mono-tabular text-xs font-medium text-slate-600">
                          {new Date(shift.clockInAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          {' – '}
                          {shift.clockOutAt
                            ? new Date(shift.clockOutAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                            : shift.status === 'on_break'
                              ? 'On Break'
                              : 'Active'}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-slate-500 font-mono-tabular">
                        GPS In: {formatCoordinates(shift.clockInLat, shift.clockInLng)} ({Math.round(shift.clockInDistanceMeters)}m)
                        {' · '}
                        Face Match: {shift.clockInBiometricVerified ? `${shift.clockInBiometricConfidence}%` : 'Pending'}
                      </p>
                      {shift.notes && <p className="mt-1 text-xs text-slate-600">{shift.notes}</p>}
                    </div>

                    <div className="flex items-center gap-5 text-right font-mono-tabular text-xs shrink-0">
                      <div>
                        <p className="text-slate-400">Break</p>
                        <p className="font-semibold text-slate-700">{Math.round(shift.totalBreakSeconds / 60)}m</p>
                      </div>
                      <div>
                        <p className="text-slate-400">Regular</p>
                        <p className="font-semibold text-slate-900">{formatHoursMinutes(regMins)}</p>
                      </div>
                      <div>
                        <p className="text-slate-400">Overtime</p>
                        <p className={`font-semibold ${otMins > 0 ? 'text-amber-700' : 'text-slate-400'}`}>
                          {formatHoursMinutes(otMins)}
                        </p>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* TAB 3: BIOMETRIC FACE ID ENROLLMENT */}
      {activeTab === 'biometric' && (
        <section className="max-w-xl bg-white border border-slate-200 rounded-2xl p-6 space-y-5">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-base font-bold text-slate-900">Biometric Facial Reference</h2>
              <p className="text-xs text-slate-500 mt-1">
                Used to verify your live selfie during every shop clock-in and clock-out.
              </p>
            </div>
            <ShieldCheck
              className={`w-6 h-6 shrink-0 ${employee.biometricEnrolled ? 'text-emerald-600' : 'text-slate-300'}`}
            />
          </div>

          <div className="flex flex-col sm:flex-row items-center gap-5 p-4 rounded-xl bg-slate-50 border border-slate-200">
            {employee.enrolledPhotoUrl ? (
              <img
                src={employee.enrolledPhotoUrl}
                alt={`${employee.displayName} enrolled facial reference`}
                referrerPolicy="no-referrer"
                className="w-24 h-24 rounded-2xl object-cover border border-slate-200 shrink-0"
              />
            ) : (
              <div className="w-24 h-24 rounded-2xl bg-slate-200 text-slate-500 flex items-center justify-center shrink-0">
                <ScanFace className="w-10 h-10" />
              </div>
            )}

            <div className="text-center sm:text-left">
              <p className="text-sm font-bold text-slate-900">
                {employee.biometricEnrolled ? 'Face ID Enrolled & Active' : 'No Reference Photo Enrolled'}
              </p>
              <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                {employee.biometricEnrolled
                  ? 'Your live clock-in and clock-out selfies are compared against this reference portrait using Gemini vision verification.'
                  : 'Capture a well-lit front-facing photo to enable biometric verification.'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setCameraModal('enroll')}
            className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 transition-colors flex items-center justify-center gap-2"
          >
            <Camera className="w-4 h-4" />
            {employee.biometricEnrolled ? 'Update Facial Reference Photo' : 'Enroll Facial Reference Photo'}
          </button>
        </section>
      )}

      {/* Mobile Bottom Tab Bar (<= 64px height, adheres to 15% mobile sticky cap) */}
      <nav
        aria-label="Employee mobile navigation"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 pb-safe"
      >
        <div className="grid grid-cols-3 h-15">
          <button
            type="button"
            onClick={() => setActiveTab('clock')}
            className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold ${
              activeTab === 'clock' ? 'text-emerald-700' : 'text-slate-500'
            }`}
          >
            <Clock className="w-5 h-5" />
            <span>Clock</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('history')}
            className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold ${
              activeTab === 'history' ? 'text-emerald-700' : 'text-slate-500'
            }`}
          >
            <History className="w-5 h-5" />
            <span>My Shifts</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('biometric')}
            className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold ${
              activeTab === 'biometric' ? 'text-emerald-700' : 'text-slate-500'
            }`}
          >
            <ScanFace className="w-5 h-5" />
            <span>Face ID</span>
          </button>
        </div>
      </nav>

      {/* Biometric Camera Modal */}
      <BiometricCameraModal
        open={cameraModal !== null}
        mode={cameraModal ?? 'clock_in'}
        employee={employee}
        isDemoMode={isDemoMode}
        onClose={() => setCameraModal(null)}
        onVerified={(result, savedUrl) => void handleBiometricSuccess(result, savedUrl)}
      />
    </div>
  );
};
