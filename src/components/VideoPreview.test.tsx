import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import VideoPreview from "./VideoPreview"

vi.mock("@/i18n", () => ({
  T: (props: { children?: unknown }) => props.children,
  msg: (value: string) => value,
  useT: () => (value: string) => value,
}))

afterEach(cleanup)

const cameras = [
  { deviceId: "front", label: "Front camera" },
  { deviceId: "back", label: "Back camera" },
]

function harness(initialCameraOn = true) {
  const [cameraOn, setCameraOn] = createSignal(initialCameraOn)
  const [video, setVideo] = createSignal<HTMLVideoElement | null>(null)
  const [busy, setBusy] = createSignal(false)
  const [available, setAvailable] = createSignal(true)
  const [devices, setDevices] = createSignal(cameras)
  const [selected, setSelected] = createSignal("front")
  const selectCamera = vi.fn()
  const flipCamera = vi.fn()
  const result = render(() => (
    <VideoPreview
      cameraOn={cameraOn()}
      cameraBusy={busy()}
      cameraAvailable={available()}
      cameras={devices()}
      selectedCameraId={selected()}
      getVideoElement={video}
      selectCamera={selectCamera}
      flipCamera={flipCamera}
    />
  ))
  return {
    ...result,
    setCameraOn,
    setVideo,
    setBusy,
    setAvailable,
    setDevices,
    setSelected,
    selectCamera,
    flipCamera,
  }
}

describe("live camera preview", () => {
  it("keeps the video attached when the startup overlay disappears", () => {
    const view = harness()
    view.setBusy(true)
    const video = document.createElement("video")
    view.setVideo(video)
    expect(view.container.querySelector("video")).toBe(video)
    view.setBusy(false)
    expect(screen.queryByRole("status")).toBeNull()
    expect(view.container.querySelector("video")).toBe(video)
    view.setBusy(true)
    expect(view.container.querySelector("video")).toBe(video)
  })

  it("attaches an already-ready video when the conditional preview mounts", () => {
    const view = harness(false)
    const video = document.createElement("video")
    view.setVideo(video)
    expect(view.container.querySelector("video")).toBeNull()
    view.setCameraOn(true)
    expect(view.container.querySelector("video")).toBe(video)
  })

  it("reattaches the current video when the preview is hidden and shown again", () => {
    const view = harness(false)
    const video = document.createElement("video")
    view.setVideo(video)
    view.setCameraOn(true)
    const originalContainer = video.parentNode
    view.setCameraOn(false)
    expect(video.parentNode).toBeNull()
    view.setCameraOn(true)
    expect(view.container.querySelector("video")).toBe(video)
    expect(video.parentNode).not.toBe(originalContainer)
    view.unmount()
    expect(video.parentNode).toBeNull()
  })

  it("attaches a video delivered after camera startup, preserves the complete frame, and cleans up replacements", () => {
    const view = harness()
    const first = document.createElement("video")
    view.setVideo(first)
    expect(view.container.querySelector("video")).toBe(first)
    expect(first.classList.contains("object-contain")).toBe(true)
    expect(first.style.transform).toBe("none")
    expect(screen.getByText("What Ditto sees")).toBeVisible()
    const second = document.createElement("video")
    view.setVideo(second)
    expect(first.parentNode).toBeNull()
    expect(view.container.querySelector("video")).toBe(second)
    view.setCameraOn(false)
    expect(screen.queryByLabelText("Live camera preview")).toBeNull()
    expect(second.parentNode).toBeNull()
  })

  it("offers accessible mobile flipping and a labeled desktop camera selector", () => {
    const view = harness()
    const flip = screen.getByRole("button", { name: "Flip camera" })
    expect(flip).toHaveClass("h-11", "w-11")
    fireEvent.click(flip)
    expect(view.flipCamera).toHaveBeenCalledOnce()
    const selector = screen.getByRole("combobox", { name: "Camera" })
    fireEvent.change(selector, { target: { value: "back" } })
    expect(view.selectCamera).toHaveBeenCalledExactlyOnceWith("back")
    view.setBusy(true)
    expect(screen.getByRole("status")).toHaveTextContent("Starting camera…")
    expect(flip).toBeDisabled()
    expect(selector).toBeDisabled()
    view.setBusy(false)
    view.setAvailable(false)
    expect(flip).toBeDisabled()
    expect(selector).toBeDisabled()
  })

  it("keeps the selected lens label when device enumeration refreshes after a mobile flip", () => {
    const view = harness()
    const selector = screen.getByRole("combobox", {
      name: "Camera",
    }) as HTMLSelectElement
    view.setSelected("back")
    expect(selector.value).toBe("back")
    view.setDevices(cameras.map((camera) => ({ ...camera })))
    expect(selector.value).toBe("back")
    expect(selector.selectedOptions[0].textContent).toBe("Back camera")
  })

  it("does not offer camera switching for a single-camera device", () => {
    render(() => (
      <VideoPreview
        cameraOn
        cameraBusy={false}
        cameraAvailable
        cameras={[cameras[0]]}
        selectedCameraId="front"
        getVideoElement={() => null}
        selectCamera={vi.fn()}
        flipCamera={vi.fn()}
      />
    ))
    expect(screen.queryByRole("button", { name: "Flip camera" })).toBeNull()
    expect(screen.queryByRole("combobox")).toBeNull()
  })
})
