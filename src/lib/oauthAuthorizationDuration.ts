export const HOUR_IN_SECONDS = 60 * 60
export const DAY_IN_SECONDS = 24 * HOUR_IN_SECONDS
export const MAX_AUTHORIZATION_SECONDS = 30 * DAY_IN_SECONDS

export type AuthorizationDurationPreset = "24-hours" | "7-days" | "custom"
export type AuthorizationDurationUnit = "hours" | "days"

export function getAuthorizationDurationSeconds(
  preset: AuthorizationDurationPreset,
  customValue: number,
  customUnit: AuthorizationDurationUnit
): number | null {
  if (preset === "24-hours") return DAY_IN_SECONDS
  if (preset === "7-days") return 7 * DAY_IN_SECONDS

  if (!Number.isInteger(customValue) || customValue < 1) return null
  const multiplier = customUnit === "hours" ? HOUR_IN_SECONDS : DAY_IN_SECONDS
  const seconds = customValue * multiplier
  if (seconds > MAX_AUTHORIZATION_SECONDS) return null
  return seconds
}
