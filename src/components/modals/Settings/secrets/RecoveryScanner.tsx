import { createEffect, createSignal, onCleanup, Show } from "solid-js"
import { Button } from "@/components/ui/button"
import { msg, T, useT } from "@/i18n"
import { isDesktopApp } from "@/lib/platform"
import {
  decodeRecoveryPixels,
  recoveryFrame,
  scanRecoveryImage,
} from "@/lib/vaultRecoveryScanner"

/** Scan locally, then fill the existing form. Recovery still needs confirmation. */
export default function RecoveryScanner(props: {
  onScan: (code: string) => void
  disabled?: boolean
  /** Status line after a successful scan; defaults to the passphrase-reset copy. */
  scannedMessage?: string
}) {
  const t = useT()
  const [scanning, setScanning] = createSignal(false)
  const [loading, setLoading] = createSignal(false)
  const [status, setStatus] = createSignal("")
  let video: HTMLVideoElement | undefined
  let stream: MediaStream | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let generation = 0
  let fileInput: HTMLInputElement | undefined
  let pdfInput: HTMLInputElement | undefined
  let importController: AbortController | undefined
  const stop = () => {
    generation++
    importController?.abort()
    importController = undefined
    clearTimeout(timer)
    stream?.getTracks().forEach((track) => track.stop())
    stream = undefined
    if (video) video.srcObject = null
    setScanning(false)
    setLoading(false)
  }
  const finish = (code: string) => {
    stop()
    setStatus(
      props.scannedMessage ??
        t(
          msg(
            "Recovery code added. Choose and confirm your new passphrase to continue."
          )
        )
    )
    props.onScan(code)
  }
  onCleanup(stop)
  createEffect(
    () => props.disabled,
    (disabled) => {
      if (disabled) stop()
    }
  )

  const start = async () => {
    stop()
    setStatus("")
    if (!navigator.mediaDevices?.getUserMedia) {
      setStatus(
        t(
          msg(
            "Upload your recovery PDF, use a QR image or paste your code. Camera scanning needs camera access in this app."
          )
        )
      )
      return
    }
    setScanning(true)
    setLoading(true)
    const current = generation
    try {
      const camera = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" } },
        audio: false,
      })
      if (current !== generation) {
        camera.getTracks().forEach((track) => track.stop())
        return
      }
      stream = camera
      if (!video) {
        stop()
        return
      }
      video.srcObject = camera
      await video.play()
      if (current !== generation) return
      setLoading(false)
      const tick = async () => {
        if (current !== generation || !video) return
        try {
          const frame = recoveryFrame(
            video,
            video.videoWidth,
            video.videoHeight
          )
          const code = frame
            ? await decodeRecoveryPixels(frame.data, frame.width, frame.height)
            : null
          if (current !== generation) return
          if (code) {
            finish(code)
            return
          }
          timer = setTimeout(() => void tick(), 180)
        } catch {
          if (current !== generation) return
          stop()
          setStatus(
            t(msg("Try a saved QR image or paste your recovery code instead."))
          )
        }
      }
      void tick()
    } catch {
      if (current !== generation) return
      stop()
      setStatus(
        t(
          msg(
            "Allow camera access and try again, or upload your recovery PDF, use a QR image or paste your code."
          )
        )
      )
    }
  }

  const importImage = async (file: File | undefined) => {
    if (!file) return
    stop()
    const current = generation
    setStatus("")
    setLoading(true)
    try {
      const code = await scanRecoveryImage(file)
      if (current !== generation) return
      if (code) finish(code)
      else
        setStatus(
          t(
            msg(
              "Choose a clear PNG, JPEG or WebP image of your Ditto recovery QR, under 8 MB. You can also paste your code."
            )
          )
        )
    } catch {
      if (current === generation)
        setStatus(
          t(msg("Try another QR image or paste your recovery code instead."))
        )
    } finally {
      if (current === generation) setLoading(false)
    }
  }

  const importPdf = async (file: File | undefined) => {
    if (!file) return
    stop()
    const current = generation
    const controller = new AbortController()
    importController = controller
    setStatus("")
    setLoading(true)
    try {
      const { scanRecoveryPdf } = await import("@/lib/vaultRecoveryPdf")
      if (current !== generation) return
      const code = await scanRecoveryPdf(file, controller.signal)
      if (current !== generation) return
      if (code) finish(code)
      else
        setStatus(
          t(
            msg(
              "Choose a Ditto recovery PDF with one recovery code, up to 8 MB and 3 pages. You can also scan the QR or paste your code."
            )
          )
        )
    } catch {
      if (current === generation)
        setStatus(
          t(
            msg(
              "Try an unlocked, readable recovery PDF, scan its QR or paste your code instead."
            )
          )
        )
    } finally {
      if (current === generation) {
        importController = undefined
        setLoading(false)
      }
    }
  }

  return (
    <div class="space-y-2" data-testid="vault-recovery-scanner">
      <div class="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          class="min-h-11"
          disabled={props.disabled || loading()}
          onClick={() => pdfInput?.click()}
        >
          <T>Upload recovery PDF</T>
        </Button>
        <Show when={!isDesktopApp()}>
          <Button
            type="button"
            variant="outline"
            class="min-h-11"
            disabled={props.disabled || loading() || scanning()}
            onClick={() => void start()}
          >
            <T>Scan QR code</T>
          </Button>
        </Show>
        <Button
          type="button"
          variant="outline"
          class="min-h-11"
          disabled={props.disabled || loading()}
          onClick={() => fileInput?.click()}
        >
          <T>Use QR image</T>
        </Button>
        <input
          ref={(element) => {
            fileInput = element
          }}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          disabled={props.disabled || loading()}
          class="sr-only"
          tabindex={-1}
          aria-label={t(msg("Choose recovery QR image"))}
          onChange={(e) => {
            const file = e.currentTarget.files?.[0]
            e.currentTarget.value = ""
            void importImage(file)
          }}
        />
        <input
          ref={(element) => {
            pdfInput = element
          }}
          type="file"
          accept="application/pdf,.pdf"
          disabled={props.disabled || loading()}
          class="sr-only"
          tabindex={-1}
          aria-label={t(msg("Choose recovery PDF"))}
          onChange={(e) => {
            const file = e.currentTarget.files?.[0]
            e.currentTarget.value = ""
            void importPdf(file)
          }}
        />
      </div>
      <Show when={scanning()}>
        <video
          ref={(element) => {
            video = element
          }}
          autoplay
          playsinline
          muted
          class="max-h-64 w-full rounded-md bg-black"
          aria-label={t(msg("Recovery QR camera preview"))}
        />
        <p class="text-sm text-muted-foreground">
          <T>Point your camera at the QR in your recovery kit.</T>
        </p>
        <Button type="button" variant="ghost" class="min-h-11" onClick={stop}>
          <T>Cancel scan</T>
        </Button>
      </Show>
      <Show when={loading()}>
        <p role="status" class="text-sm">
          <T>Preparing scanner…</T>
        </p>
        <Show when={!scanning()}>
          <Button type="button" variant="ghost" class="min-h-11" onClick={stop}>
            <T>Cancel import</T>
          </Button>
        </Show>
      </Show>
      <Show when={status()}>
        <p role="status" class="text-sm">
          {status()}
        </p>
      </Show>
      <p class="text-xs text-muted-foreground">
        <T>
          PDFs and QR images are read on your device. You can always paste or
          type your code.
        </T>
      </p>
    </div>
  )
}
