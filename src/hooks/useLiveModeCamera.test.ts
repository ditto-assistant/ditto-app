import { cleanup, render } from "@solidjs/testing-library"
import { createComponent } from "solid-js/web"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useLiveModeCamera } from "./useLiveModeCamera"

function createMockTrack() {
  return { stop: vi.fn() }
}

function createMockMediaStream(): MediaStream {
  const tracks = [createMockTrack(), createMockTrack()]
  return {
    getTracks: () => tracks,
  } as unknown as MediaStream
}

function renderLiveModeCamera(): () => ReturnType<typeof useLiveModeCamera> {
  let camera!: ReturnType<typeof useLiveModeCamera>

  const Harness = () => {
    camera = useLiveModeCamera()
    return null
  }

  render(() => createComponent(Harness, {}))
  return () => camera
}

describe("useLiveModeCamera", () => {
  let getUserMedia: ReturnType<typeof vi.fn>
  let playMock: ReturnType<typeof vi.fn>
  let currentStream: MediaStream | null

  beforeEach(() => {
    currentStream = null
    getUserMedia = vi.fn(async () => {
      currentStream = createMockMediaStream()
      return currentStream
    })
    playMock = vi.fn(async () => {})

    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia },
    })

    // jsdom does not implement HTMLMediaElement.play()/canvas 2D context.
    HTMLVideoElement.prototype.play = playMock as unknown as () => Promise<void>
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage: vi.fn(),
    } as unknown as CanvasRenderingContext2D)
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue(
      "data:image/jpeg;base64,ZmFrZQ=="
    )
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  // The hook creates its <video> off-DOM via document.createElement, so we
  // capture it by spying on createElement rather than querying the DOM.
  function spyOnCreatedVideo(): () => HTMLVideoElement | undefined {
    let created: HTMLVideoElement | undefined
    const realCreateElement = document.createElement.bind(document)
    vi.spyOn(document, "createElement").mockImplementation(
      (tagName: string) => {
        const el = realCreateElement(tagName)
        if (tagName === "video") created = el as HTMLVideoElement
        return el
      }
    )
    return () => created
  }

  // Simulates the video element firing "loadeddata" once its srcObject is
  // set, mirroring real browser behavior after getUserMedia() resolves.
  function fireLoadedData(video: HTMLVideoElement) {
    video.dispatchEvent(new Event("loadeddata"))
  }

  it("exposes no video element until getUserMedia + loadeddata resolve", async () => {
    const getCreatedVideo = spyOnCreatedVideo()
    const camera = renderLiveModeCamera()
    expect(camera().videoElement()).toBeNull()
    expect(camera().cameraOn()).toBe(false)

    const startPromise = camera().startCamera({ onFrame: vi.fn() })

    // cameraOn should flip immediately (optimistic), before the stream
    // resolves, but the DOM video element must not appear until later.
    await Promise.resolve()
    expect(camera().cameraOn()).toBe(true)
    expect(camera().videoElement()).toBeNull()

    await Promise.resolve()
    await Promise.resolve()
    const pendingVideo = getCreatedVideo()
    expect(pendingVideo).toBeTruthy()
    expect(camera().videoElement()).toBeNull()
    fireLoadedData(pendingVideo!)

    await startPromise

    expect(camera().videoElement()).not.toBeNull()
    expect(camera().videoElement()).toBe(pendingVideo)
    expect(camera().videoElement()?.srcObject).toBe(currentStream)
    expect(camera().videoElement()?.muted).toBe(true)
    expect(camera().videoElement()?.playsInline).toBe(true)
    expect(camera().videoElement()?.autoplay).toBe(true)
    expect(playMock).toHaveBeenCalled()
  })

  it("attaches the video element to the document before loadeddata fires, so browsers actually decode frames", async () => {
    // WebKit/Chromium can resolve play() on a fully detached <video> without
    // ever decoding real frames, leaving the preview black. The element must
    // be connected to the document immediately on creation, not only once
    // VideoPreview later moves it into the visible container.
    const getCreatedVideo = spyOnCreatedVideo()
    const camera = renderLiveModeCamera()
    camera().startCamera({ onFrame: vi.fn() })

    await Promise.resolve()
    await Promise.resolve()
    const pendingVideo = getCreatedVideo()!

    // Attached before loadeddata/play() resolve.
    expect(pendingVideo.isConnected).toBe(true)
  })

  it("detaches the video element from the document on stopCamera", async () => {
    const getCreatedVideo = spyOnCreatedVideo()
    const camera = renderLiveModeCamera()
    const startPromise = camera().startCamera({ onFrame: vi.fn() })
    await Promise.resolve()
    await Promise.resolve()
    const video = getCreatedVideo()!
    fireLoadedData(video)
    await startPromise

    expect(video.isConnected).toBe(true)

    camera().stopCamera()

    expect(video.isConnected).toBe(false)
    expect(video.srcObject).toBeNull()
  })

  it("stops tracks and clears the video element on stopCamera", async () => {
    const getCreatedVideo = spyOnCreatedVideo()
    const camera = renderLiveModeCamera()
    const startPromise = camera().startCamera({ onFrame: vi.fn() })
    await Promise.resolve()
    await Promise.resolve()
    fireLoadedData(getCreatedVideo()!)
    await startPromise

    const stream = currentStream!
    camera().stopCamera()

    expect(camera().videoElement()).toBeNull()
    expect(camera().cameraOn()).toBe(false)
    for (const track of stream.getTracks()) {
      expect(track.stop).toHaveBeenCalled()
    }
  })

  it("tears down the stream if stopCamera runs before getUserMedia resolves", async () => {
    let resolveGetUserMedia!: (stream: MediaStream) => void
    getUserMedia = vi.fn(
      () =>
        new Promise<MediaStream>((resolve) => {
          resolveGetUserMedia = resolve
        })
    )
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia },
    })

    const camera = renderLiveModeCamera()
    const startPromise = camera().startCamera({ onFrame: vi.fn() })
    expect(camera().cameraOn()).toBe(true)

    camera().stopCamera()
    expect(camera().cameraOn()).toBe(false)

    const staleStream = createMockMediaStream()
    resolveGetUserMedia(staleStream)
    await startPromise

    // The late-arriving stream must be torn down, not attached.
    expect(camera().videoElement()).toBeNull()
    for (const track of staleStream.getTracks()) {
      expect(track.stop).toHaveBeenCalled()
    }
  })

  it("propagates getUserMedia errors and resets cameraOn", async () => {
    const permissionError = new DOMException(
      "Permission denied",
      "NotAllowedError"
    )
    getUserMedia = vi.fn(async () => {
      throw permissionError
    })
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia },
    })

    const camera = renderLiveModeCamera()
    await expect(camera().startCamera({ onFrame: vi.fn() })).rejects.toBe(
      permissionError
    )

    expect(camera().cameraOn()).toBe(false)
    expect(camera().videoElement()).toBeNull()
  })
})
