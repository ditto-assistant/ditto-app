/**
 * Human-readable byte size. Avoids depending on Intl.NumberFormat units
 * because Safari's support lags; the manual decimal-place rule below
 * matches the legacy passport UI shipped in Phase 1.
 */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024)
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

/**
 * Coarse "Xm ago / Xh ago / Date" for job timestamps. Anything older than
 * 48h falls back to an explicit short date so users don't have to mentally
 * convert "73h ago" into a calendar position.
 */
export function formatRelative(date?: Date | null): string {
  if (!date) return ""
  const real = new Date(date)
  const diffMs = Date.now() - real.getTime()
  const mins = Math.round(diffMs / 60000)
  if (mins < 1) return "just now"
  if (mins < 60) return `${mins}m ago`
  const hours = Math.round(mins / 60)
  if (hours < 48) return `${hours}h ago`
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(real)
}
