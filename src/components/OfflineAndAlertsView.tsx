import React, { useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Download,
  CheckCircle2,
  Bell,
  WifiOff,
  Smartphone,
  Sparkles,
  Loader2,
  X,
  Mail,
  Settings,
  CloudSun,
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
  weatherCloudImpactEnabled: boolean;
  onToggleWeatherCloudImpact: () => void;
  isOnline: boolean;
  gmailUser: User | null;
  gmailToken: string | null;
  isConnectingGmail: boolean;
  onConnectGmail: () => Promise<string | null>;
  onDisconnectGmail: () => Promise<void>;
  onOpenGmailScan: () => void;
  onExpandToHalf: () => void;
  onClose: () => void;
}

const IOSToggle: React.FC<{
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
}> = ({ checked, onChange, label }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    onClick={() => onChange(!checked)}
    className={`relative inline-flex h-[31px] w-[51px] shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out ${
      checked ? 'bg-[#30D158]' : 'bg-[#39393D]'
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
  weatherCloudImpactEnabled,
  onToggleWeatherCloudImpact,
  isOnline,
  gmailUser,
  gmailToken,
  isConnectingGmail,
  onConnectGmail,
  onDisconnectGmail,
  onOpenGmailScan,
  onExpandToHalf,
  onClose,
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [showIOSGuide, setShowIOSGuide] = useState(false);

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
        {/* Live Weather & Cloud Cover Impact Toggle (OFF by default so scenic POIs stay bright) */}
        <section className="ios-glass-card rounded-[22px] p-4 flex items-center justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-white/[0.08] text-white flex items-center justify-center shrink-0">
              <CloudSun className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-white">Live Cloud Cover Filter</h2>
              <p className="text-xs text-white/55 mt-0.5 leading-snug">
                {weatherCloudImpactEnabled
                  ? 'Dim sights when live cloud decks exceed 82% overhead.'
                  : 'Off by default — show every scenic sight brightly regardless of live cloud cover.'}
              </p>
            </div>
          </div>
          <IOSToggle
            checked={weatherCloudImpactEnabled}
            onChange={() => onToggleWeatherCloudImpact()}
            label="Toggle live cloud cover filter"
          />
        </section>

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
                className="flex-1 min-h-[44px] rounded-full bg-[#0A84FF] hover:bg-[#3399FF] text-white text-xs font-semibold transition"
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

        {/* In-App PWA Install Prompt */}
        {!isInstalled && (isInstallable || isIOS) && (
          <div className="ios-glass-card rounded-[22px] p-4 flex items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-white/[0.08] text-[#0A84FF] flex items-center justify-center shrink-0">
                <Smartphone className="w-5 h-5" />
              </div>
              <div>
                <div className="text-sm font-bold text-white">Install Window Seat</div>
                <p className="text-xs text-white/55 mt-0.5">
                  Add to Home Screen for offline globe access.
                </p>
              </div>
            </div>
            {isInstallable ? (
              <button
                type="button"
                onClick={install}
                className="min-h-[40px] px-4 rounded-full bg-white/20 hover:bg-white/28 border border-white/15 text-white text-xs font-semibold whitespace-nowrap shrink-0 transition"
              >
                Install
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setShowIOSGuide(true)}
                className="min-h-[40px] px-3.5 rounded-full bg-white/[0.12] hover:bg-white/[0.18] text-white text-xs font-semibold whitespace-nowrap shrink-0 transition"
              >
                Install on iOS
              </button>
            )}
          </div>
        )}

        {/* Push Notifications for Scenic Highlights (No Time Picker) */}
        <section className="ios-glass-card rounded-[22px] p-4 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-xl bg-white/[0.08] text-[#FACC15] flex items-center justify-center shrink-0">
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
                className="min-h-[44px] px-3.5 rounded-xl bg-[#0A84FF] hover:bg-[#3399FF] text-white text-xs font-semibold whitespace-nowrap shrink-0 transition"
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

          <div className="space-y-3.5 pt-3 border-t border-white/[0.07]">
            <div className="flex items-center justify-between gap-3 py-1">
              <span className="text-xs text-slate-200">
                Only alert for my confirmed window side
              </span>
              <IOSToggle
                checked={notifSettings.onlyMySide}
                onChange={(v) => onUpdateNotifSettings({ ...notifSettings, onlyMySide: v })}
                label="Only alert for my confirmed window side"
              />
            </div>

            <div className="flex items-center justify-between gap-3 py-1">
              <span className="text-xs text-slate-200">
                High-latitude Aurora &amp; twilight window alerts
              </span>
              <IOSToggle
                checked={notifSettings.auroraAlerts}
                onChange={(v) => onUpdateNotifSettings({ ...notifSettings, auroraAlerts: v })}
                label="High-latitude Aurora alerts"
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
                T-2h offline map cache reminder before boarding
              </span>
              <IOSToggle
                checked={notifSettings.offlineCacheReminder ?? true}
                onChange={(v) => onUpdateNotifSettings({ ...notifSettings, offlineCacheReminder: v })}
                label="Offline map cache reminder"
              />
            </div>

            <div className="flex items-center justify-between gap-3 py-1">
              <span className="text-xs text-slate-200">
                Wheels-up takeoff sync &amp; first sight ETA
              </span>
              <IOSToggle
                checked={notifSettings.takeoffSyncAlert ?? true}
                onChange={(v) => onUpdateNotifSettings({ ...notifSettings, takeoffSyncAlert: v })}
                label="Takeoff sync alert"
              />
            </div>

            <div className="flex items-center justify-between gap-3 py-1">
              <span className="text-xs text-slate-200">
                Golden Hour &amp; sunset alert (5 min prior)
              </span>
              <IOSToggle
                checked={notifSettings.goldenHourAlert ?? true}
                onChange={(v) => onUpdateNotifSettings({ ...notifSettings, goldenHourAlert: v })}
                label="Golden Hour alert"
              />
            </div>

            <div className="flex items-center justify-between gap-3 py-1">
              <span className="text-xs text-slate-200">
                Final approach city skyline &amp; coast alert
              </span>
              <IOSToggle
                checked={notifSettings.finalApproachAlert ?? true}
                onChange={(v) => onUpdateNotifSettings({ ...notifSettings, finalApproachAlert: v })}
                label="Final approach skyline alert"
              />
            </div>

            <button
              type="button"
              onClick={onSendTestNotification}
              className="w-full min-h-[44px] rounded-full bg-white/[0.1] hover:bg-white/[0.16] text-xs font-semibold text-white flex items-center justify-center gap-2 transition"
            >
              <Sparkles className="w-4 h-4 text-[#FACC15]" />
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

          <div className="divide-y divide-white/[0.08]">
            {mapPacks.map((pack) => (
              <div key={pack.id} className="py-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-white truncate">{pack.name}</div>
                  <div className="text-xs text-white/55 truncate">
                    {pack.region} · {pack.sizeLabel}
                  </div>
                </div>
                {pack.downloaded ? (
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#30D158] shrink-0">
                    <CheckCircle2 className="w-4 h-4" />
                    Cached
                  </span>
                ) : (
                  <button
                    type="button"
                    disabled={downloadingId === pack.id}
                    onClick={() => handleDownload(pack.id)}
                    className="min-h-[44px] px-3.5 rounded-full bg-white/[0.1] hover:bg-white/[0.18] text-white text-xs font-semibold flex items-center gap-1.5 shrink-0 transition"
                  >
                    {downloadingId === pack.id ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Download className="w-4 h-4" />
                    )}
                    <span>Download</span>
                  </button>
                )}
              </div>
            ))}
          </div>

          {/* Airplane Mode Simulator */}
          <div className="pt-3 border-t border-white/[0.08] flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs text-white/85">
              <WifiOff className="w-4 h-4 text-[#FACC15] shrink-0" />
              <span>Test Airplane Mode (Offline Maps)</span>
            </div>
            <IOSToggle
              checked={isOfflineSimulated}
              onChange={onToggleOfflineSimulation}
              label="Test Airplane Mode"
            />
          </div>
        </section>
      </div>

      {/* iOS Safari Install Guide Modal */}
      {showIOSGuide && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="w-full max-w-sm rounded-3xl bg-[#141416] border border-white/10 p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-white">Install on iPhone / iPad</h3>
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
              className="mt-5 w-full min-h-[48px] rounded-2xl bg-[#0A84FF] text-white font-semibold text-sm"
            >
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
