/**
 * Stable twelve-hex service suffix, so the Unpublish path can parse it back.
 * Twelve hex digits is what the backend names its Cloud Run services with, and
 * the Live App view only accepts that shape (deployedAppFrameURL).
 */
export function serviceSuffix(projectDir: string): string {
  let hash = 0x811c9dc5
  for (const char of projectDir) {
    hash ^= char.charCodeAt(0)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(12, "0")
}
