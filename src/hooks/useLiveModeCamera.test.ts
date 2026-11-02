import { flush } from "solid-js"
import { createRoot } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  type LiveModeCameraOptions,
  useLiveModeCamera,
} from "./useLiveModeCamera"

class CameraTrack extends EventTarget {
  readyState: MediaStreamTrackState = "live"
  label = ""
  stop = vi.fn(() => {
    this.readyState = "ended"
  })
  getSettings = vi.fn<() => MediaTrackSettings>(() => ({
    deviceId: this.deviceId,
  }))
  constructor(readonly deviceId: string) {
    super()
  }
}

function cameraStream(deviceId: string) {
  const track = new CameraTrack(deviceId)
  const stream = {
    getTracks: () => [track],
    getVideoTracks: () => [track],
  } as unknown as MediaStream
  return { track, stream }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}

let dispose: () => void
let hook: ReturnType<typeof useLiveModeCamera>
let media: EventTarget & {
  getUserMedia: ReturnType<typeof vi.fn>
  enumerateDevices: ReturnType<typeof vi.fn>
  getSupportedConstraints: ReturnType<typeof vi.fn>
}
let onFrame: ReturnType<typeof vi.fn<LiveModeCameraOptions["onFrame"]>>
let onError: ReturnType<typeof vi.fn<(error: unknown) => void>>
let videos: HTMLVideoElement[]
let canvases: HTMLCanvasElement[]
let drawImage: ReturnType<typeof vi.fn>
let play: (video: HTMLVideoElement) => Promise<void>
let sources: ReturnType<typeof cameraStream>[]

function ready(video: HTMLVideoElement): void {
  Object.defineProperties(video, {
    readyState: {
      configurable: true,
      value: HTMLMediaElement.HAVE_CURRENT_DATA,
    },
    videoWidth: { configurable: true, value: 1280 },
    videoHeight: { configurable: true, value: 720 },
  })
  video.dispatchEvent(new Event("loadeddata"))
}

async function settle(): Promise<void> {
  for (let index = 0; index < 12; index += 1) await Promise.resolve()
}

const opts = (): LiveModeCameraOptions => ({ onFrame, onError })

beforeEach(() => {
  vi.useFakeTimers()
  sources = []
  videos = []
  canvases = []
  onFrame = vi.fn<LiveModeCameraOptions["onFrame"]>()
  onError = vi.fn<(error: unknown) => void>()
  drawImage = vi.fn()
  play = async (video) => ready(video)
  media = Object.assign(new EventTarget(), {
    getSupportedConstraints: vi.fn(() => ({ facingMode: true })),
    getUserMedia: vi.fn(async (constraints: MediaStreamConstraints) => {
      const id = (constraints.video as MediaTrackConstraints).deviceId as
        | { exact?: string }
        | undefined
      const source = cameraStream(id?.exact ?? "front")
      sources.push(source)
      return source.stream
    }),
    enumerateDevices: vi.fn(async () => [
      { kind: "videoinput", deviceId: "front", label: "Front camera" },
      { kind: "videoinput", deviceId: "back", label: "Back camera" },
      { kind: "audioinput", deviceId: "mic", label: "Microphone" },
    ]),
  })
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: media,
  })
  const createElement = document.createElement.bind(document)
  vi.spyOn(document, "createElement").mockImplementation(((tag: string) => {
    const element = createElement(tag)
    if (tag === "video") {
      const video = element as HTMLVideoElement
      video.play = vi.fn(() => play(video))
      video.pause = vi.fn()
      videos.push(video)
    }
    if (tag === "canvas") {
      const canvas = element as HTMLCanvasElement
      canvas.getContext = vi.fn(() => ({
        drawImage,
      })) as unknown as typeof canvas.getContext
      canvas.toDataURL = vi.fn(() => "data:image/jpeg;base64,aW1hZ2U=")
      canvases.push(canvas)
    }
    return element
  }) as typeof document.createElement)
  createRoot((rootDispose) => {
    dispose = rootDispose
    hook = useLiveModeCamera()
  })
})

afterEach(() => {
  dispose()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe("live camera lifecycle", () => {
  it("handles loadeddata firing during play and publishes a reactive full-frame preview", async () => {
    flush()
    expect(media.enumerateDevices).not.toHaveBeenCalled()
    await hook.startCamera(opts())
    flush()
    expect(hook.cameraOn()).toBe(true)
    flush()
    expect(hook.cameraBusy()).toBe(false)
    flush()
    expect(hook.getVideoElement()).toBe(videos[0])
    flush()
    expect(hook.cameras()).toEqual([
      { deviceId: "front", label: "Front camera" },
      { deviceId: "back", label: "Back camera" },
    ])
    await vi.advanceTimersByTimeAsync(1000)
    flush()
    expect(canvases[0].width).toBe(640)
    flush()
    expect(canvases[0].height).toBe(360)
    flush()
    expect(drawImage).toHaveBeenCalledWith(videos[0], 0, 0, 640, 360)
    flush()
    expect(onFrame).toHaveBeenCalledExactlyOnceWith("aW1hZ2U=", "image/jpeg")
    hook.stopCamera()
    flush()
    expect(hook.getVideoElement()).toBeNull()
    flush()
    expect(videos[0].srcObject).toBeNull()
    flush()
    expect(sources[0].track.stop).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(2000)
    flush()
    expect(onFrame).toHaveBeenCalledTimes(1)
  })

  it("preserves a portrait source's complete frame within the capture budget", async () => {
    play = async (video) => {
      ready(video)
      Object.defineProperties(video, {
        videoWidth: { configurable: true, value: 720 },
        videoHeight: { configurable: true, value: 1280 },
      })
    }
    await hook.startCamera(opts())
    await vi.advanceTimersByTimeAsync(1000)
    flush()
    expect(drawImage).toHaveBeenCalledExactlyOnceWith(videos[0], 0, 0, 270, 480)
    flush()
    expect(canvases[0].width).toBe(270)
    flush()
    expect(canvases[0].height).toBe(480)
  })

  it("deduplicates starts, cancels permission-pending streams, and allows a fresh start", async () => {
    const pending = deferred<MediaStream>()
    media.getUserMedia.mockReturnValueOnce(pending.promise)
    const start = hook.startCamera(opts())
    flush()
    expect(hook.startCamera(opts())).toBe(start)
    flush()
    expect(media.getUserMedia).toHaveBeenCalledOnce()
    hook.stopCamera()
    await hook.startCamera(opts())
    const stale = cameraStream("front")
    pending.resolve(stale.stream)
    await start
    flush()
    expect(stale.track.stop).toHaveBeenCalledOnce()
    flush()
    expect(hook.cameraOn()).toBe(true)
    flush()
    expect(hook.getVideoElement()).toBe(videos[0])
    await vi.advanceTimersByTimeAsync(1000)
    flush()
    expect(onFrame).toHaveBeenCalledOnce()
  })

  it("cleans up permission failure and can retry without enumerating denied devices", async () => {
    media.getUserMedia.mockRejectedValueOnce(
      new DOMException("Denied", "NotAllowedError")
    )
    await expect(hook.startCamera(opts())).rejects.toMatchObject({
      name: "NotAllowedError",
    })
    flush()
    expect(hook.cameraOn()).toBe(false)
    flush()
    expect(hook.cameraBusy()).toBe(false)
    flush()
    expect(media.enumerateDevices).not.toHaveBeenCalled()
    await hook.startCamera(opts())
    flush()
    expect(hook.cameraOn()).toBe(true)
  })

  it("releases tracks when playback fails", async () => {
    play = async () => {
      throw new Error("Playback failed")
    }
    await expect(hook.startCamera(opts())).rejects.toThrow("Playback failed")
    flush()
    expect(sources[0].track.stop).toHaveBeenCalledOnce()
    flush()
    expect(hook.cameraOn()).toBe(false)
    flush()
    expect(vi.getTimerCount()).toBe(0)
  })

  it("rejects an already-ended camera and permits a clean retry", async () => {
    const ended = cameraStream("front")
    ended.track.readyState = "ended"
    media.getUserMedia.mockResolvedValueOnce(ended.stream)
    await expect(hook.startCamera(opts())).rejects.toMatchObject({
      name: "NotReadableError",
    })
    flush()
    expect(onError).not.toHaveBeenCalled()
    flush()
    expect(ended.track.stop).toHaveBeenCalledOnce()
    flush()
    expect(hook.cameraOn()).toBe(false)
    flush()
    expect(hook.cameraBusy()).toBe(false)
    flush()
    expect(hook.getVideoElement()).toBeNull()
    flush()
    expect(vi.getTimerCount()).toBe(0)
    await hook.startCamera(opts())
    flush()
    expect(hook.cameraOn()).toBe(true)
    flush()
    expect(hook.getVideoElement()).not.toBeNull()
  })

  it("cancels a hung playback/readiness wait immediately after stopping", async () => {
    play = () => new Promise(() => {})
    const pending = hook.startCamera(opts())
    await settle()
    hook.stopCamera()
    await pending
    flush()
    expect(sources[0].track.stop).toHaveBeenCalledOnce()
    flush()
    expect(hook.getVideoElement()).toBeNull()
    flush()
    expect(vi.getTimerCount()).toBe(0)
  })

  it("times out camera readiness and releases capture instead of leaving it on", async () => {
    play = async () => {}
    const pending = hook.startCamera(opts())
    const rejected = expect(pending).rejects.toThrow("did not become ready")
    await vi.advanceTimersByTimeAsync(10_000)
    await rejected
    flush()
    expect(sources[0].track.stop).toHaveBeenCalledOnce()
    flush()
    expect(hook.cameraOn()).toBe(false)
  })

  it("serializes switches, releases the previous mobile camera, and has only one capture timer", async () => {
    await hook.startCamera(opts())
    const pending = deferred<MediaStream>()
    media.getUserMedia.mockReturnValueOnce(pending.promise)
    const switching = hook.flipCamera()
    flush()
    expect(hook.flipCamera()).toBe(switching)
    flush()
    expect(sources[0].track.stop).toHaveBeenCalledOnce()
    flush()
    expect(hook.getVideoElement()).toBeNull()
    flush()
    expect(hook.cameraBusy()).toBe(true)
    await vi.advanceTimersByTimeAsync(1000)
    flush()
    expect(onFrame).not.toHaveBeenCalled()
    const back = cameraStream("back")
    pending.resolve(back.stream)
    await switching
    flush()
    expect(hook.selectedCameraId()).toBe("back")
    flush()
    expect(media.getUserMedia).toHaveBeenLastCalledWith({
      audio: false,
      video: {
        width: { ideal: 640 },
        height: { ideal: 480 },
        facingMode: undefined,
        deviceId: { exact: "back" },
      },
    })
    await vi.advanceTimersByTimeAsync(2000)
    flush()
    expect(onFrame).toHaveBeenCalledTimes(2)
    hook.stopCamera()
    flush()
    expect(back.track.stop).toHaveBeenCalledOnce()
  })

  it("recovers the previous camera after a failed switch and reports the failure", async () => {
    await hook.startCamera(opts())
    media.getUserMedia.mockRejectedValueOnce(
      new DOMException("Camera busy", "NotReadableError")
    )
    await expect(hook.selectCamera("back")).rejects.toMatchObject({
      name: "NotReadableError",
    })
    flush()
    expect(hook.cameraOn()).toBe(true)
    flush()
    expect(hook.cameraBusy()).toBe(false)
    flush()
    expect(hook.selectedCameraId()).toBe("front")
    flush()
    expect(media.getUserMedia).toHaveBeenCalledTimes(3)
    await vi.advanceTimersByTimeAsync(1000)
    flush()
    expect(onFrame).toHaveBeenCalledOnce()
  })

  it("flips between front and rear instead of cycling between multiple rear lenses", async () => {
    media.enumerateDevices.mockResolvedValue([
      { kind: "videoinput", deviceId: "front", label: "Front camera" },
      { kind: "videoinput", deviceId: "back", label: "Back camera" },
      { kind: "videoinput", deviceId: "back-wide", label: "Back wide camera" },
    ])
    await hook.startCamera(opts())
    await hook.flipCamera()
    flush()
    expect(hook.selectedCameraId()).toBe("back")
    await hook.flipCamera()
    flush()
    expect(hook.selectedCameraId()).toBe("front")
  })

  it("flips with exact facing constraints when track IDs and device labels are unavailable", async () => {
    media.enumerateDevices.mockResolvedValue([
      { kind: "videoinput", deviceId: "one", label: "" },
      { kind: "videoinput", deviceId: "two", label: "" },
    ])
    media.getUserMedia.mockImplementation(async () => {
      const source = cameraStream("")
      source.track.getSettings.mockReturnValue(
        sources.length === 0 ? { facingMode: "user" } : {}
      )
      sources.push(source)
      return source.stream
    })
    await hook.startCamera(opts())
    flush()
    expect(hook.selectedCameraId()).toBe("")
    await hook.flipCamera()
    flush()
    expect(media.getUserMedia).toHaveBeenLastCalledWith({
      audio: false,
      video: {
        width: { ideal: 640 },
        height: { ideal: 480 },
        facingMode: { exact: "environment" },
      },
    })
    await hook.flipCamera()
    flush()
    expect(media.getUserMedia).toHaveBeenLastCalledWith({
      audio: false,
      video: {
        width: { ideal: 640 },
        height: { ideal: 480 },
        facingMode: { exact: "user" },
      },
    })
    flush()
    expect(sources[0].track.stop).toHaveBeenCalledOnce()
    flush()
    expect(sources[1].track.stop).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(1000)
    flush()
    expect(onFrame).toHaveBeenCalledOnce()
  })

  it("uses the opposite facing mode before cycling identified but unlabeled rear lenses", async () => {
    media.enumerateDevices.mockResolvedValue([
      { kind: "videoinput", deviceId: "back", label: "" },
      { kind: "videoinput", deviceId: "back-wide", label: "" },
      { kind: "videoinput", deviceId: "front", label: "" },
    ])
    media.getUserMedia.mockImplementation(
      async (constraints: MediaStreamConstraints) => {
        const facing = (constraints.video as MediaTrackConstraints)
          .facingMode as { exact?: string }
        const isFront = facing.exact === "user"
        const source = cameraStream(isFront ? "front" : "back")
        source.track.getSettings.mockReturnValue({
          deviceId: source.track.deviceId,
          facingMode: isFront ? "user" : "environment",
        })
        sources.push(source)
        return source.stream
      }
    )
    await hook.startCamera(opts())
    flush()
    expect(hook.selectedCameraId()).toBe("back")
    await hook.flipCamera()
    flush()
    expect(hook.selectedCameraId()).toBe("front")
    flush()
    expect(media.getUserMedia).toHaveBeenLastCalledWith({
      audio: false,
      video: {
        width: { ideal: 640 },
        height: { ideal: 480 },
        facingMode: { exact: "user" },
      },
    })
    await hook.flipCamera()
    flush()
    expect(hook.selectedCameraId()).toBe("back")
    flush()
    expect(media.getUserMedia).toHaveBeenLastCalledWith({
      audio: false,
      video: {
        width: { ideal: 640 },
        height: { ideal: 480 },
        facingMode: { exact: "environment" },
      },
    })
    flush()
    expect(sources.map((source) => source.track.deviceId)).toEqual([
      "back",
      "front",
      "back",
    ])
    flush()
    expect(sources[0].track.stop).toHaveBeenCalledOnce()
    flush()
    expect(sources[1].track.stop).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(1000)
    flush()
    expect(onFrame).toHaveBeenCalledOnce()
  })

  it("keeps an identified camera sharing when its known facing cannot be switched reliably", async () => {
    media.enumerateDevices.mockResolvedValue([
      { kind: "videoinput", deviceId: "back", label: "" },
      { kind: "videoinput", deviceId: "back-wide", label: "" },
      { kind: "videoinput", deviceId: "front", label: "" },
    ])
    media.getSupportedConstraints.mockReturnValue({ facingMode: false })
    const back = cameraStream("back")
    back.track.getSettings.mockReturnValue({
      deviceId: "back",
      facingMode: "environment",
    })
    media.getUserMedia.mockResolvedValueOnce(back.stream)
    await hook.startCamera(opts())
    flush()
    expect(hook.selectedCameraId()).toBe("back")
    await expect(hook.flipCamera()).rejects.toMatchObject({
      info: { title: "Camera Switch Unavailable" },
    })
    flush()
    expect(media.getUserMedia).toHaveBeenCalledOnce()
    flush()
    expect(back.track.stop).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1000)
    flush()
    expect(onFrame).toHaveBeenCalledOnce()
  })

  it("identifies a camera by a unique track label when deviceId is missing", async () => {
    const front = cameraStream("")
    front.track.label = "Front camera"
    media.getUserMedia.mockResolvedValueOnce(front.stream)
    await hook.startCamera(opts())
    flush()
    expect(hook.selectedCameraId()).toBe("front")
    await hook.flipCamera()
    flush()
    expect(hook.selectedCameraId()).toBe("back")
    flush()
    expect(front.track.stop).toHaveBeenCalledOnce()
  })

  it("identifies a camera only when its groupId is unique", async () => {
    media.enumerateDevices.mockResolvedValue([
      { kind: "videoinput", deviceId: "front", label: "", groupId: "one" },
      { kind: "videoinput", deviceId: "back", label: "", groupId: "two" },
    ])
    const front = cameraStream("")
    front.track.getSettings.mockReturnValue({ groupId: "one" })
    media.getUserMedia.mockResolvedValueOnce(front.stream)
    await hook.startCamera(opts())
    flush()
    expect(hook.selectedCameraId()).toBe("front")
    await hook.flipCamera()
    flush()
    expect(hook.selectedCameraId()).toBe("back")
  })

  it("reports an unidentifiable active camera without reopening a guessed device", async () => {
    media.enumerateDevices.mockResolvedValue([
      { kind: "videoinput", deviceId: "front", label: "", groupId: "same" },
      { kind: "videoinput", deviceId: "back", label: "", groupId: "same" },
    ])
    const unknown = cameraStream("unmatched-id")
    unknown.track.getSettings.mockReturnValue({
      deviceId: "unmatched-id",
      groupId: "same",
    })
    media.getUserMedia.mockResolvedValueOnce(unknown.stream)
    await hook.startCamera(opts())
    flush()
    expect(hook.selectedCameraId()).toBe("")
    await expect(hook.flipCamera()).rejects.toMatchObject({
      info: {
        title: "Camera Switch Unavailable",
        message: expect.stringContaining("Camera sharing is still on"),
      },
    })
    flush()
    expect(media.getUserMedia).toHaveBeenCalledOnce()
    flush()
    expect(unknown.track.stop).not.toHaveBeenCalled()
    flush()
    expect(hook.cameraOn()).toBe(true)
    await vi.advanceTimersByTimeAsync(1000)
    flush()
    expect(onFrame).toHaveBeenCalledOnce()
  })

  it("restores sharing when the opposite facing camera is unavailable", async () => {
    media.enumerateDevices.mockResolvedValue([
      { kind: "videoinput", deviceId: "one", label: "" },
      { kind: "videoinput", deviceId: "two", label: "" },
    ])
    const front = cameraStream("")
    front.track.getSettings.mockReturnValue({ facingMode: "user" })
    media.getUserMedia.mockResolvedValueOnce(front.stream)
    await hook.startCamera(opts())
    media.getUserMedia.mockRejectedValueOnce(
      new DOMException("No rear camera", "OverconstrainedError")
    )
    await expect(hook.flipCamera()).rejects.toMatchObject({
      name: "OverconstrainedError",
    })
    flush()
    expect(media.getUserMedia).toHaveBeenCalledTimes(3)
    flush()
    expect(media.getUserMedia).toHaveBeenLastCalledWith({
      audio: false,
      video: {
        width: { ideal: 640 },
        height: { ideal: 480 },
        facingMode: { ideal: "user" },
      },
    })
    flush()
    expect(hook.cameraOn()).toBe(true)
    flush()
    expect(hook.cameraBusy()).toBe(false)
    await vi.advanceTimersByTimeAsync(1000)
    flush()
    expect(onFrame).toHaveBeenCalledOnce()
  })

  it("does not request a facing flip when the browser would ignore that constraint", async () => {
    media.enumerateDevices.mockResolvedValue([
      { kind: "videoinput", deviceId: "one", label: "" },
      { kind: "videoinput", deviceId: "two", label: "" },
    ])
    media.getSupportedConstraints.mockReturnValue({ facingMode: false })
    const front = cameraStream("")
    front.track.getSettings.mockReturnValue({ facingMode: "user" })
    media.getUserMedia.mockResolvedValueOnce(front.stream)
    await hook.startCamera(opts())
    await expect(hook.flipCamera()).rejects.toMatchObject({
      info: { title: "Camera Switch Unavailable" },
    })
    flush()
    expect(media.getUserMedia).toHaveBeenCalledOnce()
    flush()
    expect(front.track.stop).not.toHaveBeenCalled()
    flush()
    expect(hook.cameraOn()).toBe(true)
  })

  it("does not leave camera startup busy if optional enumeration is slow", async () => {
    const devices = deferred<MediaDeviceInfo[]>()
    media.enumerateDevices.mockReturnValueOnce(devices.promise)
    await hook.startCamera(opts())
    flush()
    expect(hook.cameraBusy()).toBe(false)
    flush()
    expect(hook.getVideoElement()).toBe(videos[0])
    hook.stopCamera()
    devices.resolve([])
    await settle()
    flush()
    expect(hook.cameraOn()).toBe(false)
  })

  it("stops and reports the switch failure when restoring also fails", async () => {
    await hook.startCamera(opts())
    media.getUserMedia.mockRejectedValue(
      new DOMException("No camera", "NotFoundError")
    )
    await expect(hook.selectCamera("back")).rejects.toMatchObject({
      name: "NotFoundError",
    })
    flush()
    expect(hook.cameraOn()).toBe(false)
    flush()
    expect(hook.cameraBusy()).toBe(false)
    flush()
    expect(hook.getVideoElement()).toBeNull()
    flush()
    expect(vi.getTimerCount()).toBe(0)
  })

  it("stops a late switch stream when the session ends", async () => {
    await hook.startCamera(opts())
    const pending = deferred<MediaStream>()
    media.getUserMedia.mockReturnValueOnce(pending.promise)
    const switching = hook.selectCamera("back")
    hook.stopCamera()
    const late = cameraStream("back")
    pending.resolve(late.stream)
    await switching
    flush()
    expect(late.track.stop).toHaveBeenCalledOnce()
    flush()
    expect(hook.cameraOn()).toBe(false)
    flush()
    expect(media.getUserMedia).toHaveBeenCalledTimes(2)
  })

  it("keeps a live camera when device enumeration is temporarily empty", async () => {
    await hook.startCamera(opts())
    media.enumerateDevices.mockResolvedValue([])
    media.dispatchEvent(new Event("devicechange"))
    await settle()
    flush()
    expect(hook.cameraOn()).toBe(true)
    flush()
    expect(sources[0].track.stop).not.toHaveBeenCalled()
    flush()
    expect(onError).not.toHaveBeenCalled()
  })

  it("stops and notifies when a camera track ends or its device disappears", async () => {
    await hook.startCamera(opts())
    sources[0].track.dispatchEvent(new Event("ended"))
    flush()
    expect(hook.cameraOn()).toBe(false)
    flush()
    expect(onError).toHaveBeenCalledOnce()
    await hook.startCamera(opts())
    media.enumerateDevices.mockResolvedValue([
      { kind: "videoinput", deviceId: "back", label: "Back" },
    ])
    media.dispatchEvent(new Event("devicechange"))
    await settle()
    flush()
    expect(hook.cameraOn()).toBe(false)
    flush()
    expect(onError).toHaveBeenCalledTimes(2)
  })

  it("skips encoding when the connection is congested", async () => {
    const canSendFrame = vi.fn(() => false)
    await hook.startCamera({ ...opts(), canSendFrame })
    await vi.advanceTimersByTimeAsync(2000)
    flush()
    expect(drawImage).not.toHaveBeenCalled()
    flush()
    expect(onFrame).not.toHaveBeenCalled()
    canSendFrame.mockReturnValue(true)
    await vi.advanceTimersByTimeAsync(1000)
    flush()
    expect(onFrame).toHaveBeenCalledOnce()
  })

  it("releases all tracks and capture timers when encoding fails", async () => {
    await hook.startCamera(opts())
    vi.mocked(canvases[0].toDataURL).mockImplementation(() => {
      throw new Error("Encoding failed")
    })
    await vi.advanceTimersByTimeAsync(1000)
    flush()
    expect(hook.cameraOn()).toBe(false)
    flush()
    expect(hook.getVideoElement()).toBeNull()
    flush()
    expect(onError).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ message: "Encoding failed" })
    )
    flush()
    expect(sources[0].track.stop).toHaveBeenCalledOnce()
    flush()
    expect(vi.getTimerCount()).toBe(0)
  })

  it("drops a failed frame delivery without stopping a healthy camera", async () => {
    await hook.startCamera(opts())
    onFrame.mockImplementationOnce(() => {
      throw new Error("Transient delivery failure")
    })
    await vi.advanceTimersByTimeAsync(1000)
    flush()
    expect(hook.cameraOn()).toBe(true)
    flush()
    expect(sources[0].track.stop).not.toHaveBeenCalled()
    flush()
    expect(onError).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1000)
    flush()
    expect(onFrame).toHaveBeenCalledTimes(2)
    hook.stopCamera()
    flush()
    expect(sources[0].track.stop).toHaveBeenCalledOnce()
    flush()
    expect(vi.getTimerCount()).toBe(0)
  })

  it("releases resources and removes device-change listeners on unmount", async () => {
    const removed = vi.spyOn(media, "removeEventListener")
    await hook.startCamera(opts())
    dispose()
    flush()
    expect(sources[0].track.stop).toHaveBeenCalledOnce()
    flush()
    expect(removed).toHaveBeenCalledWith("devicechange", expect.any(Function))
    flush()
    expect(vi.getTimerCount()).toBe(0)
  })
})
