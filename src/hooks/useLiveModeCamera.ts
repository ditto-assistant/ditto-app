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
  // A Solid signal (not a plain closure) so consumers like VideoPreview can
  // reactively re-run when the video element becomes available — the element
  // is only created after the async getUserMedia() call resolves, which
  // happens after cameraOn() flips true.
  const [videoElement, setVideoElement] = createSignal<HTMLVideoElement | null>(
    null
  )

  let captureInterval: ReturnType<typeof setInterval> | undefined
  let canvas: HTMLCanvasElement | null = null
  let canvasCtx: CanvasRenderingContext2D | null = null
  let currentOnFrame: LiveModeCameraOptions["onFrame"] | null = null
  // Bumped on every startCamera/stopCamera call so a startCamera() call whose
  // getUserMedia()/play() is still pending when stopCamera() runs (e.g. a
  // fast toggle-off) can detect it's stale and tear down the stream it just
  // acquired instead of leaking it (and overwriting a newer state).
  let generation = 0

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

  function teardownStream(stream: MediaStream): void {
    stream.getTracks().forEach((t) => t.stop())
  }

  // Detaches and discards a <video> element created by a startCamera() call
  // that never made it into the reactive videoElement() signal (e.g. a stale
  // generation, or an error before setVideoElement()). Removing it from the
  // DOM stops WebKit/Chromium from keeping its decode pipeline alive.
  function discardVideo(video: HTMLVideoElement): void {
    video.pause()
    video.srcObject = null
    video.remove()
  }

  async function startCamera(opts: LiveModeCameraOptions): Promise<void> {
    if (cameraOn()) return
    const myGeneration = ++generation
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

      // stopCamera() (or another startCamera()) ran while we were awaiting
      // permission — discard this stream instead of leaking it or clobbering
      // whatever state is now current.
      if (myGeneration !== generation) {
        teardownStream(stream)
        return
      }

      const video = document.createElement("video")
      video.autoplay = true
      video.playsInline = true
      video.muted = true
      video.srcObject = stream

      // WebKit (iOS/macOS Safari) and some Chromium builds only actually
      // decode/paint a <video> that is connected to the document — a fully
      // detached element can resolve play() without ever producing real
      // frames, so the preview (and captured frames) stay black. Attach it
      // off-screen immediately so decoding starts now; VideoPreview later
      // moves this same connected node into the visible container, which
      // does not interrupt playback.
      video.style.position = "fixed"
      video.style.width = "1px"
      video.style.height = "1px"
      video.style.opacity = "0"
      video.style.pointerEvents = "none"
      document.body.appendChild(video)

      await new Promise<void>((resolve) => {
        video.addEventListener("loadeddata", () => resolve(), { once: true })
      })

      if (myGeneration !== generation) {
        discardVideo(video)
        teardownStream(stream)
        return
      }

      try {
        await video.play()
      } catch {
        // Autoplay can reject in some browsers even with muted+playsInline;
        // the element still renders the live stream once user gesture / the
        // browser allows it, so this isn't fatal.
      }

      if (myGeneration !== generation) {
        discardVideo(video)
        teardownStream(stream)
        return
      }

      setVideoElement(video)

      const { ctx } = getCanvas()
      captureInterval = setInterval(() => {
        if (!currentOnFrame) return
        ctx.drawImage(video, 0, 0, CAPTURE_WIDTH, CAPTURE_HEIGHT)
        const dataUrl = canvas!.toDataURL("image/jpeg", JPEG_QUALITY)
        const base64 = dataUrl.split(",")[1]
        currentOnFrame(base64, "image/jpeg")
      }, CAPTURE_INTERVAL_MS)
    } catch (err) {
      if (myGeneration === generation) {
        setCameraOn(false)
      }
      throw err
    }
  }

  function stopCamera(): void {
    generation++
    if (captureInterval !== undefined) {
      clearInterval(captureInterval)
      captureInterval = undefined
    }
    const video = videoElement()
    if (video?.srcObject) {
      teardownStream(video.srcObject as MediaStream)
    }
    if (video) {
      discardVideo(video)
    }
    setVideoElement(null)
    currentOnFrame = null
    setCameraOn(false)
  }

  onCleanup(stopCamera)

  return { cameraOn, startCamera, stopCamera, videoElement }
}
