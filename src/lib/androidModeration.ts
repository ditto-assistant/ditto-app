import type { ContentSafety, ContentV2 } from "@/types/memory"

export const ANDROID_EXPLICIT_CONTENT_BLOCKED_TOAST =
  "Ditto cannot produce explicit content on the Android platform."

export const ANDROID_EXPLICIT_MESSAGE_PLACEHOLDER_TITLE =
  "Explicit message hidden"

export const ANDROID_EXPLICIT_MESSAGE_PLACEHOLDER_BODY =
  "This message is marked as explicit and cannot be displayed on the Android platform."

type SafetyRecord = Record<string, unknown>

const asRecord = (value: unknown): SafetyRecord | null =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as SafetyRecord)
    : null

const firstBoolean = (...values: unknown[]) => {
  for (const value of values) {
    if (typeof value === "boolean") return value
  }
  return false
}

const firstString = (...values: unknown[]) => {
  for (const value of values) {
    if (typeof value === "string") return value
  }
  return ""
}

const firstStringArray = (...values: unknown[]) => {
  for (const value of values) {
    if (
      Array.isArray(value) &&
      value.every((item) => typeof item === "string")
    ) {
      return value
    }
  }
  return []
}

export function isAndroidExplicitContentSafety(safety: unknown): boolean {
  const record = asRecord(safety)
  if (!record) return false

  return (
    firstBoolean(
      record.androidDisplayBlocked,
      record.AndroidDisplayBlocked,
      record.android_display_blocked
    ) ||
    firstBoolean(record.explicit, record.Explicit) ||
    firstString(record.code, record.Code).toLowerCase().replace(/-/g, "_") ===
      "moderation_blocked"
  )
}

export function hasAndroidExplicitContentSafety(
  parts: readonly ContentV2[] | undefined
): boolean {
  if (!parts?.length) return false

  return parts.some((part) => isAndroidExplicitContentSafety(part.safety))
}

export function androidExplicitContentSafetyFromPayload(
  payload: unknown
): ContentSafety {
  const record = asRecord(payload) ?? {}
  const data = asRecord(record.data)
  return {
    flagged: true,
    explicit: true,
    code: firstString(record.code, data?.code) || "moderation_blocked",
    blockedCategories: firstStringArray(
      record.blockedCategories,
      data?.blockedCategories
    ),
    source: "openai_moderation",
    androidDisplayBlocked: true,
  }
}
