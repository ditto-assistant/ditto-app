import { describe, expect, it } from "vitest"
import { classifyMicrophoneError } from "./microphoneErrors"

describe("classifyMicrophoneError", () => {
  it("offers native Settings recovery after microphone denial", () => {
    const error = new DOMException("Permission denied", "NotAllowedError")

    expect(classifyMicrophoneError(error, { isNative: true })).toEqual({
      reason: "denied",
      title: "Microphone Permission Needed",
      message:
        "Microphone access is disabled for Ditto. Open Settings to grant microphone permission.",
      canOpenSettings: true,
    })
  })

  it("keeps browser-specific guidance outside native apps", () => {
    const error = new DOMException("Permission denied", "NotAllowedError")

    expect(classifyMicrophoneError(error)).toMatchObject({
      reason: "denied",
      canOpenSettings: false,
      message: expect.stringContaining("browser settings"),
    })
  })

  it("distinguishes missing and busy microphones from permission denial", () => {
    expect(
      classifyMicrophoneError(new DOMException("Missing", "NotFoundError"))
    ).toMatchObject({ reason: "not-found", canOpenSettings: false })
    expect(
      classifyMicrophoneError(new DOMException("Busy", "NotReadableError"))
    ).toMatchObject({ reason: "in-use", canOpenSettings: false })
  })
})
