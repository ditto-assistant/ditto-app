import { createRouter } from "@solidjs/router"
import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { LibraryImageRoute } from "./LibraryImageRoute"

const mocks = vi.hoisted(() => ({
  surface: vi.fn<() => string>(),
  artifacts: vi.fn<() => { id: string }[]>(),
  pending: vi.fn<() => boolean>(),
  image: vi.fn<() => string | undefined>(),
  open: vi.fn<(file: { id: string }) => void>(),
  close: vi.fn<() => void>(),
}))

vi.mock("@/components/files/FilesDirectory", () => ({
  useFilesDirectory: () => ({
    artifacts: mocks.artifacts,
    categoryPending: mocks.pending,
    openArtifact: mocks.open,
  }),
}))
vi.mock("@/hooks/useHomeScreen", () => ({
  filesMemoryView: () => "closed",
  filesRouteState: () => ({ artifactId: null }),
}))
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({ surface: mocks.surface }),
}))
vi.mock("@/hooks/useImageViewer", () => ({
  useImageViewer: () => ({
    mediaMetadata: () => ({ artifact: { id: mocks.image() } }),
  }),
}))
vi.mock("@/hooks/useModal", () => ({
  ModalId: { imageViewer: 1 },
  useModal: () => ({
    getModalState: () => (mocks.image() ? {} : undefined),
    createCloseHandler: () => mocks.close,
  }),
}))

const search = () => window.location.search

function start(url: string, options: { pending?: boolean } = {}) {
  window.history.replaceState(null, "", url)
  const [image, setImage] = createSignal<string | undefined>()
  const [surface, setSurface] = createSignal("files")
  const [pending, setPending] = createSignal(options.pending ?? false)
  mocks.image.mockImplementation(image)
  mocks.surface.mockImplementation(surface)
  mocks.pending.mockImplementation(pending)
  mocks.artifacts.mockImplementation(() =>
    pending() ? [] : [{ id: "one" }, { id: "two" }]
  )
  mocks.open.mockImplementation((file) => setImage(file.id))
  mocks.close.mockImplementation(() => setImage(undefined))
  const Router = createRouter({
    routes: [{ path: "*", component: LibraryImageRoute }],
  })
  render(() => <Router />)
  flush()
  const show = (id: string | undefined) => {
    setImage(id)
    flush()
  }
  return { image, show, setSurface, setPending }
}

beforeEach(() => vi.clearAllMocks())
afterEach(cleanup)

describe("Library image in the address (DITTO-3186)", () => {
  it("closes the viewer on Back, after paging too, and opens it on Forward", async () => {
    const { image, show } = start("/files/images")
    const entries = window.history.length
    show("one")
    await waitFor(() => expect(search()).toBe("?image=one"))
    show("two")
    await waitFor(() => expect(search()).toBe("?image=two"))
    expect(window.history.length).toBe(entries + 1)

    window.history.back()
    await waitFor(() => expect(image()).toBeUndefined())
    expect(window.location.pathname + search()).toBe("/files/images")

    window.history.forward()
    await waitFor(() => expect(image()).toBe("two"))
    expect(search()).toBe("?image=two")
  })

  it("removes its history entry when the viewer is closed", async () => {
    const { show } = start("/files/images")
    show("one")
    await waitFor(() => expect(search()).toBe("?image=one"))
    show(undefined)
    await waitFor(() => expect(search()).toBe(""))
    expect(mocks.open).not.toHaveBeenCalled()
  })

  it("opens a linked image once the files load, and stays in the Library on close", async () => {
    const { image, show, setPending } = start("/files/images?image=two", {
      pending: true,
    })
    expect(mocks.open).not.toHaveBeenCalled()
    setPending(false)
    await waitFor(() => expect(image()).toBe("two"))
    show(undefined)
    await waitFor(() => expect(search()).toBe(""))
    expect(window.location.pathname).toBe("/files/images")
    expect(mocks.open).toHaveBeenCalledTimes(1)
  })

  it("hands an image that is not listed to the file preview", async () => {
    start("/files/images?image=older")
    await waitFor(() => expect(search()).toBe("?artifact=older"))
    expect(mocks.open).not.toHaveBeenCalled()
  })

  it("closes the viewer when navigation leaves the Library", async () => {
    const { image, show, setSurface } = start("/files/images")
    show("one")
    await waitFor(() => expect(search()).toBe("?image=one"))
    setSurface("chat")
    await waitFor(() => expect(image()).toBeUndefined())
  })

  it("leaves images opened outside the Library alone", () => {
    const { show, setSurface } = start("/chat")
    setSurface("chat")
    flush()
    show("one")
    expect(search()).toBe("")
  })
})
