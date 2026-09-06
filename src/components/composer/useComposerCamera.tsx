/**
 * The camera door of the shared attach control.
 *
 * "Camera" has to mean a camera on every device, not a file dialog wearing a
 * camera icon. Native apps go through Capacitor (permission prompt, system
 * capture); the web opens Ditto's own CameraModal, which is the same surface
 * Live mode uses. Either way the result comes back as a File, so a composer
 * stages a photo exactly like it stages a pasted one.
 */

import { createSignal, type JSX, Show } from "solid-js"
import { toast } from "sonner-solid"
import CameraModal from "@/components/modals/CameraModal"
import { msg, useT } from "@/i18n"
import { CameraCaptureError } from "@/lib/cameraErrors"
import { captureNativeCameraPhoto } from "@/lib/nativeCameraCapture"
import { openNativeAppSettings } from "@/lib/nativeAppSettings"
import { isNativePlatform } from "@/lib/platform"

export interface ComposerCamera {
  /** Opens the camera. Safe to call twice; the second call is ignored. */
  open: () => void
  /** Mount this once inside the composer. */
  surface: () => JSX.Element
}

/** Filename for a capture, so the recipient sees something meaningful. */
function capturedPhotoName(date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, "0")
  return `photo-${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate()
  )}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(
    date.getSeconds()
  )}.jpg`
}

/**
 * A data URL from the capture surface, as a File a send path can carry.
 *
 * Decoded directly rather than through `fetch(dataURL)`: the bytes are already
 * in hand, and routing them through the network stack only adds a way for this
 * to fail (and a request that CSP or a test environment may refuse).
 */
export function capturedPhotoFile(
  imageDataURL: string,
  name = capturedPhotoName()
): File {
  const comma = imageDataURL.indexOf(",")
  if (!imageDataURL.startsWith("data:") || comma < 0) {
    throw new Error("capturedPhotoFile: not a data URL")
  }
  const header = imageDataURL.slice(5, comma)
  const payload = imageDataURL.slice(comma + 1)
  const type = header.split(";")[0] || "image/jpeg"
  if (!header.includes("base64")) {
    return new File([decodeURIComponent(payload)], name, { type })
  }
  const binary = atob(payload)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }
  return new File([bytes], name, { type })
}

export function useComposerCamera(
  onPhoto: (file: File) => void
): ComposerCamera {
  const t = useT()
  const [webOpen, setWebOpen] = createSignal(false)
  const [capturing, setCapturing] = createSignal(false)

  const deliver = (imageDataURL: string): void => {
    try {
      onPhoto(capturedPhotoFile(imageDataURL))
    } catch {
      toast.error(t(msg("That photo could not be attached. Try again.")))
    }
  }

  const openNative = async (): Promise<void> => {
    if (capturing()) return
    setCapturing(true)
    try {
      const imageDataURL = await captureNativeCameraPhoto()
      if (imageDataURL) deliver(imageDataURL)
    } catch (error) {
      if (error instanceof CameraCaptureError) {
        toast.error(error.info.title, {
          description: error.info.message,
          ...(error.info.canOpenSettings
            ? {
                action: {
                  label: t(msg("Open Settings")),
                  onClick: () => {
                    void openNativeAppSettings()
                  },
                },
                duration: 10_000,
              }
            : {}),
        })
        return
      }
      toast.error(t(msg("Failed to access camera. Please try again.")))
    } finally {
      setCapturing(false)
    }
  }

  return {
    open: () => {
      if (isNativePlatform()) {
        void openNative()
        return
      }
      setWebOpen(true)
    },
    surface: () => (
      <Show when={webOpen()}>
        <CameraModal
          isOpen
          onClose={() => setWebOpen(false)}
          onCapture={(imageDataURL) => {
            setWebOpen(false)
            deliver(imageDataURL)
          }}
        />
      </Show>
    ),
  }
}
