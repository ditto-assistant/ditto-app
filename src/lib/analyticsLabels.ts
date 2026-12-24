/**
 * Coarse labels for analytics props (DITTO-2772). Kept apart from
 * `@/lib/analytics` so that tests mocking that module still get the real
 * labels, and so the labels have no side effects to import.
 */

/**
 * A coarse class for an error event (`TypeError`, `ChunkLoadError`): never
 * its message or stack, which can quote user content, URLs and ids.
 */
export function analyticsErrorType(error: unknown): string {
  if (!(error instanceof Error)) return "non_error"
  return /^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(error.name) ? error.name : "Error"
}

/**
 * A coarse size band in decimal megabytes, so an exact byte count cannot
 * match a stored file. `undefined` (size not known) is "unknown".
 */
export function analyticsSizeBucket(bytes: number | undefined): string {
  const mb = 1_000_000
  if (bytes === undefined || !Number.isFinite(bytes) || bytes < 0)
    return "unknown"
  if (bytes < mb) return "lt_1mb"
  if (bytes < 10 * mb) return "1_10mb"
  if (bytes < 100 * mb) return "10_100mb"
  if (bytes < 1000 * mb) return "100mb_1gb"
  return "gte_1gb"
}
