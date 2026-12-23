import { isGooglePairingHint } from "./googleMessagesPairing"

/**
 * Maps local channel runtime errors to safe, user-actionable messages for IPC.
 * Raw messages may carry local paths, account IDs, or transport diagnostics and
 * are never forwarded verbatim across the preload boundary.
 */
export function classifyChannelError(error: unknown): {
  code: string
  message?: string
} {
  const errorCode =
    error &&
    typeof error === "object" &&
    "code" in error &&
    typeof (error as { code?: unknown }).code === "string"
      ? (error as { code: string }).code
      : ""
  const raw = error instanceof Error ? error.message : String(error ?? "")
  if (errorCode === "pairing_failed" && isGooglePairingHint(raw)) {
    return { code: "google_messages_pairing_failed", message: raw }
  }
  if (errorCode === "connector-not-shared") {
    // Machine-level connectors: the message names only the chat app.
    return {
      code: "connector-not-shared",
      message: raw.slice(0, 200),
    }
  }
  if (/at most \d+ attachments/i.test(raw)) {
    return {
      code: "too_many_attachments",
      message: "Discord messages support at most 10 attachments.",
    }
  }
  if (/25 MB local safety limit/i.test(raw)) {
    return {
      code: "attachment_too_large",
      message: "An attachment exceeds the 25 MB upload limit.",
    }
  }
  if (/100 MB local safety limit/i.test(raw)) {
    return {
      code: "total_upload_too_large",
      message: "Attachments exceed the 100 MB total upload limit.",
    }
  }
  if (/100 MB download safety limit/i.test(raw)) {
    return {
      code: "attachment_too_large",
      message: "This attachment exceeds the 100 MB download limit.",
    }
  }
  if (/Attachment expired or unavailable/i.test(raw)) {
    return {
      code: "attachment_unavailable",
      message: "This attachment expired or is no longer available.",
    }
  }
  if (/"code"\s*:\s*40333\b/.test(raw)) {
    return {
      code: "discord_blocked_40333",
      message:
        "Discord blocked this request (Cloudflare 40333). Wait before trying again.",
    }
  }
  const isSidecarHttpError =
    errorCode === "download_failed" || errorCode === "request_failed"
  if (
    !isSidecarHttpError &&
    /HTTP 413|Request Entity Too Large|payload_too_large/i.test(raw)
  ) {
    return {
      code: "payload_too_large",
      message:
        "Discord rejected this file because it exceeds the server's upload size limit.",
    }
  }
  if (
    !isSidecarHttpError &&
    /HTTP 403|Missing Permissions|permission_denied|Cannot send messages/i.test(
      raw
    )
  ) {
    return {
      code: "permission_denied",
      message:
        "You don't have permission to send messages or files in this Discord channel.",
    }
  }
  if (
    errorCode === "authentication_failed" ||
    (!isSidecarHttpError &&
      /HTTP 401|401:\s*Unauthorized|authentication_failed/i.test(raw))
  ) {
    return {
      code: "authentication_failed",
      message:
        "Your Discord session expired or was signed out. Scan a QR code to reconnect.",
    }
  }
  if (
    errorCode === "rate_limited" ||
    (!isSidecarHttpError &&
      /HTTP 429|Cloudflare 1015|error code:\s*1015|rate-limiting this network/i.test(
        raw
      ))
  ) {
    return {
      code: "rate_limited",
      message:
        "Discord is temporarily rate-limiting this network (HTTP 429). Wait or switch this computer to a different network (for example, a mobile hotspot or VPN — and keep your phone off the same Wi-Fi) and try again.",
    }
  }
  if (
    errorCode === "captcha_required" ||
    (!isSidecarHttpError &&
      /captcha[_ -]?required|CAPTCHA to finish QR sign-in/i.test(raw))
  ) {
    return {
      code: "captcha_required",
      message:
        "Discord asked for a CAPTCHA to finish QR sign-in. Sign in on discord.com in your browser on this network, then retry QR sign-in.",
    }
  }
  if (
    /no default account|specify accountId explicitly|account_required/i.test(
      raw
    )
  ) {
    return {
      code: "account_required",
      message: "Choose a specific Discord account before acting.",
    }
  }
  if (
    /account changed|account\b[^\n]*not connected|account_not_found|Refresh this local account/i.test(
      raw
    )
  ) {
    return {
      code: "account_not_found",
      message:
        "This local account changed or is not connected. Refresh and try again.",
    }
  }
  if (/Delivery is uncertain/i.test(raw)) {
    return {
      code: "uncertain_delivery",
      message:
        "Delivery is uncertain. Check the latest messages before retrying.",
    }
  }
  if (/A different message needs a new send intent/i.test(raw)) {
    return {
      code: "different_send_intent",
      message: "A different message needs a new send intent.",
    }
  }
  if (/Attachment download (?:timed out|stalled)\./i.test(raw)) {
    return {
      code: "attachment_download_timeout",
      message: "The attachment download timed out. Try again.",
    }
  }
  if (
    errorCode === "checksum_mismatch" ||
    /checksum_mismatch|integrity check|failed SHA-256 verification/i.test(raw)
  ) {
    return {
      code: "sidecar_checksum_mismatch",
      message:
        "The downloaded Google Messages bridge failed integrity verification and was discarded. Try again.",
    }
  }
  if (
    errorCode === "unpinned_release" ||
    /unpinned_release|not pinned with a verified SHA-256|checksum is not pinned yet/i.test(
      raw
    )
  ) {
    return {
      code: "sidecar_unpinned_release",
      message:
        "This Ditto Desktop build does not yet include verified checksums for the Google Messages bridge release.",
    }
  }
  if (
    errorCode === "untrusted_url" ||
    /untrusted_url|Untrusted Google Messages bridge download URL|Refused untrusted Google Messages bridge/i.test(
      raw
    )
  ) {
    return {
      code: "sidecar_untrusted_url",
      message:
        "Blocked an untrusted download location for the Google Messages bridge.",
    }
  }
  if (
    errorCode === "unsupported_platform" ||
    /unsupported_platform|Google Messages bridge.*not available for [a-z0-9]+\/[a-z0-9]+|No Google Messages bridge binary is defined for/i.test(
      raw
    )
  ) {
    return {
      code: "sidecar_unsupported_platform",
      message:
        "The local Google Messages bridge is not available for this platform.",
    }
  }
  if (
    errorCode === "size_limit_exceeded" ||
    /size_limit_exceeded|exceeded the (?:maximum download|safety) size/i.test(
      raw
    )
  ) {
    return {
      code: "sidecar_size_limit_exceeded",
      message:
        "The Google Messages bridge download exceeded the safety size limit.",
    }
  }
  if (
    errorCode === "download_failed" &&
    !/Sidecar storage path is not a regular directory|Could not prepare cached Google Messages bridge binary/i.test(
      raw
    )
  ) {
    return {
      code: "sidecar_download_failed",
      message:
        "Could not download the Google Messages bridge. Check your connection and try again.",
    }
  }
  if (/keychain encryption is unavailable/i.test(raw)) {
    return {
      code: "local_vault_unavailable",
      message:
        "OS keychain encryption is unavailable, so Ditto cannot securely store local channel credentials on this computer.",
    }
  }
  if (/Google sign-in timed out/i.test(raw)) {
    return {
      code: "google_messages_sign_in_timeout",
      message: "Google sign-in timed out. Try signing in again.",
    }
  }
  if (/pairing was rejected or expired|pairing expired/i.test(raw)) {
    return {
      code: "google_messages_pairing_expired",
      message: "Google Messages pairing expired or was rejected. Try again.",
    }
  }
  if (
    errorCode === "start_failed" ||
    /Could not reach the local Google Messages bridge|Could not start local Google Messages bridge|failed to become healthy|Local Google Messages bridge request timed out|did not start|health check timed out/i.test(
      raw
    )
  ) {
    return {
      code: "google_messages_bridge_unavailable",
      message:
        "Could not start or reach the local Google Messages bridge. Try again.",
    }
  }
  return { code: "local-operation-failed" }
}
