import {
  Camera,
  CameraDirection,
  CameraErrorCode,
  EncodingType,
  type MediaResult,
} from "@capacitor/camera"
import { Capacitor } from "@capacitor/core"
import { CameraCaptureError, classifyCameraError } from "@/lib/cameraErrors"
import { isNativePlatform } from "@/lib/platform"

export const CAMERA_FACING_KEY = "ditto_camera_facing"

function getStoredCameraDirection(): CameraDirection {
  try {
    return localStorage.getItem(CAMERA_FACING_KEY) === "user"
      ? CameraDirection.Front
      : CameraDirection.Rear
  } catch {
    return CameraDirection.Rear
  }
}

function normalizeImageFormat(format: string | undefined): string {
  const normalized = format?.trim().toLowerCase()
  if (normalized === "jpg" || normalized === "jpeg") return "jpeg"
  if (normalized === "png") return "png"
  return "jpeg"
}

function dataUrlFromBase64(base64: string, format: string | undefined): string {
  return `data:image/${normalizeImageFormat(format)};base64,${base64}`
}

function fullResolutionImageSource(result: MediaResult): string {
  if (result.uri) {
    // Keep the photo file-backed while it is previewed and uploaded. Turning a
    // full-resolution image into base64 here duplicated it across native,
    // bridge, and JS memory (plus base64's ~33% expansion) on memory-constrained
    // iPhones. Capacitor's converted URL is fetchable by the existing uploader.
    return Capacitor.convertFileSrc(result.uri)
  }

  if (result.thumbnail) {
    return dataUrlFromBase64(result.thumbnail, result.metadata?.format)
  }

  throw new Error("Native camera did not return image data.")
}

async function ensureCameraPermission(): Promise<void> {
  const current = await Camera.checkPermissions()
  if (current.camera === "granted") return

  if (
    current.camera === "prompt" ||
    current.camera === "prompt-with-rationale"
  ) {
    const requested = await Camera.requestPermissions({
      permissions: ["camera"],
    })
    if (requested.camera === "granted") return
  }

  const info = classifyCameraError(
    {
      code: CameraErrorCode.CameraPermissionDenied,
      message: "Camera permission denied",
    },
    { isNative: true }
  )
  throw new CameraCaptureError(info)
}

export async function captureNativeCameraPhoto(): Promise<string | null> {
  if (!isNativePlatform()) return null

  try {
    await ensureCameraPermission()

    const result = await Camera.takePhoto({
      quality: 90,
      targetWidth: 1920,
      targetHeight: 1080,
      correctOrientation: true,
      encodingType: EncodingType.JPEG,
      saveToGallery: false,
      cameraDirection: getStoredCameraDirection(),
      editable: "no",
      presentationStyle: "fullscreen",
      includeMetadata: true,
    })

    return fullResolutionImageSource(result)
  } catch (error) {
    if (error instanceof CameraCaptureError) throw error

    const info = classifyCameraError(error, { isNative: true })
    if (info.reason === "cancelled") return null
    throw new CameraCaptureError(info, error)
  }
}
