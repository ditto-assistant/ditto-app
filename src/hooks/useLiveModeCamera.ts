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
  const [stream, setStream] = createSignal<MediaStream | null>(null)
  const [facingMode, setFacingMode] = createSignal<"user" | "environment">(
    "user"
  )

  let videoEl: HTMLVideoElement | null = null
  let captureInterval: ReturnType<typeof setInterval> | undefined
  let canvas: HTMLCanvasElement | null = null
  let canvasCtx: CanvasRenderingContext2D | null = null
  let currentOnFrame: LiveModeCameraOptions["onFrame"] | null = null
  let flipInFlight = false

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

  async function acquireStream(
    facing: "user" | "environment"
  ): Promise<MediaStream> {
    const newStream = await navigator.mediaDevices.getUserMedia({
      video: {
        width: CAPTURE_WIDTH,
        height: CAPTURE_HEIGHT,
        facingMode: facing,
      },
    })
    return newStream
  }

  function stopExistingStream(): void {
    if (captureInterval !== undefined) {
      clearInterval(captureInterval)
      captureInterval = undefined
    }
    const s = stream()
    if (s) {
      s.getTracks().forEach((t) => t.stop())
      setStream(null)
    }
    if (videoEl) {
      videoEl.srcObject = null
    }
  }

  function stopStream(s: MediaStream): void {
    s.getTracks().forEach((t) => t.stop())
  }

  async function waitForVideoReady(video: HTMLVideoElement): Promise<void> {
    if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) return
    await new Promise<void>((resolve) => {
      video.addEventListener("loadeddata", () => resolve(), { once: true })
    })
  }

  function startCaptureLoop(): void {
    if (captureInterval !== undefined) clearInterval(captureInterval)
    const { ctx } = getCanvas()
    captureInterval = setInterval(() => {
      if (!videoEl || !currentOnFrame) return
      ctx.drawImage(videoEl, 0, 0, CAPTURE_WIDTH, CAPTURE_HEIGHT)
      const dataUrl = canvas!.toDataURL("image/jpeg", JPEG_QUALITY)
      const base64 = dataUrl.split(",")[1]
      currentOnFrame(base64, "image/jpeg")
    }, CAPTURE_INTERVAL_MS)
  }

  async function startCamera(opts: LiveModeCameraOptions): Promise<void> {
    if (cameraOn()) return
    currentOnFrame = opts.onFrame

    let newStream: MediaStream | null = null
    try {
      const facing = facingMode()
      newStream = await acquireStream(facing)

      videoEl = document.createElement("video")
      videoEl.srcObject = newStream
      videoEl.playsInline = true
      videoEl.muted = true
      videoEl.setAttribute("autoplay", "")
      await videoEl.play()
      await waitForVideoReady(videoEl)

      setStream(newStream)
      setCameraOn(true)
      startCaptureLoop()
    } catch (err) {
      if (newStream) stopStream(newStream)
      if (videoEl) videoEl.srcObject = null
      videoEl = null
      currentOnFrame = null
      setStream(null)
      setCameraOn(false)
      throw err
    }
  }

  function stopCamera(): void {
    stopExistingStream()
    videoEl = null
    currentOnFrame = null
    setCameraOn(false)
  }

  async function flipCamera(): Promise<void> {
    if (!cameraOn() || !currentOnFrame || flipInFlight) return
    const nextFacing = facingMode() === "user" ? "environment" : "user"

    flipInFlight = true
    stopExistingStream()

    let newStream: MediaStream | null = null
    try {
      newStream = await acquireStream(nextFacing)
      if (!videoEl) {
        videoEl = document.createElement("video")
        videoEl.playsInline = true
        videoEl.muted = true
        videoEl.setAttribute("autoplay", "")
      }
      videoEl.srcObject = newStream
      await videoEl.play()
      await waitForVideoReady(videoEl)
      setStream(newStream)
      setFacingMode(nextFacing)
      startCaptureLoop()
    } catch {
      if (newStream) stopStream(newStream)
      stopCamera()
      throw new Error("Failed to switch camera")
    } finally {
      flipInFlight = false
    }
  }

  onCleanup(stopCamera)

  return { cameraOn, stream, facingMode, startCamera, stopCamera, flipCamera }
}
