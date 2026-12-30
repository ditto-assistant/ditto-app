// Older sidecars included network-switching advice. Keep only the wait time.
export function discordPause(detail: string): string {
  const wait = /retry after (~?\d+[hms])\b/i.exec(detail)?.[1]
  return wait
    ? `Discord requests paused (retry after ${wait}). Do not retry automatically.`
    : "Discord requests paused. Wait before trying again. Do not retry automatically."
}

export function discordBlocked(detail: string): boolean {
  return /"code"\s*:\s*40333\b|discord_blocked_40333|Cloudflare 40333/.test(
    detail
  )
}

// Never repeats the provider response. The result can be passed in again.
export function discordBlock(detail: string): string {
  if (!/Discord blocked this sign-in/i.test(detail))
    return "Discord blocked this request (Cloudflare 40333). Wait before trying again. You can still check your account in the Discord app."
  const wait = /(?:retry after ~?|again in )(\d+) ?(?:m\b|minute)/i.exec(
    detail
  )?.[1]
  const when = wait
    ? `in ${wait} ${wait === "1" ? "minute" : "minutes"}`
    : "later"
  return `Discord blocked this sign-in, so your account isn’t connected. Scanning a new QR code now won’t help. You can try again ${when}, but Discord may block it again. (Cloudflare 40333)`
}
