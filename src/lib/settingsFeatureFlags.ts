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
  companies: [FLAG_COMPANIES],
  apps: [FLAG_APPS, FLAG_CHAT_CONNECTORS],
  developer: [FLAG_APPS],
  endpoints: [FLAG_APPS],
  notifications: [FLAG_NOTIFICATIONS],
  referrals: [FLAG_REFERRALS],
}
