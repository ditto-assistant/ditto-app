/** Only raw Ditto recovery material is accepted. Never follow a scanned URL. */
export function parseRecoveryScan(value: string): string | null {
  const trimmed = value.trim()
  return /^ditto_rec_[0-9a-f]{64}$/.test(trimmed) ? trimmed : null
}
