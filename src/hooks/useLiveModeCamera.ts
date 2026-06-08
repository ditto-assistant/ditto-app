import { createSignal, onCleanup } from "solid-js"

const CAPTURE_INTERVAL_MS = 1000
const CAPTURE_WIDTH = 640
const CAPTURE_HEIGHT = 480
const JPEG_QUALITY = 0.7

export interface LiveModeCameraOptions {
  onFrame: (base64: string, mimeType: string) => void
}

export function useLiveModeCamera() {
  const [cameraOn, setCameraOn] = createSignal(false)

  let videoEl: HTMLVideoElement | null = null
  let captureInterval: ReturnType<typeof setInterval> | undefined
  let canvas: HTMLCanvasElement | null = null
  let canvasCtx: CanvasRenderingContext2D | null = null
  let currentOnFrame: LiveModeCameraOptions["onFrame"] | null = null

  function getCanvas(): {
    canvas: HTMLCanvasElement
    ctx: CanvasRenderingContext2D
  } {
    if (!canvas) {
      canvas = document.createElement("canvas")
      canvas.width = CAPTURE_WIDTH
      canvas.height = CAPTURE_HEIGHT
      canvasCtx = canvas.getContext("2d")!
    }
    return { canvas, ctx: canvasCtx! }
  }

  async function startCamera(opts: LiveModeCameraOptions): Promise<void> {
    if (cameraOn()) return
    setCameraOn(true)
    currentOnFrame = opts.onFrame

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: CAPTURE_WIDTH,
          height: CAPTURE_HEIGHT,
          facingMode: "user",
        },
      })

      videoEl = document.createElement("video")
      videoEl.srcObject = stream
      videoEl.playsInline = true
      videoEl.muted = true
      await videoEl.play()
      await new Promise((resolve) => {
        videoEl!.addEventListener("loadeddata", resolve, { once: true })
      })

      const { ctx } = getCanvas()
      captureInterval = setInterval(() => {
        if (!videoEl || !currentOnFrame) return
        ctx.drawImage(videoEl, 0, 0, CAPTURE_WIDTH, CAPTURE_HEIGHT)
        const dataUrl = canvas!.toDataURL("image/jpeg", JPEG_QUALITY)
        const base64 = dataUrl.split(",")[1]
        currentOnFrame(base64, "image/jpeg")
      }, CAPTURE_INTERVAL_MS)
    } catch (err) {
      setCameraOn(false)
      throw err
    }
  }

  function stopCamera(): void {
    if (captureInterval !== undefined) {
      clearInterval(captureInterval)
      captureInterval = undefined
    }
    if (videoEl?.srcObject) {
      ;(videoEl.srcObject as MediaStream).getTracks().forEach((t) => t.stop())
      videoEl.srcObject = null
    }
    videoEl = null
    currentOnFrame = null
    setCameraOn(false)
  }

  function getVideoElement(): HTMLVideoElement | null {
    return videoEl
  }

  onCleanup(stopCamera)

  return { cameraOn, startCamera, stopCamera, getVideoElement }
}
