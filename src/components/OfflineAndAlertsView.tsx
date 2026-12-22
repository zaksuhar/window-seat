import React, { useState } from 'react';
import type { User } from 'firebase/auth';
import { motion } from 'motion/react';
import {
  Download,
  CheckCircle2,
  Bell,
  WifiOff,
  Sparkles,
  Loader2,
  X,
  Mail,
  Settings,
  ChevronDown,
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
  onClose,
}) => {
  const { isInstallable, isInstalled, install } = usePWAInstall();
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [showIOSGuide, setShowIOSGuide] = useState(false);
  const [showAndroidGuide, setShowAndroidGuide] = useState(false);
  const [showDiagnostics, setShowDiagnostics] = useState(false);

  const allNotificationsOff =
    !notifSettings.enabled &&
    !notifSettings.auroraAlerts &&
    !(notifSettings.goldenHourAlert ?? true) &&
    !(notifSettings.checkInReminder ?? true) &&
    !(notifSettings.offlineCacheReminder ?? true);

  const handleDownload = async (id: string) => {
    setDownloadingId(id);
    try {
      await onDownloadPack(id);
    } finally {
      setDownloadingId(null);
    }
  };

  const cachedCount = mapPacks.filter((p) => p.downloaded).length;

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
              {notificationPermission === 'granted' ? 'Alerts On' : 'Alerts Off'} · {cachedCount} Offline Packs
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
          className="min-w-[40px] min-h-[40px] rounded-full bg-white/[0.1] hover:bg-white/[0.18] flex items-center justify-center text-white transition shrink-0"
        >
          <X className="w-[18px] h-[18px]" />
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
            Gmail sync, scenic notifications &amp; offline map packs
          </p>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close settings"
          className="min-w-[40px] min-h-[40px] rounded-full bg-white/[0.1] hover:bg-white/[0.18] flex items-center justify-center text-white transition"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto overflow-x-hidden sheet-scroll p-4 space-y-4">
        {/* Gmail Itinerary Sync */}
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

        {/* Push Notifications for Scenic Highlights (No Time Picker) */}
        <section className="ios-glass-card rounded-[22px] p-4 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-xl bg-white/[0.08] text-[#FF9F0A] flex items-center justify-center shrink-0">
                <Bell className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-white">Scenic Highlight Alerts</h2>
                <p className="text-xs text-white/55 mt-0.5">
                  Push alerts before landmarks &amp; auroras pass your window.
                </p>
              </div>
            </div>

            {notificationPermission !== 'granted' ? (
              <button
                type="button"
                onClick={onRequestNotificationPermission}
                className="min-h-[40px] px-3.5 rounded-full bg-white hover:bg-white/90 text-black text-xs font-bold whitespace-nowrap shrink-0 transition"
              >
                Enable Push
              </button>
            ) : (
              <span className="text-xs font-semibold text-[#30D158] flex items-center gap-1 shrink-0 pt-2">
                <CheckCircle2 className="w-4 h-4" />
                Active
              </span>
            )}
          </div>

          <div className="space-y-3 pt-3 border-t border-white/[0.07]">
            {/* Compact Lead Time Picker with Benji Taylor layoutId Liquid-Gliding Pill */}
            <div className="flex items-center justify-between gap-3 pb-1">
              <span className="text-xs text-slate-200">Alert timing</span>
              <div className="inline-flex items-center gap-0.5 p-0.5 rounded-full bg-white/[0.06] border border-white/10">
                {([2, 5, 10] as const).map((mins) => {
                  const active = notifSettings.leadMinutes === mins;
                  return (
                    <button
                      key={mins}
                      type="button"
                      onClick={() =>
                        onUpdateNotifSettings({ ...notifSettings, leadMinutes: mins })
                      }
                      className={`relative px-2.5 py-1 rounded-full text-[11px] font-semibold font-mono-tabular transition-colors ${
                        active ? 'text-black' : 'text-white/65 hover:text-white'
                      }`}
                    >
                      {active && (
                        <motion.span
                          layoutId="ws-alert-timing-pill"
                          transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                          className="absolute inset-0 rounded-full bg-white"
                        />
                      )}
                      <span className="relative z-10">{mins}m</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 py-1">
              <span className="text-xs text-slate-200">
                Alert for all scenic POIs along route
              </span>
              <IOSToggle
                checked={notifSettings.enabled && !notifSettings.onlyMySide}
                onChange={(v) =>
                  onUpdateNotifSettings({
                    ...notifSettings,
                    enabled: v ? true : notifSettings.onlyMySide,
                    onlyMySide: v ? false : true,
                  })
                }
                label="Alert for all scenic POIs along route"
              />
            </div>

            <div className="flex items-center justify-between gap-3 py-1">
              <span className="text-xs text-slate-200">
                Alert for POIs only on my window side
              </span>
              <IOSToggle
                checked={notifSettings.enabled && notifSettings.onlyMySide}
                onChange={(v) =>
                  onUpdateNotifSettings({
                    ...notifSettings,
                    enabled: v ? true : !notifSettings.onlyMySide,
                    onlyMySide: v,
                  })
                }
                label="Alert for POIs only on my window side"
              />
            </div>

            <div className="flex items-center justify-between gap-3 py-1">
              <span className="text-xs text-slate-200">
                Sunrise, sunset &amp; aurora natural phenomena alerts
              </span>
              <IOSToggle
                checked={notifSettings.auroraAlerts || (notifSettings.goldenHourAlert ?? true)}
                onChange={(v) =>
                  onUpdateNotifSettings({
                    ...notifSettings,
                    auroraAlerts: v,
                    goldenHourAlert: v,
                  })
                }
                label="Sunrise, sunset and aurora natural phenomena alerts"
              />
            </div>

            <div className="flex items-center justify-between gap-3 py-1">
              <span className="text-xs text-slate-200">
                T-24h check-in &amp; best window seat reminder
              </span>
              <IOSToggle
                checked={notifSettings.checkInReminder ?? true}
                onChange={(v) => onUpdateNotifSettings({ ...notifSettings, checkInReminder: v })}
                label="T-24h check-in and best window seat reminder"
              />
            </div>

            <div className="flex items-center justify-between gap-3 py-1">
              <span className="text-xs text-slate-200">
                Reminder to load flight path before takeoff (T-30m)
              </span>
              <IOSToggle
                checked={notifSettings.offlineCacheReminder ?? true}
                onChange={(v) => onUpdateNotifSettings({ ...notifSettings, offlineCacheReminder: v })}
                label="Reminder to load flight path before takeoff"
              />
            </div>

            <div className="pt-2.5 border-t border-white/[0.07] flex items-center justify-between gap-3">
              <span className="text-xs text-white/80">
                Turn off all notifications — I just want to explore
              </span>
              <IOSToggle
                checked={allNotificationsOff}
                tone="red"
                onChange={(turnOff) =>
                  onUpdateNotifSettings({
                    ...notifSettings,
                    enabled: !turnOff,
                    auroraAlerts: !turnOff,
                    goldenHourAlert: !turnOff,
                    checkInReminder: !turnOff,
                    offlineCacheReminder: !turnOff,
                  })
                }
                label="Turn off all notifications, I just want to explore"
              />
            </div>

            <button
              type="button"
              onClick={onSendTestNotification}
              className="w-full min-h-[44px] rounded-full bg-white/[0.1] hover:bg-white/[0.16] text-xs font-semibold text-white flex items-center justify-center gap-2 transition"
            >
              <Sparkles className="w-4 h-4 text-[#FF9F0A]" />
              <span>Send Test Scenic Push Notification</span>
            </button>
          </div>
        </section>

        {/* Offline Vector Map Packs */}
        <section className="ios-glass-card rounded-[22px] p-4 space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-white">Offline Map Packs</h2>
              <p className="text-xs text-white/55 mt-0.5">
                Cached locally for zero-Wi-Fi flights.
              </p>
            </div>
            <span className="text-xs font-mono-tabular text-white/55">
              {isOnline && !isOfflineSimulated ? 'Online' : 'Offline'}
            </span>
          </div>

          {/* Compact Offline World Map Row (1-tap download) */}
          {(() => {
            const primaryPack = mapPacks.find((p) => p.id === 'global-50m') ?? mapPacks[0];
            if (!primaryPack) return null;
            return (
              <div className="py-2 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-white truncate">
                    Offline World Map
                  </div>
                  <div className="text-xs text-white/55 truncate">
                    {primaryPack.region} · {primaryPack.sizeLabel}
                  </div>
                </div>
                {primaryPack.downloaded ? (
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#30D158] shrink-0">
                    <CheckCircle2 className="w-4 h-4" />
                    Cached
                  </span>
                ) : (
                  <button
                    type="button"
                    disabled={downloadingId === primaryPack.id}
                    onClick={() => handleDownload(primaryPack.id)}
                    className="min-h-[38px] px-3.5 rounded-full bg-white text-black hover:bg-white/90 text-xs font-bold flex items-center gap-1.5 shrink-0 transition"
                  >
                    {downloadingId === primaryPack.id ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Download className="w-3.5 h-3.5" />
                    )}
                    <span>Download</span>
                  </button>
                )}
              </div>
            );
          })()}

          {/* Cached Flight Routes Status */}
          {totalRoutesCount > 0 && (
            <div className="pt-3 border-t border-white/[0.08] flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-white">
                  Flight Routes Ready Offline
                </div>
                <div className="text-[11px] text-white/55 mt-0.5">
                  {cachedRoutesCount} of {totalRoutesCount} flight{totalRoutesCount === 1 ? '' : 's'} cached for Airplane Mode
                </div>
              </div>
              {cachedRoutesCount < totalRoutesCount && onCacheAllRoutes ? (
                <button
                  type="button"
                  onClick={onCacheAllRoutes}
                  className="min-h-[34px] px-3 rounded-full bg-white/[0.1] hover:bg-white/[0.18] text-white text-xs font-semibold whitespace-nowrap shrink-0 transition"
                >
                  Cache All
                </button>
              ) : (
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#30D158] shrink-0">
                  <CheckCircle2 className="w-4 h-4" />
                  Ready
                </span>
              )}
            </div>
          )}

          {/* Collapsible Developer Diagnostics (Airplane Mode Simulator tucked neatly away) */}
          <div className="pt-2 border-t border-white/[0.08]">
            <button
              type="button"
              onClick={() => setShowDiagnostics((v) => !v)}
              className="w-full py-1 flex items-center justify-between text-[11px] font-medium text-white/45 hover:text-white/75 transition"
            >
              <span>Diagnostics</span>
              <ChevronDown
                className={`w-3.5 h-3.5 transition-transform duration-200 ${
                  showDiagnostics ? 'rotate-180' : ''
                }`}
              />
            </button>
            {showDiagnostics && (
              <div className="pt-2 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs text-white/80">
                  <WifiOff className="w-4 h-4 text-[#FF9F0A] shrink-0" />
                  <span>Simulate Airplane Mode</span>
                </div>
                <IOSToggle
                  checked={isOfflineSimulated}
                  onChange={onToggleOfflineSimulation}
                  label="Simulate Airplane Mode"
                />
              </div>
            )}
          </div>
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
                className="min-w-[44px] min-h-[44px] rounded-full bg-[#2C2C2E] flex items-center justify-center text-white"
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
                className="min-w-[44px] min-h-[44px] rounded-full bg-[#2C2C2E] flex items-center justify-center text-white"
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
