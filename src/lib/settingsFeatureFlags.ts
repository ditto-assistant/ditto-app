import { FLAG_EMAIL_SEQUENCES, FLAG_REFERRALS } from "../api/features"
import type { SettingsSurfaceTab } from "../hooks/useHomeScreen"

/** Shared by Settings navigation and the canonical capability generator. */
export const SETTINGS_TAB_FEATURE_FLAGS: Partial<
  Record<SettingsSurfaceTab, readonly string[]>
> = {
  referrals: [FLAG_REFERRALS],
  "email-sequences": [FLAG_EMAIL_SEQUENCES],
}
