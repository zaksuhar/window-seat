import React, { useState } from 'react';
import type { User } from 'firebase/auth';
import {
  CheckCircle2,
  Bell,
  Sparkles,
  X,
  Mail,
  Settings,
  Compass,
  Home,
  WifiOff,
} from 'lucide-react';
import type { NotificationSettings } from '../types/flight';
import type { OfflineMapPack } from '../utils/offlineStorage';
import { usePWAInstall } from '../utils/pwaAndAlerts';
import type { DockDetent } from './FlightDetailSheet';
import { GoogleSignInButton } from './GoogleSignInButton';

interface OfflineAndAlertsViewProps {
  dockDetent: DockDetent;
  mapPacks: OfflineMapPack[];
  onDownloadPack: (packId: string) => Promise<void>;
  notifSettings: NotificationSettings;
  onUpdateNotifSettings: (next: NotificationSettings) => void;
  notificationPermission: NotificationPermission | 'unsupported';
  onRequestNotificationPermission: () => Promise<void>;
  onSendTestNotification: () => Promise<void>;
  isOfflineSimulated: boolean;
  onToggleOfflineSimulation: () => void;
  isOnline: boolean;
  gmailUser: User | null;
  gmailToken: string | null;
  isConnectingGmail: boolean;
  onConnectGmail: () => Promise<string | null>;
  onDisconnectGmail: () => Promise<void>;
  onOpenGmailScan: () => void;
  cachedRoutesCount?: number;
  totalRoutesCount?: number;
  onCacheAllRoutes?: () => void;
  onExpandToHalf: () => void;
  onStartOnboarding?: () => void;
  onGoHome?: () => void;
  onClose: () => void;
}

const AppleIcon: React.FC<{ className?: string }> = ({ className = 'w-4 h-4' }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
    <path d="M18.71 19.5c-.83 1.24-1.71 2.45-3.05 2.47-1.34.03-1.77-.79-3.29-.79-1.53 0-2 .77-3.27.82-1.31.05-2.3-1.32-3.14-2.53C4.25 17 2.94 12.45 4.7 9.39c.87-1.52 2.43-2.48 4.12-2.51 1.28-.02 2.5.87 3.29.87.78 0 2.26-1.07 3.81-.91.65.03 2.47.26 3.64 1.98-.09.06-2.17 1.28-2.15 3.81.03 3.02 2.65 4.03 2.68 4.04-.03.07-.42 1.44-1.38 2.83M15.97 6.33c.64-.78 1.08-1.86.96-2.94-.93.04-2.06.62-2.72 1.4-.58.68-1.1 1.79-.96 2.84 1.04.08 2.09-.52 2.72-1.3z" />
  </svg>
);

const AndroidIcon: React.FC<{ className?: string }> = ({ className = 'w-4 h-4' }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
    <path d="M17.6 9.48l1.84-3.18a.49.49 0 0 0-.18-.67.49.49 0 0 0-.67.18l-1.87 3.23a11.43 11.43 0 0 0-9.44 0L5.41 5.81a.49.49 0 0 0-.67-.18.49.49 0 0 0-.18.67L6.4 9.48A10.78 10.78 0 0 0 1 18h22a10.78 10.78 0 0 0-5.4-8.52zM7 15.25a1.25 1.25 0 1 1 1.25-1.25A1.25 1.25 0 0 1 7 15.25zm10 0a1.25 1.25 0 1 1 1.25-1.25A1.25 1.25 0 0 1 17 15.25z" />
  </svg>
);

const IOSToggle: React.FC<{
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  tone?: 'green' | 'red';
}> = ({ checked, onChange, label, tone = 'green' }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    onClick={() => onChange(!checked)}
    className={`relative inline-flex h-[31px] w-[51px] shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out ${
      checked
        ? tone === 'red'
          ? 'bg-[#FF453A]'
          : 'bg-[#30D158]'
        : 'bg-[#39393D]'
    }`}
  >
    <span
      className={`pointer-events-none inline-block h-[27px] w-[27px] transform rounded-full bg-white shadow-md transition duration-200 ease-in-out ${
        checked ? 'translate-x-[20px]' : 'translate-x-0'
      }`}
    />
  </button>
);

export const OfflineAndAlertsView: React.FC<OfflineAndAlertsViewProps> = ({
  dockDetent,
  mapPacks,
  onDownloadPack,
  notifSettings,
  onUpdateNotifSettings,
  notificationPermission,
  onRequestNotificationPermission,
  onSendTestNotification,
  isOfflineSimulated,
  onToggleOfflineSimulation,
  isOnline,
  gmailUser,
  gmailToken,
  isConnectingGmail,
  onConnectGmail,
  onDisconnectGmail,
  onOpenGmailScan,
  cachedRoutesCount = 0,
  totalRoutesCount = 0,
  onCacheAllRoutes,
  onExpandToHalf,
  onStartOnboarding,
  onGoHome,
  onClose,
}) => {
  const { isInstallable, isInstalled, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);
  const [showAndroidGuide, setShowAndroidGuide] = useState(false);
  void mapPacks;
  void onDownloadPack;
  void isOfflineSimulated;
  void onToggleOfflineSimulation;
  void isOnline;
  void cachedRoutesCount;
  void totalRoutesCount;
  void onCacheAllRoutes;

  // DOCK STATE 1: Smallest Pill (~74px)
  if (dockDetent === 'pill') {
    return (
      <div
        onClick={onExpandToHalf}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onExpandToHalf();
          }
        }}
        className="h-full px-4 flex items-center justify-between gap-3 cursor-pointer select-none"
      >
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-full bg-white/[0.12] flex items-center justify-center text-white shrink-0">
            <Settings className="w-[18px] h-[18px]" />
          </div>
          <div className="min-w-0">
            <div className="text-[16px] font-bold text-white tracking-tight leading-tight truncate">
              Settings
            </div>
            <div className="text-[12px] font-medium text-white/55 truncate mt-0.5">
              {notificationPermission === 'granted' ? 'Alerts On' : 'Alerts Off'} · Offline Ready
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onClose();
          }}
          aria-label="Close settings"
          className="w-10 h-10 rounded-full bg-white/[0.1] hover:bg-white/[0.18] active:scale-95 flex items-center justify-center text-white transition shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full bg-transparent overflow-hidden">
      <div className="flex items-center justify-between gap-3 px-5 pt-2 lg:pt-4 pb-3.5 border-b border-white/[0.08]">
        <div className="min-w-0">
          <h1 className="text-[22px] font-bold tracking-tight text-white leading-tight truncate">Settings</h1>
          <p className="text-[12px] text-white/55 mt-0.5 truncate">
            Scenic notifications, auto-offline cache &amp; imports
          </p>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close settings"
          className="w-10 h-10 rounded-full bg-white/[0.1] hover:bg-white/[0.18] active:scale-95 flex items-center justify-center text-white transition shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden sheet-scroll p-4 pb-6 space-y-4">
        {/* In-App PWA Install Prompt (iOS & Android) */}
        {!isInstalled && (
          <div className="ios-glass-card rounded-[22px] p-4 space-y-3">
            <div className="min-w-0">
              <div className="text-sm font-bold text-white">Install Window Seat</div>
              <p className="text-xs text-white/55 mt-0.5">
                Add to Home Screen for offline globe access.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setShowIOSGuide(true)}
                className="min-h-[38px] px-3 rounded-full bg-white/[0.1] hover:bg-white/[0.18] border border-white/10 text-white text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap transition"
              >
                <AppleIcon className="w-3.5 h-3.5 shrink-0" />
                <span>Install on iOS</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (isInstallable) {
                    install();
                  } else {
                    setShowAndroidGuide(true);
                  }
                }}
                className="min-h-[38px] px-3 rounded-full bg-white/[0.1] hover:bg-white/[0.18] border border-white/10 text-white text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap transition"
              >
                <AndroidIcon className="w-3.5 h-3.5 shrink-0" />
                <span>Install on Android</span>
              </button>
            </div>
          </div>
        )}

        {/* Push Notifications for Scenic Highlights */}
        <section className="ios-glass-card rounded-[22px] p-4 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-white/[0.08] text-[#FF9F0A] flex items-center justify-center shrink-0">
                <Bell className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <h2 className="text-sm font-bold text-white">Scenic Highlight Alerts</h2>
                <p className="text-xs text-white/55 mt-0.5 leading-snug">
                  Timed heads-up before sights, sunsets, and auroras pass your window.
                </p>
              </div>
            </div>

            {notificationPermission === 'granted' && (
              <span className="text-[11px] font-semibold text-[#30D158] bg-[#30D158]/12 border border-[#30D158]/25 px-2.5 py-1 rounded-full flex items-center gap-1 shrink-0">
                <CheckCircle2 className="w-3.5 h-3.5" />
                Active
              </span>
            )}
          </div>

          {notificationPermission !== 'granted' && (
            <button
              type="button"
              onClick={onRequestNotificationPermission}
              className="w-full min-h-[44px] px-4 rounded-full bg-white hover:bg-white/90 active:scale-[0.98] text-black text-xs font-bold flex items-center justify-center gap-2 transition"
            >
              <Bell className="w-4 h-4" />
              <span>Enable Push Notifications</span>
            </button>
          )}

          <div className="space-y-3 pt-3 border-t border-white/[0.07]">
            {/* Scroll-Locked Lead Time Picker */}
            <div className="flex items-center justify-between gap-3 pb-1">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-white">Alert lead time</div>
                <div className="text-[11px] text-white/50">How early to nudge before passing</div>
              </div>
              <div className="inline-flex items-center gap-0.5 p-0.5 rounded-full bg-white/[0.06] border border-white/10 shrink-0">
                {([2, 5, 10] as const).map((mins) => {
                  const active = notifSettings.leadMinutes === mins;
                  return (
                    <button
                      key={mins}
                      type="button"
                      onClick={() =>
                        onUpdateNotifSettings({ ...notifSettings, leadMinutes: mins })
                      }
                      className={`px-2.5 py-1 rounded-full text-[11px] font-semibold font-mono-tabular transition-all duration-200 active:scale-[0.96] ${
                        active
                          ? 'bg-white text-black shadow-sm'
                          : 'text-white/65 hover:text-white'
                      }`}
                    >
                      {mins}m
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 py-1">
              <div className="min-w-0">
                <div className="text-xs font-medium text-slate-100">All scenic landmarks</div>
                <div className="text-[11px] text-white/50">Mountains, skylines, coastlines, and canyons</div>
              </div>
              <IOSToggle
                checked={notifSettings.enabled}
                onChange={(v) =>
                  onUpdateNotifSettings({
                    ...notifSettings,
                    enabled: v,
                  })
                }
                label="All scenic landmark alerts"
              />
            </div>

            <div className="flex items-center justify-between gap-3 py-1">
              <div className="min-w-0">
                <div className="text-xs font-medium text-slate-100">Only my seated side</div>
                <div className="text-[11px] text-white/50">Mute opposite-window sights when seat is set</div>
              </div>
              <IOSToggle
                checked={notifSettings.onlyMySide}
                onChange={(v) =>
                  onUpdateNotifSettings({
                    ...notifSettings,
                    onlyMySide: v,
                  })
                }
                label="Only notify for my seated side"
              />
            </div>

            <div className="flex items-center justify-between gap-3 py-1">
              <div className="min-w-0">
                <div className="text-xs font-medium text-slate-100">Sunrise, sunset &amp; golden hour</div>
                <div className="text-[11px] text-white/50">Cabin light shifts and twilight horizon views</div>
              </div>
              <IOSToggle
                checked={notifSettings.goldenHourAlert ?? true}
                onChange={(v) =>
                  onUpdateNotifSettings({
                    ...notifSettings,
                    goldenHourAlert: v,
                  })
                }
                label="Sunrise, sunset and golden hour alerts"
              />
            </div>

            <div className="flex items-center justify-between gap-3 py-1">
              <div className="min-w-0">
                <div className="text-xs font-medium text-slate-100">Aurora &amp; geomagnetic storms</div>
                <div className="text-[11px] text-white/50">Live NOAA Kp alerts for northern &amp; southern lights</div>
              </div>
              <IOSToggle
                checked={notifSettings.auroraAlerts}
                onChange={(v) =>
                  onUpdateNotifSettings({
                    ...notifSettings,
                    auroraAlerts: v,
                  })
                }
                label="Aurora and geomagnetic storm alerts"
              />
            </div>

            <div className="flex items-center justify-between gap-3 py-1">
              <div className="min-w-0">
                <div className="text-xs font-medium text-slate-100">Takeoff &amp; final approach views</div>
                <div className="text-[11px] text-white/50">Low-altitude skyline climbs and harbor landings</div>
              </div>
              <IOSToggle
                checked={notifSettings.finalApproachAlert ?? true}
                onChange={(v) =>
                  onUpdateNotifSettings({
                    ...notifSettings,
                    finalApproachAlert: v,
                    takeoffSyncAlert: v,
                  })
                }
                label="Takeoff and final approach alerts"
              />
            </div>

            <div className="flex items-center justify-between gap-3 py-1">
              <div className="min-w-0">
                <div className="text-xs font-medium text-slate-100">Pre-takeoff seat &amp; weather brief</div>
                <div className="text-[11px] text-white/50">Quick check-in reminder before boarding</div>
              </div>
              <IOSToggle
                checked={notifSettings.checkInReminder ?? true}
                onChange={(v) =>
                  onUpdateNotifSettings({
                    ...notifSettings,
                    checkInReminder: v,
                    offlineCacheReminder: v,
                  })
                }
                label="Pre-takeoff seat and weather reminder"
              />
            </div>

            <button
              type="button"
              onClick={onSendTestNotification}
              className="w-full min-h-[44px] rounded-full bg-white/[0.1] hover:bg-white/[0.16] active:scale-[0.98] text-xs font-semibold text-white flex items-center justify-center gap-2 transition"
            >
              <Sparkles className="w-4 h-4 text-[#FF9F0A]" />
              <span>Send Test Scenic Notification</span>
            </button>
          </div>
        </section>

        {/* Quiet Automatic Offline Status (Zero Manual Downloads Needed) */}
        <section className="ios-glass-card rounded-[20px] px-4 py-3 flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-[#30D158]/14 text-[#30D158] flex items-center justify-center shrink-0">
            <WifiOff className="w-4 h-4" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-xs font-bold text-white flex items-center gap-1.5">
              <span>Automatic Airplane Mode</span>
              <span className="text-[10px] font-semibold text-[#30D158]">Active</span>
            </div>
            <p className="text-[11px] text-white/55 mt-0.5 leading-snug">
              World basemap and logged routes cache automatically for 35,000 ft with zero manual downloads.
            </p>
          </div>
        </section>

        {/* Guide & Website Footer Actions (Cleanly Out of My Flights) */}
        {(onStartOnboarding || onGoHome) && (
          <div className="grid grid-cols-2 gap-2 pt-1">
            {onStartOnboarding && (
              <button
                type="button"
                onClick={onStartOnboarding}
                className="min-h-[42px] px-3 rounded-2xl bg-white/[0.05] hover:bg-white/[0.11] border border-white/[0.09] text-white/80 hover:text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition"
              >
                <Compass className="w-3.5 h-3.5 text-[#38BDF8] shrink-0" />
                <span>Start Onboarding</span>
              </button>
            )}
            {onGoHome && (
              <button
                type="button"
                onClick={onGoHome}
                className="min-h-[42px] px-3 rounded-2xl bg-white/[0.05] hover:bg-white/[0.11] border border-white/[0.09] text-white/80 hover:text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition"
              >
                <Home className="w-3.5 h-3.5 text-[#38BDF8] shrink-0" />
                <span>Go to Homepage</span>
              </button>
            )}
          </div>
        )}

        {/* Gmail Itinerary Sync (placed at bottom of Settings while Google review is pending) */}
        <section className="ios-glass-card rounded-[22px] p-4 space-y-3">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-white/[0.08] text-white flex items-center justify-center shrink-0">
              <Mail className="w-4 h-4" />
            </div>
            <div className="min-w-0 flex-1">
              <h2 className="text-sm font-bold text-white">Scan Gmail for Flights</h2>
              <p className="text-xs text-white/55 mt-0.5">
                {gmailToken && gmailUser?.email
                  ? `Connected: ${gmailUser.email}`
                  : 'Connect Gmail to read flight confirmation emails with your permission.'}
              </p>
            </div>
          </div>

          {!gmailToken ? (
            <GoogleSignInButton
              onClick={async () => {
                const tok = await onConnectGmail();
                if (tok) onOpenGmailScan();
              }}
              loading={isConnectingGmail}
            />
          ) : (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onOpenGmailScan}
                className="flex-1 min-h-[44px] rounded-full bg-white hover:bg-white/90 text-black text-xs font-bold transition"
              >
                Scan Inbox Now
              </button>
              <button
                type="button"
                onClick={onDisconnectGmail}
                className="min-h-[44px] px-4 rounded-full bg-white/[0.1] hover:bg-white/[0.16] text-white/80 text-xs font-semibold transition"
              >
                Disconnect
              </button>
            </div>
          )}
        </section>
      </div>

      {/* iOS Safari Install Guide Modal */}
      {showIOSGuide && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="w-full max-w-sm rounded-3xl bg-[#141416] border border-white/10 p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <AppleIcon className="w-4 h-4" />
                <span>Install on iPhone / iPad</span>
              </h3>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                aria-label="Close guide"
                className="w-10 h-10 rounded-full bg-[#2C2C2E] flex items-center justify-center text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="mt-3 text-sm text-slate-300 leading-relaxed">
              1. Tap the <strong>Share</strong> button in Safari&apos;s toolbar.<br />
              2. Scroll down and tap <strong>Add to Home Screen</strong>.
            </p>
            <button
              type="button"
              onClick={() => setShowIOSGuide(false)}
              className="mt-5 w-full min-h-[44px] rounded-full bg-white text-black font-bold text-sm"
            >
              Done
            </button>
          </div>
        </div>
      )}

      {/* Android Chrome Install Guide Modal */}
      {showAndroidGuide && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="w-full max-w-sm rounded-3xl bg-[#141416] border border-white/10 p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <AndroidIcon className="w-4 h-4" />
                <span>Install on Android</span>
              </h3>
              <button
                type="button"
                onClick={() => setShowAndroidGuide(false)}
                aria-label="Close guide"
                className="w-10 h-10 rounded-full bg-[#2C2C2E] flex items-center justify-center text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="mt-3 text-sm text-slate-300 leading-relaxed">
              1. Tap the <strong>⋮ Menu</strong> button in Chrome&apos;s top right.<br />
              2. Tap <strong>Add to Home screen</strong> or <strong>Install app</strong>.
            </p>
            <button
              type="button"
              onClick={() => setShowAndroidGuide(false)}
              className="mt-5 w-full min-h-[44px] rounded-full bg-white text-black font-bold text-sm"
            >
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
