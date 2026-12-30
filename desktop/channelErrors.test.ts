import { describe, expect, it } from "vitest"
import { classifyChannelError } from "./channelErrors"
import { discordBlock } from "./discordPause"
import { GoogleMessagesSidecarError } from "./googleMessagesSidecar"

describe("classifyChannelError", () => {
  it("distinguishes Discord blocks from channel permission errors", () => {
    const result = classifyChannelError(
      new Error('HTTP 403 {"code":40333,"message":"PRIVATE"}')
    )
    expect(result.code).toBe("discord_blocked_40333")
    expect(result.message).not.toContain("PRIVATE")
    expect(classifyChannelError(new Error("HTTP 403 Forbidden")).code).toBe(
      "permission_denied"
    )
  })

  it("says a blocked sign-in did not connect and how long to wait", () => {
    const { code, message } = classifyChannelError(
      new Error(
        "Discord blocked this sign-in (Cloudflare 40333, retry after ~15m)."
      )
    )
    expect(code).toBe("discord_blocked_40333")
    expect(message).toContain("your account isn’t connected")
    expect(message).toContain("try again in 15 minutes")
    // The app formats the message once more before it shows it.
    expect(discordBlock(message ?? "")).toBe(message)
  })

  it("shows safe phone recovery instructions without exposing arbitrary provider text", () => {
    const safe = "Pairing expired. Sign in again."
    expect(
      classifyChannelError(
        new GoogleMessagesSidecarError("pairing_failed", safe)
      )
    ).toEqual({
      code: "google_messages_pairing_failed",
      message: safe,
    })
    expect(
      classifyChannelError(
        new GoogleMessagesSidecarError("pairing_failed", "sensitive details")
      )
    ).toEqual({
      code: "local-operation-failed",
    })
  })

  it("classifies attachment download timeout and stall messages", () => {
    expect(
      classifyChannelError(new Error("Attachment download timed out."))
    ).toEqual({
      code: "attachment_download_timeout",
      message: "The attachment download timed out. Try again.",
    })
    expect(
      classifyChannelError(new Error("Attachment download stalled."))
    ).toEqual({
      code: "attachment_download_timeout",
      message: "The attachment download timed out. Try again.",
    })
  })

  it("does not classify unrelated aborts as attachment download timeouts", () => {
    expect(
      classifyChannelError(new Error("The operation was aborted"))
    ).toEqual({
      code: "local-operation-failed",
    })
  })

  it("classifies Discord 401 unauthorized errors as actionable session expiration", () => {
    expect(
      classifyChannelError(
        new Error(
          'load Discord identity: HTTP 401 Unauthorized, {"message": "401: Unauthorized", "code": 0}'
        )
      )
    ).toEqual({
      code: "authentication_failed",
      message:
        "Your Discord session expired or was signed out. Scan a QR code to reconnect.",
    })
  })

  it("classifies Discord Cloudflare 429 / 1015 rate-limit and CAPTCHA errors cleanly", () => {
    expect(
      classifyChannelError(
        new Error(
          "Discord is temporarily rate-limiting this network (HTTP 429 / Cloudflare 1015 (retry after ~23h))."
        )
      )
    ).toEqual({
      code: "rate_limited",
      message:
        "Discord requests paused (retry after ~23h). Do not retry automatically.",
    })
    const coded = Object.assign(new Error("raw"), { code: "rate_limited" })
    expect(classifyChannelError(coded).code).toBe("rate_limited")
    expect(
      classifyChannelError(
        new Error(
          'exchange remote-auth ticket: HTTP 400 Bad Request, {"captcha_key":["captcha-required"]}'
        )
      )
    ).toEqual({
      code: "captcha_required",
      message:
        "Discord asked for a CAPTCHA to finish QR sign-in. Sign in on discord.com in your browser on this network, then retry QR sign-in.",
    })
  })

  it("classifies real GoogleMessagesSidecarError instances and vault/pairing errors safely", () => {
    expect(
      classifyChannelError(
        new GoogleMessagesSidecarError(
          "checksum_mismatch",
          "Google Messages bridge failed SHA-256 verification and was discarded."
        )
      )
    ).toEqual({
      code: "sidecar_checksum_mismatch",
      message:
        "The downloaded Google Messages bridge failed integrity verification and was discarded. Try again.",
    })
    expect(
      classifyChannelError(
        new GoogleMessagesSidecarError(
          "unpinned_release",
          "Google Messages local bridge release checksum is not pinned yet for darwin-arm64."
        )
      )
    ).toEqual({
      code: "sidecar_unpinned_release",
      message:
        "This Ditto Desktop build does not yet include verified checksums for the Google Messages bridge release.",
    })
    expect(
      classifyChannelError(
        new GoogleMessagesSidecarError(
          "untrusted_url",
          "Refused untrusted Google Messages bridge download host: evil.example"
        )
      )
    ).toEqual({
      code: "sidecar_untrusted_url",
      message:
        "Blocked an untrusted download location for the Google Messages bridge.",
    })
    expect(
      classifyChannelError(
        new GoogleMessagesSidecarError(
          "size_limit_exceeded",
          "Google Messages bridge download exceeded the safety size limit."
        )
      )
    ).toEqual({
      code: "sidecar_size_limit_exceeded",
      message:
        "The Google Messages bridge download exceeded the safety size limit.",
    })
    expect(
      classifyChannelError(
        new GoogleMessagesSidecarError(
          "start_failed",
          "Google Messages bridge failed to become healthy."
        )
      )
    ).toEqual({
      code: "google_messages_bridge_unavailable",
      message:
        "Could not start or reach the local Google Messages bridge. Try again.",
    })
    expect(
      classifyChannelError(
        new Error("Local Google Messages bridge request timed out.")
      )
    ).toEqual({
      code: "google_messages_bridge_unavailable",
      message:
        "Could not start or reach the local Google Messages bridge. Try again.",
    })
    expect(
      classifyChannelError(
        new GoogleMessagesSidecarError(
          "download_failed",
          "Google Messages bridge download timed out."
        )
      )
    ).toEqual({
      code: "sidecar_download_failed",
      message:
        "Could not download the Google Messages bridge. Check your connection and try again.",
    })
    expect(
      classifyChannelError(
        new GoogleMessagesSidecarError(
          "download_failed",
          "Google Messages bridge download returned HTTP 403."
        )
      )
    ).toEqual({
      code: "sidecar_download_failed",
      message:
        "Could not download the Google Messages bridge. Check your connection and try again.",
    })
    expect(
      classifyChannelError(
        new GoogleMessagesSidecarError(
          "request_failed",
          "Google Messages bridge returned HTTP 403."
        )
      )
    ).toEqual({
      code: "local-operation-failed",
    })
    expect(
      classifyChannelError(
        new GoogleMessagesSidecarError(
          "request_failed",
          "Google Messages bridge returned HTTP 413."
        )
      )
    ).toEqual({
      code: "local-operation-failed",
    })
    expect(
      classifyChannelError(
        new Error("OS keychain encryption is unavailable on this host")
      )
    ).toEqual({
      code: "local_vault_unavailable",
      message:
        "OS keychain encryption is unavailable, so Ditto cannot securely store local channel credentials on this computer.",
    })
    expect(classifyChannelError(new Error("Google sign-in timed out"))).toEqual(
      {
        code: "google_messages_sign_in_timeout",
        message: "Google sign-in timed out. Try signing in again.",
      }
    )
  })
})
