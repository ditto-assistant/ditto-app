import { createRoot } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useLiveModeCamera } from "./useLiveModeCamera"

let lastVideoTracks: Array<{
  stop: ReturnType<typeof vi.fn>
}>
let getUserMedia: ReturnType<typeof vi.fn>
let originalCreateElement: typeof document.createElement

function createMockMediaStream(): MediaStream {
  const tracks = [
    {
      stop: vi.fn(),
    },
  ]
  lastVideoTracks = tracks

  return {
    getVideoTracks: () => tracks,
    getTracks: () => tracks,
  } as unknown as MediaStream
}

function mockVideoElement(): HTMLVideoElement {
  const element = originalCreateElement("video")
  element.play = vi.fn(async () => {}) as typeof element.play
  Object.defineProperty(element, "readyState", {
    configurable: true,
    get: () => HTMLMediaElement.HAVE_CURRENT_DATA,
  })
  return element
}

function runLiveModeCamera(): {
  camera: ReturnType<typeof useLiveModeCamera>
  dispose: () => void
} {
  let camera!: ReturnType<typeof useLiveModeCamera>
  const dispose = createRoot((rootDispose) => {
    camera = useLiveModeCamera()
    return rootDispose
  })

  return { camera, dispose }
}

describe("useLiveModeCamera", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    lastVideoTracks = []
    getUserMedia = vi.fn(async () => createMockMediaStream())
    originalCreateElement = document.createElement.bind(document)

    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia,
      },
    })

    vi.spyOn(document, "createElement").mockImplementation(
      (tagName: string, options?: ElementCreationOptions) => {
        if (tagName === "video") {
          return mockVideoElement()
        }
        if (tagName === "canvas") {
          const canvas = originalCreateElement("canvas")
          canvas.getContext = vi.fn(() => ({
            drawImage: vi.fn(),
          })) as unknown as typeof canvas.getContext
          canvas.toDataURL = vi.fn(
            () => "data:image/jpeg;base64,ZmFrZQ=="
          ) as typeof canvas.toDataURL
          return canvas
        }
        return originalCreateElement(tagName, options)
      }
    )
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it("starts the camera with the default front-facing mode", async () => {
    const { camera, dispose } = runLiveModeCamera()
    const onFrame = vi.fn()

    await camera.startCamera({ onFrame })

    expect(getUserMedia).toHaveBeenCalledWith({
      video: {
        width: 640,
        height: 480,
        facingMode: "user",
      },
    })
    expect(camera.cameraOn()).toBe(true)
    expect(camera.stream()).not.toBeNull()
    expect(camera.facingMode()).toBe("user")
    dispose()
  })

  it("captures frames on an interval while the camera is active", async () => {
    const { camera, dispose } = runLiveModeCamera()
    const onFrame = vi.fn()

    await camera.startCamera({ onFrame })
    vi.advanceTimersByTime(1000)

    expect(onFrame).toHaveBeenCalledWith("ZmFrZQ==", "image/jpeg")
    dispose()
  })

  it("cleans up when camera startup fails", async () => {
    getUserMedia.mockRejectedValueOnce(new Error("permission denied"))
    const { camera, dispose } = runLiveModeCamera()

    await expect(camera.startCamera({ onFrame: vi.fn() })).rejects.toThrow(
      "permission denied"
    )
    dispose()

    expect(camera.cameraOn()).toBe(false)
    expect(camera.stream()).toBeNull()
  })

  it("stops tracks and clears state when the camera is turned off", async () => {
    const { camera, dispose } = runLiveModeCamera()

    await camera.startCamera({ onFrame: vi.fn() })
    camera.stopCamera()
    dispose()

    expect(lastVideoTracks[0]?.stop).toHaveBeenCalled()
    expect(camera.cameraOn()).toBe(false)
    expect(camera.stream()).toBeNull()
  })

  it("flips between front and back cameras", async () => {
    const { camera, dispose } = runLiveModeCamera()

    await camera.startCamera({ onFrame: vi.fn() })
    await camera.flipCamera()

    expect(getUserMedia).toHaveBeenLastCalledWith({
      video: {
        width: 640,
        height: 480,
        facingMode: "environment",
      },
    })
    expect(camera.facingMode()).toBe("environment")
    expect(camera.cameraOn()).toBe(true)
    expect(camera.stream()).not.toBeNull()
    dispose()
  })

  it("turns the camera off when flip fails", async () => {
    const { camera, dispose } = runLiveModeCamera()

    await camera.startCamera({ onFrame: vi.fn() })
    getUserMedia.mockRejectedValueOnce(new Error("no back camera"))

    await expect(camera.flipCamera()).rejects.toThrow("Failed to switch camera")
    dispose()

    expect(camera.cameraOn()).toBe(false)
    expect(camera.stream()).toBeNull()
    expect(camera.facingMode()).toBe("user")
  })

  it("ignores concurrent flip requests while a flip is in progress", async () => {
    let resolveFlip: ((stream: MediaStream) => void) | undefined
    getUserMedia
      .mockResolvedValueOnce(createMockMediaStream())
      .mockImplementationOnce(
        () =>
          new Promise<MediaStream>((resolve) => {
            resolveFlip = resolve
          })
      )

    const { camera, dispose } = runLiveModeCamera()
    await camera.startCamera({ onFrame: vi.fn() })

    const firstFlip = camera.flipCamera()
    const secondFlip = camera.flipCamera()

    resolveFlip?.(createMockMediaStream())
    await firstFlip
    await secondFlip
    dispose()

    expect(getUserMedia).toHaveBeenCalledTimes(2)
  })
})
