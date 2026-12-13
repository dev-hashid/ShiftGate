import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Check,
  CheckCheck,
  Clock,
  Coffee,
  Download,
  FileSpreadsheet,
  LocateFixed,
  MapPin,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  UserPlus,
  Users,
} from 'lucide-react';
import { useMapsLibrary } from '@vis.gl/react-google-maps';
import { GeofenceMap, type MapEventPin } from './GeofenceMap';
import { useAutocompleteSuggestions } from '../hooks/useAutocompleteSuggestions';
import type { AdminNotification, EmployeeProfile, ShiftRecord, ShopSettings } from '../types';
import { formatCoordinates, formatDistance } from '../utils/geofence';
import {
  buildPayrollCsv,
  calculateShiftBreakdown,
  formatCurrency,
  formatHoursMinutes,
} from '../utils/payroll';

type AdminSection = 'live' | 'reports' | 'geofence' | 'staff';

interface AdminDashboardProps {
  shopSettings: ShopSettings;
  employees: EmployeeProfile[];
  shifts: ShiftRecord[];
  notifications: AdminNotification[];
  onSaveShopSettings: (next: Omit<ShopSettings, 'updatedAt' | 'updatedBy'>) => Promise<void>;
  onMarkNotificationRead: (id: string) => Promise<void>;
  onMarkAllNotificationsRead: () => Promise<void>;
  onAddEmployee: (input: {
    displayName: string;
    email: string;
    jobTitle: string;
    hourlyRate: number;
  }) => Promise<void>;
  onUpdateEmployeeRate: (uid: string, hourlyRate: number, active: boolean) => Promise<void>;
}

const PlaceAddressSearch: React.FC<{
  onSelectPlace: (address: string, lat: number, lng: number) => void;
}> = ({ onSelectPlace }) => {
  const placesLib = useMapsLibrary('places');
  const [queryText, setQueryText] = useState('');
  const { suggestions, error, retry, resetSession } = useAutocompleteSuggestions(queryText);

  const handleSelect = async (suggestion: google.maps.places.AutocompleteSuggestion) => {
    if (!placesLib || !suggestion.placePrediction) return;
    try {
      const place = suggestion.placePrediction.toPlace();
      await place.fetchFields({
        fields: ['displayName', 'formattedAddress', 'location'],
      });
      if (place.location) {
        onSelectPlace(
          place.formattedAddress || place.displayName || queryText,
          Math.round(place.location.lat() * 1_000_000) / 1_000_000,
          Math.round(place.location.lng() * 1_000_000) / 1_000_000
        );
      }
      setQueryText('');
      resetSession();
    } catch (err) {
      console.error('Place detail fetch failed:', err);
    }
  };

  return (
    <div className="relative">
      <label htmlFor="shop-address-search" className="block text-xs font-medium text-slate-600 mb-1.5">
        Search Shop Street Address (Google Places)
      </label>
      <div className="relative">
        <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          id="shop-address-search"
          type="text"
          value={queryText}
          onChange={(e) => setQueryText(e.target.value)}
          placeholder="Search address to center shop geofence..."
          className="w-full min-h-[42px] pl-9 pr-3 py-2 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600"
        />
      </div>

      {error && (
        <div className="mt-1.5 text-xs text-amber-800 flex items-center justify-between gap-2">
          <span>Address search temporarily unavailable.</span>
          <button type="button" onClick={retry} className="underline font-semibold">
            Retry
          </button>
        </div>
      )}

      {suggestions.length > 0 && (
        <ul className="absolute z-30 mt-1 w-full bg-white border border-slate-200 rounded-xl shadow-lg max-h-52 overflow-y-auto divide-y divide-slate-100">
          {suggestions.map((suggestion) => {
            const pred = suggestion.placePrediction;
            if (!pred) return null;
            return (
              <li key={pred.placeId || pred.text.text}>
                <button
                  type="button"
                  onClick={() => void handleSelect(suggestion)}
                  className="w-full text-left px-3.5 py-2.5 text-xs text-slate-800 hover:bg-slate-50 transition-colors"
                >
                  {pred.text.text}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};

export const AdminDashboard: React.FC<AdminDashboardProps> = ({
  shopSettings,
  employees,
  shifts,
  notifications,
  onSaveShopSettings,
  onMarkNotificationRead,
  onMarkAllNotificationsRead,
  onAddEmployee,
  onUpdateEmployeeRate,
}) => {
  const [section, setSection] = useState<AdminSection>('live');

  // Notifications filter
  const [notifFilter, setNotifFilter] = useState<'all' | 'clock_in' | 'clock_out' | 'alerts'>('all');

  // Reports filters & CSV export notice
  const [reportSearch, setReportSearch] = useState('');
  const [reportStatus, setReportStatus] = useState<'all' | 'active' | 'on_break' | 'completed' | 'overtime'>('all');
  const [csvExportMessage, setCsvExportMessage] = useState<string | null>(null);

  // Geofence Settings form state
  const [shopName, setShopName] = useState(shopSettings.shopName);
  const [address, setAddress] = useState(shopSettings.address);
  const [latitude, setLatitude] = useState(shopSettings.latitude);
  const [longitude, setLongitude] = useState(shopSettings.longitude);
  const [radiusMeters, setRadiusMeters] = useState(shopSettings.radiusMeters);
  const [strictLoginGeofence, setStrictLoginGeofence] = useState(shopSettings.strictLoginGeofence);
  const [dailyOvertimeThresholdHours, setDailyOvertimeThresholdHours] = useState(
    shopSettings.dailyOvertimeThresholdHours
  );
  const [overtimeMultiplier, setOvertimeMultiplier] = useState(shopSettings.overtimeMultiplier);
  const [requireBiometricSelfie, setRequireBiometricSelfie] = useState(shopSettings.requireBiometricSelfie);
  const [settingsSavedMsg, setSettingsSavedMsg] = useState<string | null>(null);

  // Add Employee form state
  const [newEmpName, setNewEmpName] = useState('');
  const [newEmpEmail, setNewEmpEmail] = useState('');
  const [newEmpTitle, setNewEmpTitle] = useState('');
  const [newEmpRate, setNewEmpRate] = useState('20');
  const [empFormError, setEmpFormError] = useState<string | null>(null);
  const [empFormSuccess, setEmpFormSuccess] = useState<string | null>(null);

  const employeesById = useMemo(() => {
    const record: Record<string, EmployeeProfile> = {};
    for (const emp of employees) {
      record[emp.uid] = emp;
    }
    return record;
  }, [employees]);

  const unreadCount = useMemo(() => notifications.filter((n) => !n.read).length, [notifications]);
  const onDutyShifts = useMemo(() => shifts.filter((s) => s.status === 'active'), [shifts]);
  const onBreakShifts = useMemo(() => shifts.filter((s) => s.status === 'on_break'), [shifts]);

  const totalOvertimeMinutes = useMemo(
    () => shifts.reduce((acc, s) => acc + (s.overtimeMinutes || 0), 0),
    [shifts]
  );

  const filteredNotifications = useMemo(() => {
    return notifications.filter((n) => {
      if (notifFilter === 'clock_in') return n.type === 'clock_in';
      if (notifFilter === 'clock_out') return n.type === 'clock_out';
      if (notifFilter === 'alerts') return n.type === 'geofence_blocked' || n.type === 'overtime_alert';
      return true;
    });
  }, [notifications, notifFilter]);

  const recentMapPins: MapEventPin[] = useMemo(() => {
    const seenKeys = new Set<string>();
    const pins: MapEventPin[] = [];
    for (const n of notifications) {
      const bucket = n.withinGeofence ? `in:${n.employeeId}` : `out:${n.employeeId}`;
      if (seenKeys.has(bucket)) continue;
      seenKeys.add(bucket);
      pins.push({
        id: n.id,
        label: `${n.employeeName.split(' ')[0]} · ${
          n.type === 'clock_in'
            ? 'In'
            : n.type === 'clock_out'
              ? 'Out'
              : n.type === 'geofence_blocked'
                ? 'Blocked'
                : 'Break'
        }`,
        lat: n.latitude,
        lng: n.longitude,
        inside: n.withinGeofence,
      });
      if (pins.length >= 6) break;
    }
    return pins;
  }, [notifications]);

  const filteredShifts = useMemo(() => {
    const q = reportSearch.trim().toLowerCase();
    return shifts.filter((shift) => {
      if (q && !shift.employeeName.toLowerCase().includes(q) && !shift.notes.toLowerCase().includes(q)) {
        return false;
      }
      if (reportStatus === 'overtime') return shift.overtimeMinutes > 0;
      if (reportStatus !== 'all') return shift.status === reportStatus;
      return true;
    });
  }, [shifts, reportSearch, reportStatus]);

  const reportTotals = useMemo(() => {
    let regularMins = 0;
    let overtimeMins = 0;
    let totalPay = 0;
    const now = Date.now();
    for (const s of filteredShifts) {
      const b =
        s.status === 'completed'
          ? calculateShiftBreakdown({
              clockInMs: s.clockInAt,
              clockOutMs: s.clockOutAt ?? now,
              totalBreakSeconds: s.totalBreakSeconds,
              dailyOvertimeThresholdHours: shopSettings.dailyOvertimeThresholdHours,
              hourlyRate: s.hourlyRateSnapshot,
              overtimeMultiplier: shopSettings.overtimeMultiplier,
            })
          : calculateShiftBreakdown({
              clockInMs: s.clockInAt,
              clockOutMs: now,
              totalBreakSeconds: s.totalBreakSeconds,
              dailyOvertimeThresholdHours: shopSettings.dailyOvertimeThresholdHours,
              hourlyRate: s.hourlyRateSnapshot,
              overtimeMultiplier: shopSettings.overtimeMultiplier,
            });
      regularMins += s.status === 'completed' ? s.regularMinutes : b.regularMinutes;
      overtimeMins += s.status === 'completed' ? s.overtimeMinutes : b.overtimeMinutes;
      totalPay += b.totalPay;
    }
    return { regularMins, overtimeMins, totalPay };
  }, [filteredShifts, shopSettings.dailyOvertimeThresholdHours, shopSettings.overtimeMultiplier]);

  const handleExportCsv = () => {
    const csv = buildPayrollCsv(filteredShifts, employeesById, shopSettings);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const dateStamp = new Date().toISOString().slice(0, 10);
    link.href = url;
    link.setAttribute('download', `shiftgate-payroll-${dateStamp}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    setCsvExportMessage(
      `Exported ${filteredShifts.length} shift ${filteredShifts.length === 1 ? 'entry' : 'entries'} to shiftgate-payroll-${dateStamp}.csv`
    );
  };

  const handleSaveSettingsSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSettingsSavedMsg(null);
    await onSaveShopSettings({
      shopName,
      address,
      latitude,
      longitude,
      radiusMeters,
      strictLoginGeofence,
      dailyOvertimeThresholdHours,
      overtimeMultiplier,
      requireBiometricSelfie,
    });
    setSettingsSavedMsg(
      `Saved geofence (${formatDistance(radiusMeters)} radius) and overtime policy (${dailyOvertimeThresholdHours}h @ ${overtimeMultiplier}x).`
    );
  };

  const handleUseCurrentGpsForShop = () => {
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLatitude(Math.round(pos.coords.latitude * 1_000_000) / 1_000_000);
        setLongitude(Math.round(pos.coords.longitude * 1_000_000) / 1_000_000);
        setSettingsSavedMsg('Centered shop pin on your current GPS coordinates. Click Save to apply.');
      },
      () => {
        setSettingsSavedMsg('Could not read device GPS. Click directly on the map or search an address.');
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const handleAddEmployeeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setEmpFormError(null);
    setEmpFormSuccess(null);

    if (newEmpName.trim().length < 2) {
      setEmpFormError('Enter the employee’s full name.');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newEmpEmail.trim())) {
      setEmpFormError('Enter a valid employee email address.');
      return;
    }
    const rateNum = Number(newEmpRate);
    if (!Number.isFinite(rateNum) || rateNum < 0 || rateNum > 500) {
      setEmpFormError('Hourly rate must be between $0 and $500.');
      return;
    }

    await onAddEmployee({
      displayName: newEmpName,
      email: newEmpEmail,
      jobTitle: newEmpTitle || 'Shop Associate',
      hourlyRate: rateNum,
    });
    setNewEmpName('');
    setNewEmpEmail('');
    setNewEmpTitle('');
    setNewEmpRate('20');
    setEmpFormSuccess('Employee added to shop roster.');
  };

  const navItems: Array<{ id: AdminSection; label: string; icon: React.ReactNode; count?: number }> = [
    { id: 'live', label: 'Live & Alerts', icon: <Bell className="w-4 h-4" />, count: unreadCount },
    { id: 'reports', label: 'Shift Reports', icon: <FileSpreadsheet className="w-4 h-4" /> },
    { id: 'geofence', label: 'Geofence Setup', icon: <MapPin className="w-4 h-4" /> },
    { id: 'staff', label: 'Employees', icon: <Users className="w-4 h-4" /> },
  ];

  return (
    <div className="w-full max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8 pt-5 pb-24 lg:pb-10">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Desktop Left Sidebar */}
        <aside className="hidden lg:block lg:col-span-3 xl:col-span-2 sticky top-20">
          <nav aria-label="Admin sections" className="space-y-1">
            {navItems.map((item) => {
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSection(item.id)}
                  className={`w-full min-h-[44px] px-3.5 py-2.5 rounded-xl text-sm font-semibold flex items-center justify-between gap-2 transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    {item.icon}
                    {item.label}
                  </span>
                  {typeof item.count === 'number' && item.count > 0 && (
                    <span
                      className={`font-mono-tabular text-xs font-bold ${
                        active ? 'text-emerald-300' : 'text-red-600'
                      }`}
                    >
                      {item.count}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          <div className="mt-6 pt-5 border-t border-slate-200 text-xs text-slate-500 space-y-1">
            <p className="font-semibold text-slate-800">{shopSettings.shopName}</p>
            <p className="font-mono-tabular">Geofence: {formatDistance(shopSettings.radiusMeters)}</p>
            <p className="font-mono-tabular">
              OT Rule: &gt;{shopSettings.dailyOvertimeThresholdHours}h ({shopSettings.overtimeMultiplier}x)
            </p>
          </div>
        </aside>

        {/* Main Admin Content Viewport */}
        <div className="lg:col-span-9 xl:col-span-10 space-y-6">
          {/* Top 4-Column KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div className="bg-white border border-slate-200 rounded-2xl p-4">
              <p className="text-xs text-slate-500">Checked In Now</p>
              <p className="mt-1.5 font-mono-tabular text-2xl font-bold text-emerald-700">
                {onDutyShifts.length}
              </p>
              <p className="mt-1 text-[11px] text-slate-500">Inside shop geofence</p>
            </div>
            <div className="bg-white border border-slate-200 rounded-2xl p-4">
              <p className="text-xs text-slate-500">On Break</p>
              <p className="mt-1.5 font-mono-tabular text-2xl font-bold text-amber-700">
                {onBreakShifts.length}
              </p>
              <p className="mt-1 text-[11px] text-slate-500">Break timer active</p>
            </div>
            <div className="bg-white border border-slate-200 rounded-2xl p-4">
              <p className="text-xs text-slate-500">Unread Alerts</p>
              <p className="mt-1.5 font-mono-tabular text-2xl font-bold text-slate-900">
                {unreadCount}
              </p>
              <p className="mt-1 text-[11px] text-slate-500">Check-ins, outs & blocks</p>
            </div>
            <div className="bg-white border border-slate-200 rounded-2xl p-4">
              <p className="text-xs text-slate-500">Total Overtime</p>
              <p className="mt-1.5 font-mono-tabular text-2xl font-bold text-slate-900">
                {formatHoursMinutes(totalOvertimeMinutes)}
              </p>
              <p className="mt-1 text-[11px] text-slate-500">
                Above {shopSettings.dailyOvertimeThresholdHours}h/day
              </p>
            </div>
          </div>

          {/* SECTION 1: LIVE FLOOR & REAL-TIME ADMIN NOTIFICATIONS */}
          {section === 'live' && (
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
              {/* Notification Stream */}
              <section className="xl:col-span-7 bg-white border border-slate-200 rounded-2xl overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-bold text-slate-900">
                      Real-Time Check-In & Check-Out Notifications
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Every employee entry, exit, break, and blocked GPS attempt with coordinates
                    </p>
                  </div>
                  {unreadCount > 0 && (
                    <button
                      type="button"
                      onClick={() => void onMarkAllNotificationsRead()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap"
                    >
                      <CheckCheck className="w-3.5 h-3.5" />
                      Mark all read
                    </button>
                  )}
                </div>

                {/* Filter Segmented Control */}
                <div className="px-5 py-3 border-b border-slate-100 flex items-center gap-1.5 overflow-x-auto">
                  {(
                    [
                      ['all', 'All Events'],
                      ['clock_in', 'Check-Ins'],
                      ['clock_out', 'Check-Outs'],
                      ['alerts', 'Blocked / OT'],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setNotifFilter(key)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                        notifFilter === key
                          ? 'bg-slate-900 text-white'
                          : 'bg-slate-100 text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="divide-y divide-slate-100 max-h-[540px] overflow-y-auto">
                  {filteredNotifications.length === 0 ? (
                    <div className="p-8 text-center text-xs text-slate-500">
                      No notifications matching this filter yet.
                    </div>
                  ) : (
                    filteredNotifications.map((notif) => {
                      const isBlocked = notif.type === 'geofence_blocked';
                      const isClockIn = notif.type === 'clock_in';
                      const isClockOut = notif.type === 'clock_out';
                      const label = isClockIn
                        ? 'Checked In'
                        : isClockOut
                          ? 'Checked Out'
                          : isBlocked
                            ? 'Geofence Blocked'
                            : notif.type === 'break_start'
                              ? 'Break Started'
                              : notif.type === 'break_end'
                                ? 'Break Ended'
                                : 'Overtime Alert';

                      return (
                        <div
                          key={notif.id}
                          className={`px-5 py-4 flex items-start justify-between gap-4 transition-colors ${
                            notif.read ? 'bg-white' : 'bg-slate-50/80'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              <span className="font-bold text-slate-900 text-sm">{notif.employeeName}</span>
                              <span className="text-slate-300">·</span>
                              <span
                                className={`font-semibold ${
                                  isBlocked
                                    ? 'text-red-700'
                                    : isClockIn
                                      ? 'text-emerald-700'
                                      : isClockOut
                                        ? 'text-slate-700'
                                        : 'text-amber-700'
                                }`}
                              >
                                {label}
                              </span>
                              <span className="text-slate-300">·</span>
                              <span className="font-mono-tabular text-slate-500">
                                {new Date(notif.createdAt).toLocaleTimeString([], {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}
                              </span>
                            </div>

                            <p className="mt-1 text-xs text-slate-700 leading-relaxed">{notif.message}</p>

                            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono-tabular text-slate-500">
                              <span>GPS {formatCoordinates(notif.latitude, notif.longitude)}</span>
                              <span>·</span>
                              <span>{formatDistance(notif.distanceMeters)} from shop</span>
                              {notif.biometricVerified && (
                                <>
                                  <span>·</span>
                                  <span className="text-emerald-700 font-semibold">
                                    Face {notif.biometricConfidence}%
                                  </span>
                                </>
                              )}
                            </div>
                          </div>

                          {!notif.read && (
                            <button
                              type="button"
                              aria-label={`Mark ${notif.employeeName} notification read`}
                              onClick={() => void onMarkNotificationRead(notif.id)}
                              className="min-h-[36px] min-w-[36px] rounded-lg border border-slate-200 bg-white text-slate-500 hover:text-emerald-700 hover:border-emerald-200 flex items-center justify-center shrink-0"
                            >
                              <Check className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </section>

              {/* Right Column: Live Map + Active Roster */}
              <div className="xl:col-span-5 space-y-5">
                <section className="bg-white border border-slate-200 rounded-2xl p-5">
                  <h3 className="text-sm font-bold text-slate-900">Live Shop GPS Activity</h3>
                  <p className="text-xs text-slate-500 mt-0.5 mb-3">
                    Recent clock-in, clock-out, and blocked coordinates plotted against the shop perimeter
                  </p>
                  <GeofenceMap
                    shopCoords={{ lat: shopSettings.latitude, lng: shopSettings.longitude }}
                    shopName={shopSettings.shopName}
                    radiusMeters={shopSettings.radiusMeters}
                    eventPins={recentMapPins}
                    heightClass="h-64"
                  />
                </section>

                <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-slate-200">
                    <h3 className="text-sm font-bold text-slate-900">Currently On Floor</h3>
                  </div>
                  <div className="divide-y divide-slate-100">
                    {[...onDutyShifts, ...onBreakShifts].length === 0 ? (
                      <p className="p-5 text-xs text-slate-500">No employees currently clocked in.</p>
                    ) : (
                      [...onDutyShifts, ...onBreakShifts].map((s) => (
                        <div key={s.id} className="px-5 py-3 flex items-center justify-between gap-3">
                          <div>
                            <p className="text-sm font-semibold text-slate-900">{s.employeeName}</p>
                            <p className="text-xs text-slate-500 font-mono-tabular">
                              In {new Date(s.clockInAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} ·{' '}
                              {Math.round(s.clockInDistanceMeters)}m · Face {s.clockInBiometricConfidence}%
                            </p>
                          </div>
                          <span
                            className={`text-xs font-semibold flex items-center gap-1 ${
                              s.status === 'on_break' ? 'text-amber-700' : 'text-emerald-700'
                            }`}
                          >
                            {s.status === 'on_break' ? (
                              <>
                                <Coffee className="w-3.5 h-3.5" /> On Break
                              </>
                            ) : (
                              <>
                                <Clock className="w-3.5 h-3.5" /> Active
                              </>
                            )}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </section>
              </div>
            </div>
          )}

          {/* SECTION 2: SHIFT REPORTS & PAYROLL CSV EXPORT */}
          {section === 'reports' && (
            <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="text-base font-bold text-slate-900">Shift Reports & Payroll Management</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Regular hours, break deductions, overtime ({shopSettings.overtimeMultiplier}x), GPS logs, and CSV export
                  </p>
                </div>

                <button
                  type="button"
                  onClick={handleExportCsv}
                  className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-xl bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 transition-colors whitespace-nowrap shrink-0"
                >
                  <Download className="w-4 h-4" />
                  Export Payroll CSV
                </button>
              </div>

              {csvExportMessage && (
                <div
                  role="status"
                  className="mx-5 mt-4 rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-2.5 text-xs font-medium text-emerald-900 flex items-center gap-2"
                >
                  <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
                  {csvExportMessage}
                </div>
              )}

              {/* Search & Status Filters */}
              <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
                <div className="relative w-full sm:w-64">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    aria-label="Filter shifts by employee or note"
                    value={reportSearch}
                    onChange={(e) => setReportSearch(e.target.value)}
                    placeholder="Search employee or note..."
                    className="w-full min-h-[40px] pl-9 pr-3 py-1.5 rounded-xl border border-slate-200 text-xs text-slate-900 focus:outline-none focus:border-slate-400"
                  />
                </div>

                <div className="flex items-center gap-1.5 overflow-x-auto">
                  {(
                    [
                      ['all', 'All'],
                      ['active', 'Active'],
                      ['on_break', 'On Break'],
                      ['completed', 'Completed'],
                      ['overtime', 'Overtime'],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setReportStatus(val)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                        reportStatus === val
                          ? 'bg-slate-900 text-white'
                          : 'bg-slate-100 text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Totals Summary Strip */}
              <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4 text-xs">
                <span className="text-slate-600">
                  Showing <strong className="text-slate-900">{filteredShifts.length}</strong> shift records
                </span>
                <div className="flex flex-wrap items-center gap-5 font-mono-tabular">
                  <span>
                    Regular: <strong className="text-slate-900">{formatHoursMinutes(reportTotals.regularMins)}</strong>
                  </span>
                  <span>
                    Overtime: <strong className="text-amber-700">{formatHoursMinutes(reportTotals.overtimeMins)}</strong>
                  </span>
                  <span>
                    Est. Gross Payroll: <strong className="text-emerald-700">{formatCurrency(reportTotals.totalPay)}</strong>
                  </span>
                </div>
              </div>

              {/* Tabular Shift Table */}
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-[11px] font-semibold text-slate-500 bg-white">
                      <th className="py-3 px-4">Employee</th>
                      <th className="py-3 px-4">Date & Time</th>
                      <th className="py-3 px-4">GPS Verification</th>
                      <th className="py-3 px-4">Biometric</th>
                      <th className="py-3 px-4 text-right">Break</th>
                      <th className="py-3 px-4 text-right">Regular</th>
                      <th className="py-3 px-4 text-right">Overtime</th>
                      <th className="py-3 px-4 text-right">Gross Pay</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {filteredShifts.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="py-10 text-center text-slate-500">
                          No shift records match the selected filter.
                        </td>
                      </tr>
                    ) : (
                      filteredShifts.map((shift) => {
                        const now = Date.now();
                        const b = calculateShiftBreakdown({
                          clockInMs: shift.clockInAt,
                          clockOutMs: shift.clockOutAt ?? now,
                          totalBreakSeconds: shift.totalBreakSeconds,
                          dailyOvertimeThresholdHours: shopSettings.dailyOvertimeThresholdHours,
                          hourlyRate: shift.hourlyRateSnapshot,
                          overtimeMultiplier: shopSettings.overtimeMultiplier,
                        });
                        const regM = shift.status === 'completed' ? shift.regularMinutes : b.regularMinutes;
                        const otM = shift.status === 'completed' ? shift.overtimeMinutes : b.overtimeMinutes;
                        return (
                          <tr key={shift.id} className="hover:bg-slate-50/70 transition-colors">
                            <td className="py-3.5 px-4">
                              <p className="font-semibold text-slate-900">{shift.employeeName}</p>
                              <p className="text-[11px] text-slate-500 capitalize">
                                {shift.status.replace('_', ' ')} · ${shift.hourlyRateSnapshot.toFixed(2)}/hr
                              </p>
                            </td>
                            <td className="py-3.5 px-4 font-mono-tabular">
                              <p className="text-slate-900">
                                {new Date(shift.clockInAt).toLocaleDateString(undefined, {
                                  month: 'short',
                                  day: 'numeric',
                                })}
                              </p>
                              <p className="text-[11px] text-slate-500">
                                {new Date(shift.clockInAt).toLocaleTimeString([], {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}
                                {' → '}
                                {shift.clockOutAt
                                  ? new Date(shift.clockOutAt).toLocaleTimeString([], {
                                      hour: '2-digit',
                                      minute: '2-digit',
                                    })
                                  : 'Live'}
                              </p>
                            </td>
                            <td className="py-3.5 px-4 font-mono-tabular text-[11px] text-slate-600">
                              <p>
                                In: {formatCoordinates(shift.clockInLat, shift.clockInLng)} (
                                {Math.round(shift.clockInDistanceMeters)}m)
                              </p>
                              {shift.clockOutLat !== null && shift.clockOutLng !== null && (
                                <p className="text-slate-400">
                                  Out: {formatCoordinates(shift.clockOutLat, shift.clockOutLng)} (
                                  {Math.round(shift.clockOutDistanceMeters ?? 0)}m)
                                </p>
                              )}
                            </td>
                            <td className="py-3.5 px-4 font-mono-tabular text-[11px]">
                              <span
                                className={
                                  shift.clockInBiometricVerified
                                    ? 'text-emerald-700 font-semibold'
                                    : 'text-red-600 font-semibold'
                                }
                              >
                                In {shift.clockInBiometricConfidence}%
                              </span>
                              {shift.clockOutAt && (
                                <span className="text-slate-500">
                                  {' · '}Out {shift.clockOutBiometricConfidence}%
                                </span>
                              )}
                            </td>
                            <td className="py-3.5 px-4 text-right font-mono-tabular text-slate-700">
                              {Math.round(shift.totalBreakSeconds / 60)}m
                            </td>
                            <td className="py-3.5 px-4 text-right font-mono-tabular font-semibold text-slate-900">
                              {formatHoursMinutes(regM)}
                            </td>
                            <td
                              className={`py-3.5 px-4 text-right font-mono-tabular font-semibold ${
                                otM > 0 ? 'text-amber-700' : 'text-slate-400'
                              }`}
                            >
                              {formatHoursMinutes(otM)}
                            </td>
                            <td className="py-3.5 px-4 text-right font-mono-tabular font-bold text-slate-900">
                              {formatCurrency(b.totalPay)}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* SECTION 3: GEOFENCE & SHOP POLICY SETTINGS */}
          {section === 'geofence' && (
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
              <form
                onSubmit={(e) => void handleSaveSettingsSubmit(e)}
                className="xl:col-span-6 bg-white border border-slate-200 rounded-2xl p-6 space-y-5"
              >
                <div>
                  <h2 className="text-base font-bold text-slate-900">Shop Geofence & Overtime Rules</h2>
                  <p className="text-xs text-slate-500 mt-1">
                    Employees outside this radius cannot log in or clock in from their phones.
                  </p>
                </div>

                {settingsSavedMsg && (
                  <div
                    role="status"
                    className="rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-xs font-medium text-emerald-900"
                  >
                    {settingsSavedMsg}
                  </div>
                )}

                <PlaceAddressSearch
                  onSelectPlace={(addr, lat, lng) => {
                    setAddress(addr);
                    setLatitude(lat);
                    setLongitude(lng);
                  }}
                />

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="shop-name" className="block text-xs font-medium text-slate-600 mb-1.5">
                      Shop Name
                    </label>
                    <input
                      id="shop-name"
                      type="text"
                      required
                      maxLength={100}
                      value={shopName}
                      onChange={(e) => setShopName(e.target.value)}
                      className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm text-slate-900"
                    />
                  </div>
                  <div>
                    <label htmlFor="shop-address" className="block text-xs font-medium text-slate-600 mb-1.5">
                      Display Address
                    </label>
                    <input
                      id="shop-address"
                      type="text"
                      maxLength={250}
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm text-slate-900"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="shop-lat" className="block text-xs font-medium text-slate-600 mb-1.5">
                      Latitude
                    </label>
                    <input
                      id="shop-lat"
                      type="number"
                      step="0.000001"
                      value={latitude}
                      onChange={(e) => setLatitude(Number(e.target.value))}
                      className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 font-mono-tabular text-sm text-slate-900"
                    />
                  </div>
                  <div>
                    <label htmlFor="shop-lng" className="block text-xs font-medium text-slate-600 mb-1.5">
                      Longitude
                    </label>
                    <input
                      id="shop-lng"
                      type="number"
                      step="0.000001"
                      value={longitude}
                      onChange={(e) => setLongitude(Number(e.target.value))}
                      className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 font-mono-tabular text-sm text-slate-900"
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between text-xs mb-1.5">
                    <label htmlFor="geofence-radius" className="font-medium text-slate-600">
                      Allowed Geofence Radius
                    </label>
                    <span className="font-mono-tabular font-bold text-emerald-700">
                      {formatDistance(radiusMeters)}
                    </span>
                  </div>
                  <input
                    id="geofence-radius"
                    type="range"
                    min={25}
                    max={1000}
                    step={25}
                    value={radiusMeters}
                    onChange={(e) => setRadiusMeters(Number(e.target.value))}
                    className="w-full accent-emerald-600"
                  />
                  <div className="flex justify-between text-[11px] font-mono-tabular text-slate-400">
                    <span>25 m (Tight shop)</span>
                    <span>250 m</span>
                    <span>1 km</span>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="ot-threshold" className="block text-xs font-medium text-slate-600 mb-1.5">
                      Daily Overtime Threshold (hrs)
                    </label>
                    <input
                      id="ot-threshold"
                      type="number"
                      min={1}
                      max={24}
                      step={0.5}
                      value={dailyOvertimeThresholdHours}
                      onChange={(e) => setDailyOvertimeThresholdHours(Number(e.target.value))}
                      className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 font-mono-tabular text-sm text-slate-900"
                    />
                  </div>
                  <div>
                    <label htmlFor="ot-multiplier" className="block text-xs font-medium text-slate-600 mb-1.5">
                      Overtime Pay Multiplier
                    </label>
                    <input
                      id="ot-multiplier"
                      type="number"
                      min={1}
                      max={3}
                      step={0.25}
                      value={overtimeMultiplier}
                      onChange={(e) => setOvertimeMultiplier(Number(e.target.value))}
                      className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 font-mono-tabular text-sm text-slate-900"
                    />
                  </div>
                </div>

                <div className="space-y-3 pt-2 border-t border-slate-100">
                  <label className="flex items-start gap-3 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={strictLoginGeofence}
                      onChange={(e) => setStrictLoginGeofence(e.target.checked)}
                      className="mt-1 h-4 w-4 rounded accent-emerald-600"
                    />
                    <span className="text-xs text-slate-700 leading-relaxed">
                      <strong className="text-slate-900 block">Enforce Shop-Only Login & Check-In</strong>
                      Prevent employees from clocking in when GPS falls outside the geofence radius.
                    </span>
                  </label>

                  <label className="flex items-start gap-3 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={requireBiometricSelfie}
                      onChange={(e) => setRequireBiometricSelfie(e.target.checked)}
                      className="mt-1 h-4 w-4 rounded accent-emerald-600"
                    />
                    <span className="text-xs text-slate-700 leading-relaxed">
                      <strong className="text-slate-900 block">Require Facial Biometric Selfie</strong>
                      Mandate live selfie comparison against enrolled photo on both clock-in and clock-out.
                    </span>
                  </label>
                </div>

                <div className="flex flex-wrap items-center gap-3 pt-2">
                  <button
                    type="button"
                    onClick={handleUseCurrentGpsForShop}
                    className="min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 flex items-center gap-1.5"
                  >
                    <LocateFixed className="w-4 h-4" />
                    Use My GPS
                  </button>
                  <button
                    type="submit"
                    className="flex-1 min-h-[44px] px-5 py-2.5 rounded-xl bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 transition-colors"
                  >
                    Save Geofence & Policy
                  </button>
                </div>
              </form>

              <div className="xl:col-span-6 bg-white border border-slate-200 rounded-2xl p-5">
                <div className="flex items-center justify-between gap-2 mb-3">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">Interactive Geofence Map</h3>
                    <p className="text-xs text-slate-500">
                      Click anywhere on the map to reposition your shop center pin
                    </p>
                  </div>
                  <Settings className="w-4 h-4 text-slate-400" />
                </div>

                <GeofenceMap
                  shopCoords={{ lat: latitude, lng: longitude }}
                  shopName={shopName || 'Shop'}
                  radiusMeters={radiusMeters}
                  editableShopCenter
                  onSelectShopCenter={(coords) => {
                    setLatitude(coords.lat);
                    setLongitude(coords.lng);
                    setSettingsSavedMsg('Pin moved on map. Click "Save Geofence & Policy" to publish.');
                  }}
                  heightClass="h-[420px]"
                />
              </div>
            </div>
          )}

          {/* SECTION 4: STAFF ROSTER & PAYROLL RATES */}
          {section === 'staff' && (
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
              <section className="xl:col-span-8 bg-white border border-slate-200 rounded-2xl overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200">
                  <h2 className="text-base font-bold text-slate-900">Shop Staff & Biometric Enrollment</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Manage hourly pay rates and verify biometric reference photo readiness
                  </p>
                </div>

                <div className="divide-y divide-slate-100">
                  {employees.map((emp) => (
                    <div
                      key={emp.uid}
                      className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                    >
                      <div className="flex items-center gap-3.5 min-w-0">
                        {emp.enrolledPhotoUrl ? (
                          <img
                            src={emp.enrolledPhotoUrl}
                            alt={emp.displayName}
                            referrerPolicy="no-referrer"
                            className="w-11 h-11 rounded-full object-cover border border-slate-200 shrink-0"
                          />
                        ) : (
                          <div className="w-11 h-11 rounded-full bg-slate-100 text-slate-600 font-bold text-xs flex items-center justify-center shrink-0">
                            {emp.displayName.slice(0, 2).toUpperCase()}
                          </div>
                        )}
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-slate-900 truncate">
                            {emp.displayName}
                            <span className="ml-2 text-xs font-medium text-slate-500 capitalize">
                              · {emp.role}
                            </span>
                          </p>
                          <p className="text-xs text-slate-500 truncate">
                            {emp.jobTitle} · {emp.email}
                          </p>
                          <p
                            className={`mt-0.5 text-[11px] font-semibold flex items-center gap-1 ${
                              emp.biometricEnrolled ? 'text-emerald-700' : 'text-amber-700'
                            }`}
                          >
                            {emp.biometricEnrolled ? (
                              <>
                                <ShieldCheck className="w-3.5 h-3.5" /> Face ID Enrolled
                              </>
                            ) : (
                              <>
                                <ShieldAlert className="w-3.5 h-3.5" /> Awaiting Selfie Enrollment
                              </>
                            )}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-3 shrink-0">
                        <label className="flex items-center gap-1.5 text-xs text-slate-600">
                          <span>$/hr</span>
                          <input
                            type="number"
                            aria-label={`Hourly rate for ${emp.displayName}`}
                            min={0}
                            max={500}
                            step={0.5}
                            defaultValue={emp.hourlyRate}
                            onBlur={(e) => void onUpdateEmployeeRate(emp.uid, Number(e.target.value), emp.active)}
                            className="w-20 min-h-[38px] px-2.5 py-1 rounded-lg border border-slate-200 font-mono-tabular text-xs font-semibold text-slate-900 text-right"
                          />
                        </label>
                      </div>
                    </div>
                  ))}
                </div>
              </section>

              <form
                onSubmit={(e) => void handleAddEmployeeSubmit(e)}
                className="xl:col-span-4 bg-white border border-slate-200 rounded-2xl p-5 space-y-4"
              >
                <div className="flex items-center gap-2">
                  <UserPlus className="w-4 h-4 text-slate-700" />
                  <h3 className="text-sm font-bold text-slate-900">Add Shop Employee</h3>
                </div>

                {empFormError && (
                  <div role="alert" className="rounded-xl bg-red-50 border border-red-200 p-3 text-xs text-red-700 flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    {empFormError}
                  </div>
                )}

                {empFormSuccess && (
                  <div role="status" className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-xs text-emerald-800">
                    {empFormSuccess}
                  </div>
                )}

                <div>
                  <label htmlFor="new-emp-name" className="block text-xs font-medium text-slate-600 mb-1">
                    Full Name
                  </label>
                  <input
                    id="new-emp-name"
                    type="text"
                    required
                    value={newEmpName}
                    onChange={(e) => setNewEmpName(e.target.value)}
                    placeholder="e.g., Devon Brooks"
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm"
                  />
                </div>

                <div>
                  <label htmlFor="new-emp-email" className="block text-xs font-medium text-slate-600 mb-1">
                    Google Email
                  </label>
                  <input
                    id="new-emp-email"
                    type="email"
                    required
                    value={newEmpEmail}
                    onChange={(e) => setNewEmpEmail(e.target.value)}
                    placeholder="devon@harborprovisions.shop"
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="new-emp-title" className="block text-xs font-medium text-slate-600 mb-1">
                      Job Title
                    </label>
                    <input
                      id="new-emp-title"
                      type="text"
                      value={newEmpTitle}
                      onChange={(e) => setNewEmpTitle(e.target.value)}
                      placeholder="Cashier"
                      className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="new-emp-rate" className="block text-xs font-medium text-slate-600 mb-1">
                      Hourly Rate ($)
                    </label>
                    <input
                      id="new-emp-rate"
                      type="number"
                      min={0}
                      max={500}
                      step={0.5}
                      value={newEmpRate}
                      onChange={(e) => setNewEmpRate(e.target.value)}
                      className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 font-mono-tabular text-sm"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  className="w-full min-h-[44px] rounded-xl bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 transition-colors"
                >
                  Add Employee
                </button>
              </form>
            </div>
          )}
        </div>
      </div>

      {/* Mobile Bottom Nav for Admin */}
      <nav
        aria-label="Admin mobile navigation"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 pb-safe"
      >
        <div className="grid grid-cols-4 h-15">
          {navItems.map((item) => {
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-semibold relative ${
                  active ? 'text-slate-900' : 'text-slate-500'
                }`}
              >
                {item.icon}
                <span>{item.label.split(' ')[0]}</span>
                {typeof item.count === 'number' && item.count > 0 && (
                  <span className="absolute top-1.5 right-4 font-mono-tabular text-[10px] font-bold text-red-600">
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
};
