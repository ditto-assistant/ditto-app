import { flush } from "solid-js"
import { readFileSync } from "node:fs"
import { cleanup, render, screen, waitFor } from "@solidjs/testing-library"
import { type Component, createSignal, onSettled, Show } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import { LazyShow } from "@/lib/LazyShow"
import {
  MediaViewerModalScope,
  MediaViewerProvider,
  useMediaViewer,
} from "./useImageViewer"

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe("eager media viewer modal lifetime", () => {
  it.each([true, false])(
    "releases only owned media on close before the lazy module mounts (owned=%s)",
    (owned) => {
      const revoke = vi
        .spyOn(URL, "revokeObjectURL")
        .mockImplementation(() => {})
      const [opened, setOpened] = createSignal(true)
      let viewer!: ReturnType<typeof useMediaViewer>
      const Harness = () => {
        viewer = useMediaViewer()
        onSettled(() => {
          viewer.setMediaUrl("blob:cold-preview", { ownedObjectURL: owned })
        })
        return (
          <Show when={opened()}>
            <MediaViewerModalScope>
              <LazyShow
                load={() => new Promise<{ default: Component }>(() => {})}
                fallback={<div>Loading viewer</div>}
              >
                {(Viewer) => <Viewer />}
              </LazyShow>
            </MediaViewerModalScope>
          </Show>
        )
      }
      render(() => (
        <MediaViewerProvider>
          <Harness />
        </MediaViewerProvider>
      ))
      flush()
      expect(screen.getByText("Loading viewer")).toBeInTheDocument()
      setOpened(false)
      if (owned) {
        flush()
        expect(revoke).toHaveBeenCalledExactlyOnceWith("blob:cold-preview")
        flush()
        expect(viewer.mediaUrl()).toBe("")
      } else {
        flush()
        expect(revoke).not.toHaveBeenCalled()
        flush()
        expect(viewer.mediaUrl()).toBe("blob:cold-preview")
      }
    }
  )

  it("retains owned media through the skeleton-to-loaded transition and releases it once on close", async () => {
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {})
    const [opened, setOpened] = createSignal(true)
    let resolveModule!: (module: { default: Component }) => void
    const load = () =>
      new Promise<{ default: Component }>((resolve) => {
        resolveModule = resolve
      })
    const Harness = () => {
      const viewer = useMediaViewer()
      onSettled(() => {
        viewer.setMediaUrl("blob:loaded-preview", { ownedObjectURL: true })
      })
      return (
        <Show when={opened()}>
          <MediaViewerModalScope>
            <LazyShow load={load} fallback={<div>Loading viewer</div>}>
              {(Viewer) => <Viewer />}
            </LazyShow>
          </MediaViewerModalScope>
        </Show>
      )
    }
    render(() => (
      <MediaViewerProvider>
        <Harness />
      </MediaViewerProvider>
    ))
    flush()
    expect(screen.getByText("Loading viewer")).toBeInTheDocument()
    resolveModule({ default: () => <div>Loaded viewer</div> })
    await screen.findByText("Loaded viewer")
    flush()
    expect(revoke).not.toHaveBeenCalled()
    setOpened(false)
    await waitFor(() =>
      expect(revoke).toHaveBeenCalledExactlyOnceWith("blob:loaded-preview")
    )
  })
})

it("installs the eager ownership scope around the simulator lazy image viewer", () => {
  const source = readFileSync("src/simulator/SimulatorEntry.tsx", "utf8")
  const registryEntry = source.slice(
    source.indexOf("[ModalId.imageViewer]:"),
    source.indexOf("[ModalId.memoryNodeViewer]:")
  )
  flush()
  expect(registryEntry.indexOf("<MediaViewerModalScope>")).toBeGreaterThan(0)
  flush()
  expect(registryEntry.indexOf("<MediaViewerModalScope>")).toBeLessThan(
    registryEntry.indexOf("<LazyShow")
  )
  flush()
  expect(registryEntry).toContain("</MediaViewerModalScope>")
})
