/**
 * Maps local channel runtime errors to safe, user-actionable messages for IPC.
 * Raw messages may carry local paths, account IDs, or transport diagnostics and
 * are never forwarded verbatim across the preload boundary.
 */
export function classifyChannelError(error: unknown): {
  code: string
  message?: string
} {
  const raw = error instanceof Error ? error.message : String(error ?? "")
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
  if (/HTTP 413|Request Entity Too Large|payload_too_large/i.test(raw)) {
    return {
      code: "payload_too_large",
      message:
        "Discord rejected this file because it exceeds the server's upload size limit.",
    }
  }
  if (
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
  return { code: "local-operation-failed" }
}
