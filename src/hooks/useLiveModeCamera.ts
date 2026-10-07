import { createSignal, onCleanup } from "solid-js"
import { CameraCaptureError } from "@/lib/cameraErrors"

const CAPTURE_INTERVAL_MS = 1000
const CAPTURE_MAX_WIDTH = 640
const CAPTURE_MAX_HEIGHT = 480
const CAMERA_READY_TIMEOUT_MS = 10_000
const JPEG_QUALITY = 0.7

export interface LiveModeCameraDevice {
  deviceId: string
  label: string
}

export interface LiveModeCameraOptions {
  onFrame: (base64: string, mimeType: string) => void
  onError?: (error: unknown) => void
  /** Skip encoding when the connection cannot accept another frame. */
  canSendFrame?: () => boolean
}

function stopStream(stream: MediaStream): void {
  stream.getTracks().forEach((track) => track.stop())
}

/** Attach readiness listeners before play(): Safari can emit loadeddata during it. */
function waitForVideo(
  video: HTMLVideoElement,
  signal: AbortSignal
): Promise<void> {
  return new Promise((resolve, reject) => {
    const isReady = () =>
      video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
      video.videoWidth > 0 &&
      video.videoHeight > 0
    const finish = (error?: Error) => {
      clearTimeout(timeout)
      video.removeEventListener("loadeddata", check)
      video.removeEventListener("resize", check)
      video.removeEventListener("error", failed)
      signal.removeEventListener("abort", cancelled)
      if (error) reject(error)
      else resolve()
    }
    const check = () => {
      if (isReady()) finish()
    }
    const failed = () => finish(new Error("Camera video could not be loaded"))
    const cancelled = () =>
      finish(new DOMException("Camera cancelled", "AbortError"))
    const timeout = setTimeout(
      () => finish(new Error("Camera video did not become ready")),
      CAMERA_READY_TIMEOUT_MS
    )
    video.addEventListener("loadeddata", check)
    video.addEventListener("resize", check)
    video.addEventListener("error", failed)
    signal.addEventListener("abort", cancelled, { once: true })
    if (signal.aborted) cancelled()
    else check()
  })
}

export function useLiveModeCamera() {
  // cameraOn reflects the user's intent, including a cancellable pending start.
  const [cameraOn, setCameraOn] = createSignal(false)
  const [cameraBusy, setCameraBusy] = createSignal(false)
  const [videoElement, setVideoElement] = createSignal<HTMLVideoElement | null>(
    null
  )
  const [cameras, setCameras] = createSignal<LiveModeCameraDevice[]>([])
  const [selectedCameraId, setSelectedCameraId] = createSignal("")

  let generation = 0
  let deviceEnumeration = 0
  let operation: Promise<void> | null = null
  let abort: AbortController | null = null
  let stream: MediaStream | null = null
  let captureInterval: ReturnType<typeof setInterval> | undefined
  let removeTrackListeners: (() => void) | null = null
  let options: LiveModeCameraOptions | null = null
  let activeConstraints: MediaTrackConstraints = defaultConstraints()

  function defaultConstraints(): MediaTrackConstraints {
    return {
      width: { ideal: CAPTURE_MAX_WIDTH },
      height: { ideal: CAPTURE_MAX_HEIGHT },
      facingMode: { ideal: "user" },
    }
  }

  function releaseActiveCamera(): void {
    if (captureInterval !== undefined) clearInterval(captureInterval)
    captureInterval = undefined
    removeTrackListeners?.()
    removeTrackListeners = null
    const video = videoElement()
    setVideoElement(null)
    if (video) {
      video.pause()
      video.srcObject = null
    }
    if (stream) stopStream(stream)
    stream = null
  }

  function stopCamera(): void {
    generation += 1
    abort?.abort()
    abort = null
    operation = null
    releaseActiveCamera()
    options = null
    setCameraOn(false)
    setCameraBusy(false)
    setCameras([])
    setSelectedCameraId("")
  }

  function lostCamera(error: Error): void {
    const onError = options?.onError
    stopCamera()
    onError?.(error)
  }

  async function refreshCameras(
    expectedGeneration: number,
    checkRemoved = false
  ): Promise<void> {
    // Device names/IDs are requested only after getUserMedia permission succeeds.
    if (!stream || !navigator.mediaDevices?.enumerateDevices) return
    const enumeration = ++deviceEnumeration
    try {
      const devices = await navigator.mediaDevices.enumerateDevices()
      if (
        generation !== expectedGeneration ||
        enumeration !== deviceEnumeration ||
        !stream
      )
        return
      const videoDevices = devices.filter(
        (device) => device.kind === "videoinput" && device.deviceId !== ""
      )
      setCameras(
        videoDevices.map((device) => ({
          deviceId: device.deviceId,
          label: device.label,
        }))
      )
      if (
        checkRemoved &&
        videoDevices.length > 0 &&
        selectedCameraId() &&
        !videoDevices.some((device) => device.deviceId === selectedCameraId())
      ) {
        lostCamera(new DOMException("Camera was disconnected", "NotFoundError"))
        return
      }
      const track = stream.getVideoTracks()[0]
      const settings = track?.getSettings()
      const byId = videoDevices.find(
        (device) => device.deviceId === settings?.deviceId
      )
      const byLabel = videoDevices.filter(
        (device) => track?.label && device.label === track.label
      )
      const byGroup = videoDevices.filter(
        (device) => settings?.groupId && device.groupId === settings.groupId
      )
      // A unique label/group is useful when a browser omits track deviceId.
      // Shared groups and duplicate labels cannot identify an active lens.
      setSelectedCameraId(
        byId?.deviceId ??
          (byLabel.length === 1 ? byLabel[0].deviceId : undefined) ??
          (byGroup.length === 1 ? byGroup[0].deviceId : undefined) ??
          ""
      )
    } catch {
      // Enumeration is optional: permission-granted capture still works.
    }
  }

  async function acquireCamera(
    expectedGeneration: number,
    constraints: MediaTrackConstraints,
    signal: AbortSignal
  ): Promise<void> {
    const acquired = await navigator.mediaDevices.getUserMedia({
      video: constraints,
      audio: false,
    })
    if (generation !== expectedGeneration || signal.aborted) {
      stopStream(acquired)
      return
    }
    const video = document.createElement("video")
    video.playsInline = true
    video.muted = true
    const readinessAbort = new AbortController()
    const cancelReadiness = () => readinessAbort.abort()
    signal.addEventListener("abort", cancelReadiness, { once: true })
    const ready = waitForVideo(video, readinessAbort.signal)
    video.srcObject = acquired
    try {
      await Promise.all([Promise.resolve().then(() => video.play()), ready])
      if (generation !== expectedGeneration || signal.aborted) {
        video.pause()
        video.srcObject = null
        stopStream(acquired)
        return
      }
      stream = acquired
      activeConstraints = constraints
      const track = acquired.getVideoTracks()[0]
      const ended = () => {
        if (generation === expectedGeneration) {
          lostCamera(
            new DOMException("Camera stopped sharing", "NotReadableError")
          )
        }
      }
      track?.addEventListener("ended", ended)
      removeTrackListeners = () => track?.removeEventListener("ended", ended)
      if (track?.readyState === "ended") {
        throw new DOMException("Camera stopped sharing", "NotReadableError")
      }
      setSelectedCameraId(track?.getSettings().deviceId ?? "")
      setVideoElement(video)
      const canvas = document.createElement("canvas")
      const ctx = canvas.getContext("2d")
      if (!ctx) throw new Error("Camera image capture is unavailable")
      captureInterval = setInterval(() => {
        if (
          generation !== expectedGeneration ||
          !options ||
          signal.aborted ||
          video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA ||
          video.videoWidth <= 0 ||
          video.videoHeight <= 0 ||
          options.canSendFrame?.() === false
        )
          return
        // Fit the entire source into the capture budget without cropping/distortion.
        const scale = Math.min(
          1,
          CAPTURE_MAX_WIDTH / video.videoWidth,
          CAPTURE_MAX_HEIGHT / video.videoHeight
        )
        canvas.width = Math.max(1, Math.round(video.videoWidth * scale))
        canvas.height = Math.max(1, Math.round(video.videoHeight * scale))
        let base64: string
        try {
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
          base64 = canvas.toDataURL("image/jpeg", JPEG_QUALITY).split(",")[1]
        } catch (error) {
          // Do not leave a broken capture timer running or the camera indicator on.
          lostCamera(
            error instanceof Error ? error : new Error("Camera capture failed")
          )
          return
        }
        try {
          options.onFrame(base64, "image/jpeg")
        } catch {
          // Frames are disposable. Delivery owns transport recovery; keep the
          // healthy preview/track alive and try the next frame without replay.
        }
      }, CAPTURE_INTERVAL_MS)
      void refreshCameras(expectedGeneration)
    } catch (error) {
      if (stream === acquired) releaseActiveCamera()
      else {
        video.pause()
        video.srcObject = null
        stopStream(acquired)
      }
      throw error
    } finally {
      readinessAbort.abort()
      signal.removeEventListener("abort", cancelReadiness)
    }
  }

  function startCamera(opts: LiveModeCameraOptions): Promise<void> {
    if (operation) return operation
    if (cameraOn()) return Promise.resolve()
    if (!navigator.mediaDevices?.getUserMedia) {
      return Promise.reject(
        new DOMException("Camera is unavailable", "NotFoundError")
      )
    }
    const expectedGeneration = ++generation
    const controller = new AbortController()
    abort = controller
    options = opts
    setCameraOn(true)
    setCameraBusy(true)
    const pending = acquireCamera(
      expectedGeneration,
      defaultConstraints(),
      controller.signal
    )
      .catch((error: unknown) => {
        if (generation !== expectedGeneration) return
        stopCamera()
        throw error
      })
      .finally(() => {
        if (generation === expectedGeneration) {
          operation = null
          setCameraBusy(false)
        }
      })
    operation = pending
    return pending
  }

  function selectCamera(deviceId: string): Promise<void> {
    if (operation) return operation
    if (!cameraOn() || deviceId === selectedCameraId()) return Promise.resolve()
    if (!cameras().some((device) => device.deviceId === deviceId))
      return Promise.resolve()
    return switchCamera({
      ...defaultConstraints(),
      facingMode: undefined,
      deviceId: { exact: deviceId },
    })
  }

  function switchCamera(constraints: MediaTrackConstraints): Promise<void> {
    const previousConstraints = activeConstraints
    const expectedGeneration = ++generation
    abort?.abort()
    const controller = new AbortController()
    abort = controller
    setCameraBusy(true)
    // Mobile browsers often cannot open front/back cameras simultaneously.
    releaseActiveCamera()
    const pending = acquireCamera(
      expectedGeneration,
      constraints,
      controller.signal
    )
      .catch(async (error: unknown) => {
        if (generation !== expectedGeneration) return
        // Reopen the last camera if a new device is busy/unavailable.
        releaseActiveCamera()
        try {
          await acquireCamera(
            expectedGeneration,
            previousConstraints,
            controller.signal
          )
        } catch {
          if (generation !== expectedGeneration) return
          stopCamera()
          throw error
        }
        if (generation === expectedGeneration) throw error
      })
      .finally(() => {
        if (generation === expectedGeneration) {
          operation = null
          setCameraBusy(false)
        }
      })
    operation = pending
    return pending
  }

  function flipCamera(): Promise<void> {
    if (operation) return operation
    if (!cameraOn()) return Promise.resolve()
    const devices = cameras()
    if (devices.length < 2) return Promise.resolve()
    const index = devices.findIndex(
      (device) => device.deviceId === selectedCameraId()
    )
    const track = stream?.getVideoTracks()[0]
    const requestedFacing = activeConstraints.facingMode
    // An exact constraint is guaranteed by getUserMedia; an ideal preference
    // alone does not prove which camera the browser actually opened.
    const facing =
      track?.getSettings().facingMode ||
      (typeof requestedFacing === "object" && !Array.isArray(requestedFacing)
        ? requestedFacing.exact
        : undefined)
    const currentLabel = devices[index]?.label || track?.label || ""
    const rear = /back|rear|environment/i
    const front = /front|user|facetime/i
    const opposite =
      facing === "environment" || rear.test(currentLabel)
        ? devices.find((device) => front.test(device.label))
        : facing === "user" || front.test(currentLabel)
          ? devices.find((device) => rear.test(device.label))
          : undefined
    if (opposite && opposite.deviceId !== selectedCameraId())
      return selectCamera(opposite.deviceId)
    const oppositeFacing =
      facing === "environment" || rear.test(currentLabel)
        ? "user"
        : facing === "user" || front.test(currentLabel)
          ? "environment"
          : undefined
    if (
      oppositeFacing &&
      navigator.mediaDevices.getSupportedConstraints?.().facingMode === true
    )
      return switchCamera({
        ...defaultConstraints(),
        facingMode: { exact: oppositeFacing },
      })
    // Enumeration order can put another rear lens next to the active rear
    // camera. Cycle only when there is no known front/back direction to honor.
    if (index >= 0 && !oppositeFacing)
      return selectCamera(devices[(index + 1) % devices.length].deviceId)
    // Choosing devices[0] when the active device is unknown can reopen the
    // same camera and misleadingly appear to have flipped successfully.
    return Promise.reject(
      new CameraCaptureError({
        reason: "unknown",
        title: "Camera Switch Unavailable",
        message:
          "This browser can't reliably switch cameras. Camera sharing is still on.",
        canOpenSettings: false,
      })
    )
  }

  const deviceChanged = () => {
    if (stream && !cameraBusy()) void refreshCameras(generation, true)
  }
  navigator.mediaDevices?.addEventListener?.("devicechange", deviceChanged)
  onCleanup(() => {
    navigator.mediaDevices?.removeEventListener?.("devicechange", deviceChanged)
    stopCamera()
  })

  return {
    cameraOn,
    cameraBusy,
    cameras,
    selectedCameraId,
    startCamera,
    stopCamera,
    selectCamera,
    flipCamera,
    getVideoElement: videoElement,
  }
}
