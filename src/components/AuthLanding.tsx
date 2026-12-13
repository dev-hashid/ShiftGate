import React from 'react';
import {
  BellRing,
  Camera,
  Clock,
  FileSpreadsheet,
  LogIn,
  MapPin,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import { PWAInstallButton } from './PWAInstallButton';
import type { ShopSettings, UserRole } from '../types';
import { formatDistance } from '../utils/geofence';

interface AuthLandingProps {
  shopSettings: ShopSettings;
  authError: string | null;
  onGoogleLogin: () => void;
  onEnterDemo: (role: UserRole) => void;
}

export const AuthLanding: React.FC<AuthLandingProps> = ({
  shopSettings,
  authError,
  onGoogleLogin,
  onEnterDemo,
}) => {
  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {/* Top Bar Contract: 3 clean zones */}
      <header className="w-full bg-white border-b border-slate-200 px-5 sm:px-8 h-16 flex items-center justify-between gap-6">
        <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
          <img
            src="/src/assets/images/shop_app_icon_1797153418582.jpg"
            alt="ShiftGate logo"
            referrerPolicy="no-referrer"
            className="w-8 h-8 rounded-lg object-cover border border-slate-200"
          />
          <span className="font-display text-lg font-bold tracking-tight text-slate-900">
            ShiftGate
          </span>
        </div>

        <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600">
          <a href="#geofencing" className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">
            Geofence Lock
          </a>
          <a href="#biometrics" className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">
            Face Verification
          </a>
          <a href="#payroll" className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">
            Payroll CSV
          </a>
        </nav>

        <div className="flex items-center gap-2.5 shrink-0">
          <PWAInstallButton compact />
        </div>
      </header>

      <main className="flex-1 w-full max-w-6xl mx-auto px-5 sm:px-8 py-10 lg:py-16">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-stretch">
          {/* Left Column: Value + Sign-in Card */}
          <div className="lg:col-span-6 flex flex-col justify-center">
            <p className="text-xs font-semibold text-emerald-700 tracking-wide">
              Android-Ready Shop Attendance · {shopSettings.shopName}
            </p>
            <h1 className="mt-3 font-display text-3xl sm:text-4xl lg:text-[42px] font-extrabold tracking-tight text-slate-900 leading-[1.12]">
              Geofenced clock-in with facial verification for every shift.
            </h1>
            <p className="mt-4 text-base text-slate-600 leading-relaxed max-w-xl">
              Employees clock in and out from their phone only when physically inside your shop
              boundary, with biometric selfie matching, break mode, overtime rules, live GPS
              notifications, and one-click payroll CSV exports.
            </p>

            <div className="mt-8 bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
              <div>
                <h2 className="text-base font-bold text-slate-900">Sign in to your shop</h2>
                <p className="mt-1 text-xs text-slate-500">
                  Sync attendance, geofence rules, and live notifications across employee phones via
                  Firebase.
                </p>
              </div>

              {authError && (
                <div role="alert" className="rounded-xl bg-red-50 border border-red-200 p-3 text-xs text-red-700">
                  {authError}
                </div>
              )}

              <button
                type="button"
                onClick={onGoogleLogin}
                className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 transition-colors flex items-center justify-center gap-2.5"
              >
                <LogIn className="w-4 h-4" />
                Continue with Google Account
              </button>

              <div className="relative py-1 flex items-center">
                <div className="flex-grow border-t border-slate-200" />
                <span className="mx-3 text-xs text-slate-400 whitespace-nowrap">
                  or preview interactive shop workspace
                </span>
                <div className="flex-grow border-t border-slate-200" />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => onEnterDemo('employee')}
                  className="min-h-[46px] px-4 py-2.5 rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-900 text-sm font-semibold hover:bg-emerald-100 transition-colors flex items-center justify-center gap-2 whitespace-nowrap"
                >
                  <UserCheck className="w-4 h-4 text-emerald-700" />
                  Employee Phone View
                </button>
                <button
                  type="button"
                  onClick={() => onEnterDemo('admin')}
                  className="min-h-[46px] px-4 py-2.5 rounded-xl border border-slate-200 bg-white text-slate-800 text-sm font-semibold hover:bg-slate-50 transition-colors flex items-center justify-center gap-2 whitespace-nowrap"
                >
                  <ShieldCheck className="w-4 h-4 text-slate-600" />
                  Admin Console View
                </button>
              </div>
            </div>
          </div>

          {/* Right Column: Live Shop Specification Overview */}
          <div className="lg:col-span-6 flex flex-col">
            <div className="flex-1 bg-white border border-slate-200 rounded-2xl p-6 sm:p-7 flex flex-col justify-between gap-6">
              <div>
                <div className="flex items-center justify-between gap-4 pb-5 border-b border-slate-100">
                  <div>
                    <p className="text-xs text-slate-500">Active Shop Perimeter</p>
                    <p className="text-lg font-bold text-slate-900 mt-0.5">{shopSettings.shopName}</p>
                    <p className="text-xs text-slate-500 mt-0.5">{shopSettings.address}</p>
                  </div>
                  <div className="text-right font-mono-tabular">
                    <p className="text-xs text-slate-500">Radius</p>
                    <p className="text-lg font-bold text-emerald-700">
                      {formatDistance(shopSettings.radiusMeters)}
                    </p>
                  </div>
                </div>

                <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 gap-5">
                  <div id="geofencing" className="space-y-1.5">
                    <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                      <MapPin className="w-4 h-4 text-emerald-600 shrink-0" />
                      Strict Geofence Boundary
                    </div>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      Blocks clock-ins and logins from outside the admin-configured GPS radius and
                      logs blocked attempts immediately.
                    </p>
                  </div>

                  <div id="biometrics" className="space-y-1.5">
                    <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                      <Camera className="w-4 h-4 text-emerald-600 shrink-0" />
                      Selfie Facial Recognition
                    </div>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      Matches each clock-in and clock-out selfie against the employee&apos;s enrolled
                      reference photo to prevent buddy punching.
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                      <Clock className="w-4 h-4 text-emerald-600 shrink-0" />
                      Break Mode & Overtime
                    </div>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      Separates unpaid break durations from active shift hours and flags overtime
                      automatically past {shopSettings.dailyOvertimeThresholdHours}h/day.
                    </p>
                  </div>

                  <div id="payroll" className="space-y-1.5">
                    <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                      <FileSpreadsheet className="w-4 h-4 text-emerald-600 shrink-0" />
                      Alerts & Payroll CSV
                    </div>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      Streams every check-in and check-out with GPS coordinates to admins and
                      exports payroll-ready CSV timesheets.
                    </p>
                  </div>
                </div>
              </div>

              <div className="pt-5 border-t border-slate-100 flex items-center justify-between gap-4">
                <div className="flex items-center -space-x-2">
                  <img
                    src="/src/assets/images/employee_avatar_1_1797153413961.jpg"
                    alt="Priya Nair"
                    referrerPolicy="no-referrer"
                    className="w-9 h-9 rounded-full object-cover border-2 border-white"
                  />
                  <img
                    src="/src/assets/images/employee_avatar_2_1797153412907.jpg"
                    alt="Marcus Vance"
                    referrerPolicy="no-referrer"
                    className="w-9 h-9 rounded-full object-cover border-2 border-white"
                  />
                  <img
                    src="/src/assets/images/employee_avatar_3_1797153414686.jpg"
                    alt="Sarah Jenssen"
                    referrerPolicy="no-referrer"
                    className="w-9 h-9 rounded-full object-cover border-2 border-white"
                  />
                </div>
                <div className="flex items-center gap-2 text-xs text-slate-600">
                  <BellRing className="w-4 h-4 text-slate-400 shrink-0" />
                  <span>Real-time admin notifications enabled</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
};
