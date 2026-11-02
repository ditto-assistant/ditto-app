import { CameraErrorCode } from "@capacitor/camera"
import { describe, expect, it } from "vitest"
import { CameraCaptureError, classifyCameraError } from "./cameraErrors"

describe("classifyCameraError", () => {
  it("classifies browser permission denial", () => {
    const info = classifyCameraError(
      new DOMException("Permission denied", "NotAllowedError")
    )

    expect(info.reason).toBe("denied")
    expect(info.canOpenSettings).toBe(false)
    expect(info.message).toContain("browser settings")
  })

  it("classifies native camera permission denial with settings recovery", () => {
    const info = classifyCameraError(
      {
        code: CameraErrorCode.CameraPermissionDenied,
        message: "Couldn't access camera",
      },
      { isNative: true }
    )

    expect(info.reason).toBe("denied")
    expect(info.canOpenSettings).toBe(true)
    expect(info.message).toContain("Open Settings")
  })

  it("classifies missing and busy cameras", () => {
    expect(
      classifyCameraError(new DOMException("", "NotFoundError")).reason
    ).toBe("not-found")
    expect(
      classifyCameraError(new DOMException("", "NotReadableError")).reason
    ).toBe("in-use")
  })

  it("classifies native camera cancellation", () => {
    const info = classifyCameraError({
      code: CameraErrorCode.TakePhotoCancelled,
      message: "User cancelled",
    })

    expect(info.reason).toBe("cancelled")
    expect(info.canOpenSettings).toBe(false)
  })
})

describe("CameraCaptureError", () => {
  it("keeps the classified error info", () => {
    const info = classifyCameraError(
      { code: CameraErrorCode.CameraPermissionDenied },
      { isNative: true }
    )
    const error = new CameraCaptureError(info, new Error("source"))

    expect(error.message).toBe(info.message)
    expect(error.info).toBe(info)
    expect(error.cause).toBeInstanceOf(Error)
  })
})
