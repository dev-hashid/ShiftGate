import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, CheckCircle2, RefreshCw, ShieldAlert, ShieldCheck, Upload, X } from 'lucide-react';
import type { BiometricVerifyResult, EmployeeProfile } from '../types';

interface BiometricCameraModalProps {
  open: boolean;
  mode: 'clock_in' | 'clock_out' | 'enroll';
  employee: EmployeeProfile;
  isDemoMode: boolean;
  onClose: () => void;
  onVerified: (result: BiometricVerifyResult, capturedImageUrl?: string) => void;
}

export const BiometricCameraModal: React.FC<BiometricCameraModalProps> = ({
  open,
  mode,
  employee,
  isDemoMode,
  onClose,
  onVerified,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [cameraState, setCameraState] = useState<'idle' | 'active' | 'unavailable'>('idle');
  const [capturedDataUrl, setCapturedDataUrl] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [verifyResult, setVerifyResult] = useState<BiometricVerifyResult | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  }, []);

  const startCamera = useCallback(async () => {
    setErrorMessage(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraState('unavailable');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 640 } },
        audio: false,
      });
      streamRef.current = stream;
      setCameraState('active');
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => undefined);
      }
    } catch {
      setCameraState('unavailable');
    }
  }, []);

  useEffect(() => {
    if (!open) {
      stopCamera();
      setCapturedDataUrl(null);
      setVerifyResult(null);
      setErrorMessage(null);
      setVerifying(false);
      return;
    }
    void startCamera();
    return () => {
      stopCamera();
    };
  }, [open, startCamera, stopCamera]);

  if (!open) return null;

  const title =
    mode === 'enroll'
      ? 'Enroll Biometric Face ID'
      : mode === 'clock_in'
        ? 'Biometric Clock-In Selfie'
        : 'Biometric Clock-Out Selfie';

  const captureFromWebcam = () => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0) return;
    const canvas = document.createElement('canvas');
    const size = Math.min(video.videoWidth, video.videoHeight, 640);
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const sx = (video.videoWidth - size) / 2;
    const sy = (video.videoHeight - size) / 2;
    ctx.drawImage(video, sx, sy, size, size, 0, 0, size, size);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
    setCapturedDataUrl(dataUrl);
    setVerifyResult(null);
    setErrorMessage(null);
    stopCamera();
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setErrorMessage('Please choose a JPEG, PNG, or WebP selfie photo.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setCapturedDataUrl(reader.result);
        setVerifyResult(null);
        setErrorMessage(null);
        stopCamera();
      }
    };
    reader.readAsDataURL(file);
  };

  const runVerification = async (imageSource: string) => {
    setVerifying(true);
    setErrorMessage(null);
    setVerifyResult(null);

    try {
      const response = await fetch('/api/verify-face', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          liveImageDataUrl: imageSource,
          referencePhotoUrl: mode === 'enroll' ? undefined : employee.enrolledPhotoUrl,
          mode: mode === 'enroll' ? 'enroll' : 'verify',
          employeeName: employee.displayName,
        }),
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data?.error || 'Facial verification service returned an error.');
      }

      const result: BiometricVerifyResult = {
        verified: Boolean(data.verified),
        faceDetected: Boolean(data.faceDetected),
        confidence: Number(data.confidence) || 0,
        livenessCheck: String(data.livenessCheck || 'Pass'),
        reason: String(data.reason || ''),
      };
      setVerifyResult(result);

      if (result.verified) {
        let savedUrl = employee.enrolledPhotoUrl;
        if (mode === 'enroll' && imageSource.startsWith('data:image/')) {
          const enrollRes = await fetch('/api/biometrics/enroll', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              employeeId: employee.uid,
              imageDataUrl: imageSource,
            }),
          });
          if (enrollRes.ok) {
            const enrollJson = await enrollRes.json();
            if (enrollJson?.photoUrl) {
              savedUrl = enrollJson.photoUrl;
            }
          }
        }
        onVerified(result, savedUrl);
      }
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to complete facial verification.');
    } finally {
      setVerifying(false);
    }
  };

  const handleUseEnrolledSample = () => {
    if (!employee.enrolledPhotoUrl) return;
    setCapturedDataUrl(employee.enrolledPhotoUrl);
    setVerifyResult(null);
    setErrorMessage(null);
    stopCamera();
  };

  const handleRetake = () => {
    setCapturedDataUrl(null);
    setVerifyResult(null);
    setErrorMessage(null);
    void startCamera();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-xs p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-white border border-slate-200 overflow-hidden max-h-[92vh] flex flex-col">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
          <div>
            <h2 className="text-base font-bold text-slate-900">{title}</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {employee.displayName} · {employee.jobTitle}
            </p>
          </div>
          <button
            type="button"
            aria-label="Close biometric camera"
            onClick={onClose}
            className="min-h-[40px] min-w-[40px] rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 flex items-center justify-center"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4">
          {/* Reference vs Live Viewfinder */}
          <div className="grid grid-cols-1 gap-3">
            <div className="relative aspect-square w-full max-w-[280px] mx-auto rounded-2xl overflow-hidden bg-slate-900 border border-slate-200 flex items-center justify-center">
              {capturedDataUrl ? (
                <img
                  src={capturedDataUrl}
                  alt="Captured employee selfie"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              ) : cameraState === 'active' ? (
                <>
                  <video
                    ref={videoRef}
                    playsInline
                    muted
                    className="w-full h-full object-cover scale-x-[-1]"
                  />
                  {/* Oval facial framing guide */}
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                    <div className="w-44 h-56 rounded-full border-2 border-dashed border-emerald-400/90" />
                  </div>
                </>
              ) : (
                <div className="p-6 text-center text-slate-300">
                  <Camera className="w-9 h-9 mx-auto text-slate-400 mb-2.5" />
                  <p className="text-sm font-medium text-white">Camera access unavailable</p>
                  <p className="text-xs text-slate-400 mt-1">
                    Upload a selfie photo below{isDemoMode ? ' or capture a test selfie from your enrolled badge.' : '.'}
                  </p>
                </div>
              )}
            </div>

            {mode !== 'enroll' && employee.enrolledPhotoUrl && (
              <div className="flex items-center justify-center gap-3 text-xs text-slate-600">
                <img
                  src={employee.enrolledPhotoUrl}
                  alt={`${employee.displayName} reference badge`}
                  referrerPolicy="no-referrer"
                  className="w-9 h-9 rounded-full object-cover border border-slate-200"
                />
                <span>Matching against enrolled shop reference photo</span>
              </div>
            )}
          </div>

          {/* Verification Result Feedback */}
          {verifyResult && (
            <div
              role="status"
              className={`rounded-xl p-3.5 border text-sm ${
                verifyResult.verified
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                  : 'bg-red-50 border-red-200 text-red-950'
              }`}
            >
              <div className="flex items-center gap-2 font-semibold">
                {verifyResult.verified ? (
                  <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
                ) : (
                  <ShieldAlert className="w-4 h-4 text-red-600 shrink-0" />
                )}
                <span>
                  {verifyResult.verified ? 'Biometric Match Verified' : 'Verification Failed'} ·{' '}
                  <span className="font-mono-tabular">{verifyResult.confidence}%</span>
                </span>
              </div>
              <p className="mt-1 text-xs opacity-90">{verifyResult.reason}</p>
            </div>
          )}

          {errorMessage && (
            <div role="alert" className="rounded-xl p-3.5 border border-red-200 bg-red-50 text-xs text-red-800">
              {errorMessage}
            </div>
          )}

          {/* Action Controls */}
          <div className="space-y-2.5">
            {!capturedDataUrl ? (
              <>
                {cameraState === 'active' && (
                  <button
                    type="button"
                    onClick={captureFromWebcam}
                    className="w-full min-h-[48px] rounded-xl bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 transition-colors flex items-center justify-center gap-2"
                  >
                    <Camera className="w-4 h-4" />
                    Capture Live Selfie
                  </button>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-50 transition-colors flex items-center justify-center gap-2"
                  >
                    <Upload className="w-4 h-4" />
                    Upload Selfie Photo
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    capture="user"
                    onChange={handleFileUpload}
                    className="hidden"
                  />

                  {isDemoMode && employee.enrolledPhotoUrl && (
                    <button
                      type="button"
                      onClick={handleUseEnrolledSample}
                      className="w-full min-h-[44px] rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-800 text-xs font-semibold hover:bg-emerald-100 transition-colors flex items-center justify-center gap-2"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      Use Demo Selfie
                    </button>
                  )}
                </div>
              </>
            ) : (
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={handleRetake}
                  disabled={verifying}
                  className="min-h-[48px] px-4 rounded-xl border border-slate-200 bg-white text-slate-700 text-sm font-medium hover:bg-slate-50 transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  <RefreshCw className="w-4 h-4" />
                  Retake
                </button>
                <button
                  type="button"
                  onClick={() => void runVerification(capturedDataUrl)}
                  disabled={verifying}
                  className="flex-1 min-h-[48px] px-4 rounded-xl bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 transition-colors flex items-center justify-center gap-2 disabled:opacity-60"
                >
                  <ShieldCheck className="w-4 h-4" />
                  {verifying
                    ? 'Verifying Face...'
                    : mode === 'enroll'
                      ? 'Confirm & Enroll Face'
                      : mode === 'clock_in'
                        ? 'Verify & Clock In'
                        : 'Verify & Clock Out'}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
