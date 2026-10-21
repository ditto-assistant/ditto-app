import {
  FLAG_APPS,
  FLAG_CHAT_CONNECTORS,
  FLAG_NOTIFICATIONS,
  FLAG_REFERRALS,
} from "../api/features"
import type { SettingsSurfaceTab } from "../hooks/useHomeScreen"

/** Shared by Settings navigation and the canonical capability generator. */
export const SETTINGS_TAB_FEATURE_FLAGS: Partial<
  Record<SettingsSurfaceTab, readonly string[]>
> = {
  apps: [FLAG_APPS, FLAG_CHAT_CONNECTORS],
  notifications: [FLAG_NOTIFICATIONS],
  referrals: [FLAG_REFERRALS],
}
