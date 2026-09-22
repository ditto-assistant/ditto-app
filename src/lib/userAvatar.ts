/** Bundled Ditto artwork identifies the assistant/app, never a human account. */
const dittoIdentityPaths = [
  /^\/assets\/brand-kit\/svg\/ditto-(?:face|avatar|app-icon|symbol)(?:-[^/]+)?\.svg$/i,
  /^\/assets\/v2-onboarding\/ditto-(?:glyph|face)(?:-[^/]+)?\.svg$/i,
  /^\/icons\/(?:round|square|clear)\/ditto-(?:avatar|pwa-avatar|icon)(?:-[^/]+)?\.png$/i,
]

/**
 * Pick the first actual user photo, ignoring legacy Ditto default-image URLs.
 * Returning undefined lets each surface retain its initials/person fallback.
 * This is presentation-only: uploaded photos and stored account data are not
 * rewritten, and assistant-avatar consumers keep their own identity assets.
 */
export function userAvatarSrc(
  ...sources: Array<string | null | undefined>
): string | undefined {
  for (const source of sources) {
    const value = source?.trim()
    if (!value) continue
    let pathname: string
    try {
      pathname = decodeURIComponent(
        new URL(value, "https://ditto.invalid").pathname
      )
    } catch {
      pathname = value.split(/[?#]/, 1)[0]
    }
    if (!dittoIdentityPaths.some((pattern) => pattern.test(pathname))) {
      return value
    }
  }
  return undefined
}
