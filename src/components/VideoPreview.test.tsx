import { cleanup, render } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, describe, expect, it } from "vitest"
import VideoPreview from "./VideoPreview"

describe("VideoPreview", () => {
  afterEach(() => {
    cleanup()
  })

  it("attaches the video element once the accessor produces one, even after mount", async () => {
    // Mirrors the real hook: camera turns on before getUserMedia() resolves,
    // so the accessor starts out null and only later returns the element.
    const [videoElement, setVideoElement] =
      createSignal<HTMLVideoElement | null>(null)

    const { container } = render(() => (
      <VideoPreview cameraOn={true} videoElement={videoElement} />
    ))

    expect(container.querySelector("video")).toBeNull()

    const video = document.createElement("video")
    setVideoElement(video)

    await Promise.resolve()

    expect(container.contains(video)).toBe(true)
    expect(video.className).toContain("object-cover")
  })

  it("clears the hook's off-screen inline styles when moving the element into the visible preview", async () => {
    // useLiveModeCamera keeps the video attached off-screen (position:fixed,
    // 1px, opacity:0) from creation so browsers decode real frames before the
    // preview is visible. VideoPreview must strip that leftover styling,
    // otherwise the element stays invisible after being moved here.
    const video = document.createElement("video")
    video.style.position = "fixed"
    video.style.width = "1px"
    video.style.height = "1px"
    video.style.opacity = "0"
    video.style.pointerEvents = "none"
    document.body.appendChild(video)

    const [videoElement, setVideoElement] =
      createSignal<HTMLVideoElement | null>(null)

    render(() => <VideoPreview cameraOn={true} videoElement={videoElement} />)

    setVideoElement(video)
    await Promise.resolve()

    expect(video.style.opacity).toBe("")
    expect(video.style.position).toBe("")
    expect(video.style.width).toBe("")
    expect(video.style.transform).toBe("scaleX(-1)")
  })

  it("detaches the previous element when the accessor produces a new one", async () => {
    const videoA = document.createElement("video")
    const videoB = document.createElement("video")
    const [videoElement, setVideoElement] =
      createSignal<HTMLVideoElement | null>(videoA)

    const { container } = render(() => (
      <VideoPreview cameraOn={true} videoElement={videoElement} />
    ))

    expect(container.contains(videoA)).toBe(true)

    setVideoElement(videoB)
    await Promise.resolve()

    expect(container.contains(videoA)).toBe(false)
    expect(container.contains(videoB)).toBe(true)
  })

  it("removes the video element when the accessor goes back to null", async () => {
    const video = document.createElement("video")
    const [videoElement, setVideoElement] =
      createSignal<HTMLVideoElement | null>(video)

    const { container } = render(() => (
      <VideoPreview cameraOn={true} videoElement={videoElement} />
    ))

    expect(container.contains(video)).toBe(true)

    setVideoElement(null)
    await Promise.resolve()

    expect(container.contains(video)).toBe(false)
  })
})
