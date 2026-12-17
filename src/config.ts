/**
 * Window Seat — Central Safe-Defaults Configuration
 *
 * All optional API keys, pricing display placeholders ($XX), and access lists live here.
 * Leaving optional keys or allowlist emails blank will NEVER break the app:
 * - Earth Hybrid (Satellite imagery + 3D Terrarium terrain + vector labels via MapLibre GL JS)
 *   works out-of-the-box with zero external API keys.
 * - Offline 3D/2D Vector Globe works completely offline using bundled TopoJSON geometry.
 * - Sample routes (OGG -> ITO, KOA -> HNL, HNL -> JFK, LGA -> MKE) & offline route
 *   calculations work out-of-the-box with zero external API setup.
 */

export interface AppConfig {
  /** Optional pricing display placeholders for future Seat Pro / Offline Pack tiers. */
  pricing: {
    proMonthly: string;
    proAnnual: string;
    familyPass: string;
  };
  /**
   * Optional friends & family allowlist emails for private preview sharing.
   * When empty ([]), the app runs openly for everyone without gating.
   */
  friendsAndFamilyAllowlist: string[];
  /** Browser storage & default playback settings. */
  defaults: {
    storagePrefix: string;
    autoStartFlightSimulation: boolean;
    basePlaybackPctPerSec: number;
    defaultCruiseAltitudeFt: number;
  };
}

export const APP_CONFIG: AppConfig = {

  pricing: {
    proMonthly: '$XX / mo',
    proAnnual: '$XX / yr',
    familyPass: '$XX / yr',
  },

  friendsAndFamilyAllowlist: [
    // Add optional friends/family emails here, e.g.:
    // 'friend@example.com',
  ],

  defaults: {
    storagePrefix: 'window_seat_',
    autoStartFlightSimulation: false,
    basePlaybackPctPerSec: 2.8,
    defaultCruiseAltitudeFt: 35000,
  },
};

export function isAllowlistedEmail(email?: string | null): boolean {
  if (APP_CONFIG.friendsAndFamilyAllowlist.length === 0) return true;
  if (!email) return false;
  const normalized = email.trim().toLowerCase();
  return APP_CONFIG.friendsAndFamilyAllowlist.some(
    (entry) => entry.trim().toLowerCase() === normalized
  );
}
