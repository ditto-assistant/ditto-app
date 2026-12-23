import { flush } from "solid-js"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal, Show } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import ImageViewer from "@/components/modals/ImageViewer"
import { ImageViewerProvider, useImageViewer } from "./useImageViewer"
import { useImageViewerHandler } from "./useImageViewerHandler"

const modal = vi.hoisted(() => ({ open: vi.fn(), close: vi.fn() }))
vi.mock("@/hooks/useModal", () => ({
  ModalId: { imageViewer: 1 },
  DEFAULT_MODAL_STATE: { zIndex: 1 },
  useModal: () => ({
    createOpenHandler: () => modal.open,
    createCloseHandler: () => modal.close,
    createBringToFrontHandler: () => () => {},
    getModalState: () => ({ zIndex: 1 }),
  }),
}))
vi.mock("@/hooks/useUser", () => ({
  useUser: () => ({ isPending: false, data: {} }),
}))
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }))
vi.mock("@/firebaseConfig", () => ({
  getAPIBaseURL: () => "https://api.example.test",
}))
vi.mock("@/components/PdfPreview", () => ({ default: () => <div>PDF</div> }))
vi.mock("@/components/MarkdownRenderer", () => ({
  default: (props: any) => <article>{props.children}</article>,
}))

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    }
  )
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
    width: 100,
    height: 44,
    top: 0,
    left: 0,
    right: 100,
    bottom: 44,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe("image viewer opener focus", () => {
  it("restores the captured file button after focus moves before mount and gallery navigation", async () => {
    let viewer!: ReturnType<typeof useImageViewer>
    const Harness = () => {
      viewer = useImageViewer()
      const { handleImageClick } = useImageViewerHandler()
      const [opened, setOpened] = createSignal(false)
      const gallery = [
        { url: "/first.png", filename: "First.png" },
        { url: "/second.png", filename: "Second.png" },
      ]
      modal.open.mockImplementation(() => {
        // Lazy loading or browser isolation can move focus before Modal mounts.
        ;(document.activeElement as HTMLElement).blur()
        setOpened(true)
      })
      modal.close.mockImplementation(() => setOpened(false))
      return (
        <>
          <button
            onClick={() =>
              handleImageClick(gallery[0].url, { ...gallery[0], gallery })
            }
          >
            Open file
          </button>
          <Show when={opened()}>
            <ImageViewer />
          </Show>
        </>
      )
    }
    const { container } = render(() => (
      <ImageViewerProvider>
        <Harness />
      </ImageViewerProvider>
    ))
    container.id = "root"
    const opener = screen.getByRole("button", { name: "Open file" })
    opener.focus()
    fireEvent.click(opener)
    await screen.findByRole("dialog", { name: "First.png" })
    flush()
    expect(viewer.returnFocusTo()).toBe(opener)
    fireEvent.click(screen.getByRole("button", { name: "Next image" }))
    flush()
    expect(viewer.returnFocusTo()).toBe(opener)
    fireEvent.keyDown(
      screen.getByRole("button", { name: "Close image viewer" }),
      { key: "Escape" }
    )
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    )
    await waitFor(() => expect(opener).toHaveFocus())
    flush()
    expect(viewer.returnFocusTo()).toBeNull()
  })
  it("returns to the durable trigger when a menu item opens the viewer", async () => {
    const Harness = () => {
      const { handleImageClick } = useImageViewerHandler()
      const [menuOpen, setMenuOpen] = createSignal(true)
      const [opened, setOpened] = createSignal(false)
      modal.open.mockImplementation(() => {
        setMenuOpen(false)
        setOpened(true)
      })
      modal.close.mockImplementation(() => setOpened(false))
      return (
        <>
          <button id="file-menu-trigger">File actions</button>
          <Show when={menuOpen()}>
            <div role="menu" aria-labelledby="file-menu-trigger">
              <button
                role="menuitem"
                onClick={() =>
                  handleImageClick("/image.png", { filename: "Photo.png" })
                }
              >
                Open
              </button>
            </div>
          </Show>
          <Show when={opened()}>
            <ImageViewer />
          </Show>
        </>
      )
    }
    const { container } = render(() => (
      <ImageViewerProvider>
        <Harness />
      </ImageViewerProvider>
    ))
    container.id = "root"
    const trigger = screen.getByRole("button", { name: "File actions" })
    const item = screen.getByRole("menuitem", { name: "Open" })
    item.focus()
    fireEvent.click(item)
    await screen.findByRole("dialog", { name: "Photo.png" })
    flush()
    expect(item).not.toBeInTheDocument()
    fireEvent.keyDown(
      screen.getByRole("button", { name: "Close image viewer" }),
      { key: "Escape" }
    )
    await waitFor(() => expect(trigger).toHaveFocus())
  })
})
