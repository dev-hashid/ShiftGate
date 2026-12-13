import { useEffect, useState } from 'react';
import { LogOut, RotateCcw, ShieldCheck, Smartphone } from 'lucide-react';
import { AdminDashboard } from './components/AdminDashboard';
import { AuthLanding } from './components/AuthLanding';
import { EmployeeWorkspace } from './components/EmployeeWorkspace';
import { GeofenceMapProvider } from './components/GeofenceMap';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallButton';
import { useShopStore } from './hooks/useShopStore';

export default function App() {
  const store = useShopStore();
  const [mapsQuotaExceeded, setMapsQuotaExceeded] = useState(false);

  // Google Maps Platform Client-Side Quota Defense listener (Case A)
  useEffect(() => {
    const handleQuota = () => setMapsQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', handleQuota);
    return () => window.removeEventListener('gmp-quota-exceeded', handleQuota);
  }, []);

  const unreadAlerts = store.notifications.filter((n) => !n.read).length;

  return (
    <GeofenceMapProvider>
      <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
        {mapsQuotaExceeded && (
          <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
            <span>
              Google Maps Platform quota reached. If you are the app owner, visit{' '}
              <a
                href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
                target="_blank"
                rel="noopener noreferrer"
                className="underline font-semibold text-amber-950 hover:text-amber-800"
              >
                maps developer site
              </a>{' '}
              for instructions to update your account.
            </span>
          </div>
        )}

        {store.sessionMode === 'unauthenticated' ? (
          <AuthLanding
            shopSettings={store.shopSettings}
            authError={store.authError}
            onGoogleLogin={() => void store.loginWithGoogle()}
            onEnterDemo={store.enterDemoMode}
          />
        ) : (
          <>
            {/* Compact Sticky App Header (<= 56px on mobile) */}
            <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200 h-14 px-3 sm:px-6 lg:px-8 flex items-center justify-between gap-2 sm:gap-4">
              <div className="flex items-center gap-2 min-w-0 shrink-0">
                <img
                  src="/src/assets/images/shop_app_icon_1797153418582.jpg"
                  alt="ShiftGate"
                  referrerPolicy="no-referrer"
                  className="w-8 h-8 rounded-lg object-cover border border-slate-200 shrink-0"
                />
                <span className="hidden sm:inline font-display text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
                  ShiftGate
                </span>
                <span className="hidden md:inline text-slate-300">/</span>
                <span className="hidden md:inline text-xs font-medium text-slate-600 truncate max-w-[200px]">
                  {store.shopSettings.shopName}
                </span>
              </div>

              <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                {/* Role Switcher in Interactive Demo Mode */}
                {store.sessionMode === 'demo' && (
                  <div
                    className="flex items-center gap-0.5 p-0.5 bg-slate-100 rounded-xl border border-slate-200"
                    role="group"
                    aria-label="Workspace view switcher"
                  >
                    <button
                      type="button"
                      onClick={() => store.setDemoRole('employee')}
                      className={`px-2 sm:px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap flex items-center gap-1.5 ${
                        store.demoRole === 'employee'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <Smartphone className="w-3.5 h-3.5" />
                      Employee
                    </button>
                    <button
                      type="button"
                      onClick={() => store.setDemoRole('admin')}
                      className={`px-2 sm:px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap flex items-center gap-1.5 ${
                        store.demoRole === 'admin'
                          ? 'bg-slate-900 text-white shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      Admin
                      {unreadAlerts > 0 && (
                        <span className="font-mono-tabular text-[11px] font-bold text-emerald-400">
                          ({unreadAlerts})
                        </span>
                      )}
                    </button>
                  </div>
                )}

                <div className="hidden md:block">
                  <PWAInstallButton compact />
                </div>

                {store.sessionMode === 'demo' && (
                  <button
                    type="button"
                    aria-label="Reset demo data"
                    title="Reset demo data"
                    onClick={store.resetDemoData}
                    className="min-h-[36px] min-w-[36px] sm:min-h-[38px] sm:min-w-[38px] rounded-lg border border-slate-200 bg-white text-slate-500 hover:text-slate-900 hover:bg-slate-50 flex items-center justify-center"
                  >
                    <RotateCcw className="w-4 h-4" />
                  </button>
                )}

                <button
                  type="button"
                  aria-label="Sign out"
                  onClick={() => void store.logout()}
                  className="min-h-[36px] sm:min-h-[38px] px-2.5 sm:px-3 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 hover:text-slate-900 flex items-center gap-1.5 whitespace-nowrap"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Sign Out</span>
                </button>
              </div>
            </header>

            <main className="flex-1">
              {store.currentRole === 'admin' ? (
                <AdminDashboard
                  shopSettings={store.shopSettings}
                  employees={store.employees}
                  shifts={store.shifts}
                  notifications={store.notifications}
                  onSaveShopSettings={store.saveShopSettings}
                  onMarkNotificationRead={store.markNotificationRead}
                  onMarkAllNotificationsRead={store.markAllNotificationsRead}
                  onAddEmployee={store.addEmployee}
                  onUpdateEmployeeRate={store.updateEmployeeRate}
                />
              ) : store.currentEmployee ? (
                <EmployeeWorkspace
                  employee={store.currentEmployee}
                  allDemoEmployees={store.employees}
                  isDemoMode={store.sessionMode === 'demo'}
                  onSelectDemoEmployee={store.setDemoEmployeeId}
                  shopSettings={store.shopSettings}
                  shifts={store.shifts}
                  activeShift={store.activeShiftForCurrentUser}
                  gpsSource={store.gpsSource}
                  onChangeGpsSource={store.setGpsSource}
                  currentCoords={store.currentCoords}
                  gpsAccuracyMeters={store.gpsAccuracyMeters}
                  gpsError={store.gpsError}
                  geofenceEval={store.geofenceEval}
                  onClockIn={store.clockIn}
                  onStartBreak={store.startBreak}
                  onEndBreak={store.endBreak}
                  onClockOut={store.clockOut}
                  onRecordBlockedAttempt={store.recordBlockedGeofenceAttempt}
                  onUpdateBiometricPhoto={store.updateBiometricEnrollment}
                />
              ) : null}
            </main>
          </>
        )}

        <OfflineIndicator />
      </div>
    </GeofenceMapProvider>
  );
}
