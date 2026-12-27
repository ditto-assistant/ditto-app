import { describe, expect, it, vi } from "vitest"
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

  it.each(["NotAllowedError", "SecurityError"])(
    "uses app settings guidance for Desktop %s without a mobile action",
    (name) => {
      expect(
        classifyMicrophoneError(new DOMException("Denied", name), {
          isDesktop: true,
        })
      ).toMatchObject({
        reason: "denied",
        canOpenSettings: false,
        message:
          "Microphone access is disabled for Ditto. Enable it in your system settings, then try again.",
      })
    }
  )

  it("translates Desktop recovery instructions", () => {
    const t = vi.fn(() => "Translated system settings guidance")
    const result = classifyMicrophoneError(
      new DOMException("Denied", "NotAllowedError"),
      { isDesktop: true, t }
    )
    expect(result.message).toBe("Translated system settings guidance")
    expect(t).toHaveBeenCalledWith(
      "Microphone access is disabled for Ditto. Enable it in your system settings, then try again."
    )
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
