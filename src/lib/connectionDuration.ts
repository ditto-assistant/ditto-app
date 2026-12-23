/** Segmented duration choices shared by MCP keys, OAuth grants and endpoint keys. */
export const CONNECTION_DURATIONS = [
  "1h",
  "8h",
  "1d",
  "1w",
  "1mo",
  "3mo",
  "6mo",
  "1y",
  "never",
] as const
export type ConnectionDuration = (typeof CONNECTION_DURATIONS)[number]

const HOUR = 60 * 60
const DAY = 24 * HOUR

/** Seconds for a duration choice; `null` for `never`. Months are 30 days. */
export function connectionDurationSeconds(
  d: ConnectionDuration
): number | null {
  switch (d) {
    case "1h":
      return HOUR
    case "8h":
      return 8 * HOUR
    case "1d":
      return DAY
    case "1w":
      return 7 * DAY
    case "1mo":
      return 30 * DAY
    case "3mo":
      return 90 * DAY
    case "6mo":
      return 180 * DAY
    case "1y":
      return 365 * DAY
    case "never":
      return null
  }
}

/** Implicit-session cooldown choices (seconds). */
export const SESSION_COOLDOWNS = [300, 600, 1800] as const
export type SessionCooldown = (typeof SESSION_COOLDOWNS)[number]
