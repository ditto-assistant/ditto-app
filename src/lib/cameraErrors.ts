import { CameraErrorCode } from "@capacitor/camera"

export type CameraErrorReason =
  | "denied"
  | "not-found"
  | "in-use"
  | "cancelled"
  | "unknown"

export interface CameraErrorInfo {
  reason: CameraErrorReason
  title: string
  message: string
  canOpenSettings: boolean
}

interface ErrorLike {
  name?: string
  message?: string
  code?: string
}

const cancelledMessages = [
  "cancelled",
  "canceled",
  "user cancelled",
  "user canceled",
]

function getErrorLike(error: unknown): ErrorLike {
  if (error instanceof Error) {
    return {
      name: error.name,
      message: error.message,
      code: (error as Error & { code?: string }).code,
    }
  }

  if (typeof error === "object" && error !== null) {
    return error as ErrorLike
  }

  return {}
}

export function classifyCameraError(
  error: unknown,
  options: { isNative?: boolean } = {}
): CameraErrorInfo {
  const err = getErrorLike(error)
  const name = err.name ?? ""
  const code = err.code ?? ""
  const message = err.message ?? ""
  const lowerMessage = message.toLowerCase()
  const isNative = options.isNative === true

  if (
    code === CameraErrorCode.TakePhotoCancelled ||
    code === CameraErrorCode.ChooseMediaCancelled ||
    code === CameraErrorCode.RecordVideoCancelled ||
    cancelledMessages.some((needle) => lowerMessage.includes(needle))
  ) {
    return {
      reason: "cancelled",
      title: "Camera Cancelled",
      message: "Camera capture was cancelled.",
      canOpenSettings: false,
    }
  }

  if (
    name === "NotAllowedError" ||
    code === CameraErrorCode.CameraPermissionDenied ||
    code === CameraErrorCode.GalleryPermissionDenied
  ) {
    return {
      reason: "denied",
      title: "Camera Permission Needed",
      message: isNative
        ? "Camera access is disabled for Ditto. Open Settings to grant camera permission."
        : "Camera access denied. Please grant camera permissions in your browser settings.",
      canOpenSettings: isNative,
    }
  }

  if (name === "NotFoundError" || code === CameraErrorCode.NoCameraAvailable) {
    return {
      reason: "not-found",
      title: "Camera Not Found",
      message: "No camera found on this device.",
      canOpenSettings: false,
    }
  }

  if (name === "NotReadableError") {
    return {
      reason: "in-use",
      title: "Camera Unavailable",
      message: "Camera is in use by another application.",
      canOpenSettings: false,
    }
  }

  return {
    reason: "unknown",
    title: "Camera Error",
    message: "Failed to access camera. Please try again.",
    canOpenSettings: false,
  }
}

export class CameraCaptureError extends Error {
  readonly info: CameraErrorInfo
  readonly cause?: unknown

  constructor(info: CameraErrorInfo, cause?: unknown) {
    super(info.message)
    this.name = "CameraCaptureError"
    this.info = info
    this.cause = cause
  }
}
