import {
  FLAG_APPS,
  FLAG_CHAT_CONNECTORS,
  FLAG_COMPANIES,
  FLAG_NOTIFICATIONS,
  FLAG_REFERRALS,
} from "../api/features"
import type { SettingsSurfaceTab } from "../hooks/useHomeScreen"

/** Shared by Settings navigation and the canonical capability generator. */
export const SETTINGS_TAB_FEATURE_FLAGS: Partial<
  Record<SettingsSurfaceTab, readonly string[]>
> = {
  apps: [FLAG_APPS, FLAG_CHAT_CONNECTORS],
  // The consoles page replaced Companies (companies flag) and App development
  // and Model routing (apps flag); either one keeps its entry point visible.
  consoles: [FLAG_COMPANIES, FLAG_APPS],
  notifications: [FLAG_NOTIFICATIONS],
  referrals: [FLAG_REFERRALS],
}
