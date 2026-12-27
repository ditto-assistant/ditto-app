// Older sidecars included network-switching advice. Keep only the wait time.
export function discordPause(detail: string): string {
  const wait = /retry after (~?\d+[hms])\b/i.exec(detail)?.[1]
  return wait
    ? `Discord requests paused (retry after ${wait}). Do not retry automatically.`
    : "Discord requests paused. Wait before trying again. Do not retry automatically."
}
