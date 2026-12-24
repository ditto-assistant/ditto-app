import { msg, type TranslateFn } from "@/i18n"

const DESKTOP_MICROPHONE_DENIED = msg(
  "Microphone access is disabled for Ditto. Enable it in your system settings, then try again."
)

export type MicrophoneErrorReason =
  | "denied"
  | "not-found"
  | "in-use"
  | "unknown"

export interface MicrophoneErrorInfo {
  reason: MicrophoneErrorReason
  title: string
  message: string
  canOpenSettings: boolean
}

interface MicrophoneErrorContext {
  isNative?: boolean
  isDesktop?: boolean
  t?: TranslateFn
}

function errorName(error: unknown): string | undefined {
  if (error instanceof DOMException || error instanceof Error) {
    return error.name
  }

  if (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    typeof error.name === "string"
  ) {
    return error.name
  }

  return undefined
}

export function classifyMicrophoneError(
  error: unknown,
  context: MicrophoneErrorContext = {}
): MicrophoneErrorInfo {
  const name = errorName(error)

  if (name === "NotAllowedError" || name === "SecurityError") {
    const isNative = context.isNative === true
    return {
      reason: "denied",
      title: "Microphone Permission Needed",
      message: isNative
        ? "Microphone access is disabled for Ditto. Open Settings to grant microphone permission."
        : context.isDesktop
          ? (context.t?.(DESKTOP_MICROPHONE_DENIED) ??
            DESKTOP_MICROPHONE_DENIED)
          : "Microphone access denied. Please grant microphone permission in your browser settings.",
      canOpenSettings: isNative,
    }
  }

  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return {
      reason: "not-found",
      title: "Microphone Not Found",
      message:
        "No microphone found. Please connect a microphone and try again.",
      canOpenSettings: false,
    }
  }

  if (name === "NotReadableError" || name === "TrackStartError") {
    return {
      reason: "in-use",
      title: "Microphone Unavailable",
      message:
        "Microphone is unavailable or already in use by another application.",
      canOpenSettings: false,
    }
  }

  return {
    reason: "unknown",
    title: "Unable to Start Recording",
    message: "Failed to start recording. Please try again.",
    canOpenSettings: false,
  }
}
