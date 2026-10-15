/** Stable eight-hex service suffix, so the Unpublish path can parse it back. */
export function serviceSuffix(projectDir: string): string {
  let hash = 0x811c9dc5
  for (const char of projectDir) {
    hash ^= char.charCodeAt(0)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  // Real service names carry 12 hex digits (agentjobs.AppServiceName).
  return hash.toString(16).padStart(8, "0") + "0000"
}
