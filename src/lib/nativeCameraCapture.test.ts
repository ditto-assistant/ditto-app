import { beforeEach, describe, expect, it, vi } from "vitest"
import { CameraCaptureError } from "./cameraErrors"

const mocks = vi.hoisted(() => ({
  isNative: true,
  checkPermissions: vi.fn(),
  requestPermissions: vi.fn(),
  takePhoto: vi.fn(),
  readFile: vi.fn(),
}))

vi.mock("@capacitor/camera", () => ({
  Camera: {
    checkPermissions: mocks.checkPermissions,
    requestPermissions: mocks.requestPermissions,
    takePhoto: mocks.takePhoto,
  },
  CameraDirection: {
    Rear: "REAR",
    Front: "FRONT",
  },
  CameraErrorCode: {
    CameraPermissionDenied: "OS-PLUG-CAMR-0003",
    GalleryPermissionDenied: "OS-PLUG-CAMR-0005",
    NoCameraAvailable: "OS-PLUG-CAMR-0007",
    TakePhotoCancelled: "OS-PLUG-CAMR-0006",
    TakePhotoFailed: "OS-PLUG-CAMR-0010",
    TakePhotoInvalidArguments: "OS-PLUG-CAMR-0014",
    InvalidImageData: "OS-PLUG-CAMR-0008",
    EditPhotoFailed: "OS-PLUG-CAMR-0009",
    EditPhotoCancelled: "OS-PLUG-CAMR-0013",
    EditPhotoEmptyUri: "OS-PLUG-CAMR-0024",
    ImageNotFound: "OS-PLUG-CAMR-0011",
    ProcessImageFailed: "OS-PLUG-CAMR-0012",
    ChooseMediaFailed: "OS-PLUG-CAMR-0018",
    ChooseMediaCancelled: "OS-PLUG-CAMR-0020",
    MediaPathError: "OS-PLUG-CAMR-0021",
    FetchImageFromUriFailed: "OS-PLUG-CAMR-0028",
    RecordVideoFailed: "OS-PLUG-CAMR-0016",
    RecordVideoCancelled: "OS-PLUG-CAMR-0017",
  },
  EncodingType: {
    JPEG: 0,
    PNG: 1,
  },
}))

vi.mock("@capacitor/filesystem", () => ({
  Filesystem: {
    readFile: mocks.readFile,
  },
}))

vi.mock("@/lib/platform", () => ({
  isNativePlatform: () => mocks.isNative,
}))

describe("captureNativeCameraPhoto", () => {
  beforeEach(() => {
    vi.resetModules()
    localStorage.clear()
    mocks.isNative = true
    mocks.checkPermissions.mockReset()
    mocks.checkPermissions.mockResolvedValue({
      camera: "granted",
      photos: "prompt",
    })
    mocks.requestPermissions.mockReset()
    mocks.takePhoto.mockReset()
    mocks.readFile.mockReset()
  })

  it("does nothing outside native platforms", async () => {
    mocks.isNative = false
    const { captureNativeCameraPhoto } = await import("./nativeCameraCapture")

    await expect(captureNativeCameraPhoto()).resolves.toBeNull()
    expect(mocks.takePhoto).not.toHaveBeenCalled()
  })

  it("captures a rear camera photo and returns a data URL", async () => {
    mocks.takePhoto.mockResolvedValue({
      uri: "file:///tmp/photo.jpg",
      saved: false,
      metadata: { format: "jpg" },
    })
    mocks.readFile.mockResolvedValue({ data: "base64-photo" })
    const { captureNativeCameraPhoto } = await import("./nativeCameraCapture")

    await expect(captureNativeCameraPhoto()).resolves.toBe(
      "data:image/jpeg;base64,base64-photo"
    )
    expect(mocks.takePhoto).toHaveBeenCalledWith(
      expect.objectContaining({
        cameraDirection: "REAR",
        saveToGallery: false,
        targetWidth: 1920,
        targetHeight: 1080,
      })
    )
    expect(mocks.readFile).toHaveBeenCalledWith({
      path: "file:///tmp/photo.jpg",
    })
    expect(mocks.requestPermissions).not.toHaveBeenCalled()
  })

  it("requests undetermined camera permission before capture", async () => {
    mocks.checkPermissions.mockResolvedValue({
      camera: "prompt",
      photos: "prompt",
    })
    mocks.requestPermissions.mockResolvedValue({
      camera: "granted",
      photos: "prompt",
    })
    mocks.takePhoto.mockResolvedValue({
      thumbnail: "thumb-base64",
      saved: false,
      metadata: { format: "jpeg" },
    })
    const { captureNativeCameraPhoto } = await import("./nativeCameraCapture")

    await expect(captureNativeCameraPhoto()).resolves.toContain("thumb-base64")
    expect(mocks.requestPermissions).toHaveBeenCalledWith({
      permissions: ["camera"],
    })
    expect(mocks.takePhoto).toHaveBeenCalledOnce()
  })

  it("does not open the camera when permission was previously denied", async () => {
    mocks.checkPermissions.mockResolvedValue({
      camera: "denied",
      photos: "prompt",
    })
    const { captureNativeCameraPhoto } = await import("./nativeCameraCapture")

    await expect(captureNativeCameraPhoto()).rejects.toMatchObject({
      info: expect.objectContaining({
        reason: "denied",
        canOpenSettings: true,
      }),
    } satisfies Partial<CameraCaptureError>)
    expect(mocks.requestPermissions).not.toHaveBeenCalled()
    expect(mocks.takePhoto).not.toHaveBeenCalled()
  })

  it("does not open the camera when the first permission request is denied", async () => {
    mocks.checkPermissions.mockResolvedValue({
      camera: "prompt",
      photos: "prompt",
    })
    mocks.requestPermissions.mockResolvedValue({
      camera: "denied",
      photos: "prompt",
    })
    const { captureNativeCameraPhoto } = await import("./nativeCameraCapture")

    await expect(captureNativeCameraPhoto()).rejects.toMatchObject({
      info: expect.objectContaining({
        reason: "denied",
        canOpenSettings: true,
      }),
    } satisfies Partial<CameraCaptureError>)
    expect(mocks.takePhoto).not.toHaveBeenCalled()
  })

  it("uses the stored front camera preference", async () => {
    localStorage.setItem("ditto_camera_facing", "user")
    mocks.takePhoto.mockResolvedValue({
      uri: "file:///tmp/photo.jpg",
      saved: false,
      metadata: { format: "jpeg" },
    })
    mocks.readFile.mockResolvedValue({ data: "base64-photo" })
    const { captureNativeCameraPhoto } = await import("./nativeCameraCapture")

    await captureNativeCameraPhoto()

    expect(mocks.takePhoto).toHaveBeenCalledWith(
      expect.objectContaining({ cameraDirection: "FRONT" })
    )
  })

  it("falls back to the thumbnail when no native file URI is available", async () => {
    mocks.takePhoto.mockResolvedValue({
      thumbnail: "thumb-base64",
      saved: false,
      metadata: { format: "png" },
    })
    const { captureNativeCameraPhoto } = await import("./nativeCameraCapture")

    await expect(captureNativeCameraPhoto()).resolves.toBe(
      "data:image/png;base64,thumb-base64"
    )
    expect(mocks.readFile).not.toHaveBeenCalled()
  })

  it("falls back to the thumbnail when native file read fails", async () => {
    mocks.takePhoto.mockResolvedValue({
      uri: "file:///tmp/photo.jpg",
      thumbnail: "thumb-base64",
      saved: false,
      metadata: { format: "jpeg" },
    })
    mocks.readFile.mockRejectedValue(new Error("read failed"))
    const { captureNativeCameraPhoto } = await import("./nativeCameraCapture")

    await expect(captureNativeCameraPhoto()).resolves.toBe(
      "data:image/jpeg;base64,thumb-base64"
    )
  })

  it("returns null when the user cancels native capture", async () => {
    mocks.takePhoto.mockRejectedValue({
      code: "OS-PLUG-CAMR-0006",
      message: "User cancelled",
    })
    const { captureNativeCameraPhoto } = await import("./nativeCameraCapture")

    await expect(captureNativeCameraPhoto()).resolves.toBeNull()
  })

  it("throws classified errors for denied native camera permission", async () => {
    mocks.takePhoto.mockRejectedValue({
      code: "OS-PLUG-CAMR-0003",
      message: "Permission denied",
    })
    const { captureNativeCameraPhoto } = await import("./nativeCameraCapture")

    await expect(captureNativeCameraPhoto()).rejects.toMatchObject({
      info: expect.objectContaining({
        reason: "denied",
        canOpenSettings: true,
      }),
    } satisfies Partial<CameraCaptureError>)
  })
})
