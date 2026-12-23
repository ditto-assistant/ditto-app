import { track } from "@/lib/analytics"
import { APP_VERSION } from "@/lib/appVersion"
import type { ChannelEvent } from "@/types/desktopChannels"

export function discordBlocked(message: string) {
  return /"code"\s*:\s*40333\b|discord_blocked_40333|Cloudflare 40333/.test(
    message
  )
}

// Only product-defined labels cross the analytics boundary. Neither provider
// responses nor arbitrary IPC error codes are safe analytics properties.
function failureReason(message: string) {
  if (discordBlocked(message)) return "discord_blocked_40333"
  if (/HTTP 403|permission_denied/i.test(message)) return "permission_denied"
  if (/HTTP 401|authentication_failed/i.test(message))
    return "authentication_failed"
  if (/HTTP 429|rate_limited/i.test(message)) return "rate_limited"
  if (/captcha/i.test(message)) return "captcha_required"
  if (/cancelled/i.test(message)) return "cancelled"
  if (/expired|timeout|timed out/i.test(message)) return "expired_or_timeout"
  return "other"
}

// Desktop broadcasts account events to every window. Only the renderer
// that started the QR flow counts its terminal event.
let pendingQR = false

export function discordHealth(
  step: "qr" | "restore",
  verdict: "started" | "success" | "failed" | "disconnected",
  message = ""
) {
  if (step === "qr") {
    if (verdict !== "started" && !pendingQR) return
    pendingQR = verdict === "started"
  }
  const os = navigator.platform
  const reason = verdict === "failed" ? failureReason(message) : undefined
  track("discord_connection", {
    step,
    verdict,
    error_code: reason,
    platform: /^Mac/.test(os) ? "macos" : /^Win/.test(os) ? "windows" : "other",
    context: APP_VERSION,
  })
}

export function observeDiscordHealth(event: ChannelEvent) {
  if (event.service !== "discord") return
  if (event.event === "login.completed") discordHealth("qr", "success")
  if (event.event === "login.failed")
    discordHealth("qr", "failed", event.data?.message)
  if (event.event === "connection.restore_result") {
    const reason = event.data?.reason
    if (reason === "success" || reason === "disconnected")
      discordHealth("restore", reason)
    else if (reason) discordHealth("restore", "failed", reason)
  }
}
