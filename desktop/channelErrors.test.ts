import { describe, expect, it } from "vitest"
import { classifyChannelError } from "./channelErrors"

describe("classifyChannelError", () => {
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

  it("classifies Google Messages sidecar, vault, and pairing errors safely", () => {
    expect(
      classifyChannelError(
        new Error("checksum_mismatch: /Users/me/secret/file")
      )
    ).toEqual({
      code: "sidecar_checksum_mismatch",
      message:
        "The downloaded Google Messages bridge failed integrity verification and was discarded. Try again.",
    })
    expect(
      classifyChannelError(
        new Error(
          "unpinned_release: binary is not pinned with a verified SHA-256"
        )
      )
    ).toEqual({
      code: "sidecar_unpinned_release",
      message:
        "This Ditto Desktop build does not yet include verified checksums for the Google Messages bridge release.",
    })
    expect(
      classifyChannelError(
        new Error(
          "Untrusted Google Messages bridge download URL: https://evil.example/x"
        )
      )
    ).toEqual({
      code: "sidecar_untrusted_url",
      message:
        "Blocked an untrusted download location for the Google Messages bridge.",
    })
    expect(
      classifyChannelError(
        new Error("OS keychain encryption is unavailable on this host")
      )
    ).toEqual({
      code: "local_vault_unavailable",
      message:
        "OS keychain encryption is unavailable, so Ditto cannot store your Google Messages session securely on this computer.",
    })
    expect(classifyChannelError(new Error("Google sign-in timed out"))).toEqual(
      {
        code: "google_messages_sign_in_timeout",
        message: "Google sign-in timed out. Try signing in again.",
      }
    )
  })
})
