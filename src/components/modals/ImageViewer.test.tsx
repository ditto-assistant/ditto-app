import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { flush, onSettled } from "solid-js"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal, Show } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ImageViewerProvider, useImageViewer } from "@/hooks/useImageViewer"
import ImageViewer, { declaresNonImageType } from "./ImageViewer"

const authenticatedFetch = vi.hoisted(() => vi.fn())
const contentFetch = vi.hoisted(() => vi.fn())
vi.mock("@/api/agentArtifacts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/agentArtifacts")>()),
  fetchAgentArtifactContent: contentFetch,
}))
const submitPairFeedback = vi.hoisted(() => vi.fn())
vi.mock("@/api/pairFeedback", () => ({
  submitPairFeedback,
  deletePairFeedback: vi.fn(),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-1" }) }),
}))
const closeViewer = vi.hoisted(() => vi.fn())
const retryGallery = vi.fn()
vi.mock("@/firebaseConfig", () => ({
  getAPIBaseURL: () => "https://api.example.test",
}))
vi.mock("@/lib/fetch", () => ({ fetchWithDittoHeaders: authenticatedFetch }))
vi.mock("@/components/modals/Modal", () => ({
  default: (props: any) => (
    <section>
      <Show
        when={props.headerOverride?.("viewer-title", closeViewer)}
        fallback={
          <>
            <h1>{props.title}</h1>
            {props.headerRightContent}
          </>
        }
      >
        {(header) => header()}
      </Show>
      {props.children}
    </section>
  ),
}))
vi.mock("@/components/PdfPreview", () => ({
  default: () => <div>PDF content</div>,
}))
vi.mock("@/components/MarkdownRenderer", () => ({
  default: (props: any) => <article>{props.children}</article>,
}))

function Controls() {
  const viewer = useImageViewer()
  return (
    <>
      <button
        onClick={() =>
          viewer.setMediaUrl("https://storage.example/download?id=1", {
            contentType: "text/markdown",
            filename: "pasted.md",
          })
        }
      >
        Open Markdown
      </button>
      <button
        onClick={() =>
          viewer.setMediaUrl("https://storage.example/NOTES.MD?signature=test")
        }
      >
        Open old Markdown
      </button>
      <button
        onClick={() =>
          viewer.setMediaUrl("https://api.example.test/download/2", {
            contentType: "text/csv",
          })
        }
      >
        Open CSV
      </button>
      <button
        onClick={() =>
          viewer.setMediaUrl("https://api.example.test/download/3", {
            contentType: "application/json",
            filename: "ledger.json",
          })
        }
      >
        Open JSON
      </button>
      <button
        onClick={() =>
          viewer.setMediaUrl(
            "https://storage.example/RECORDS.JSON?signature=test"
          )
        }
      >
        Open old JSON
      </button>
      <button
        onClick={() =>
          viewer.setMediaUrl("https://api.example.test/download/4", {
            contentType: "text/vtt",
          })
        }
      >
        Open subtitles
      </button>
      <button
        onClick={() => viewer.setMediaUrl("https://storage.example/photo.png")}
      >
        Open image
      </button>
      <button
        onClick={() =>
          viewer.setMediaUrl("https://storage.example/expired.png", {
            filename: "Artifact image",
            artifact: { id: "image-1", agentId: "main", kg: "" },
          })
        }
      >
        Open artifact image
      </button>
      <button
        onClick={() =>
          viewer.setMediaUrl("https://storage.example/bird.png", {
            contentType: "image/png",
            artifact: {
              id: "image-3",
              agentId: "main",
              kg: "",
              path: "generated-images/bird.png",
              artifactType: "image_generation",
              sourcePairID: "pair-3",
            },
          })
        }
      >
        Open generated image
      </button>
      <button
        onClick={() =>
          viewer.setMediaUrl("https://storage.example/expired.png", {
            contentType: "image/png",
            filename: "Other artifact",
            artifact: { agentId: "main", id: "image-2", kg: "" },
          })
        }
      >
        Open same URL artifact
      </button>
      <button
        onClick={() => viewer.setMediaUrl("https://storage.example/next.png")}
      >
        Open next image
      </button>
      <button
        onClick={() =>
          viewer.setMediaGallery(
            "chat-gallery",
            [
              { url: "https://storage.example/wide.png", filename: "Wide" },
              {
                url: "https://storage.example/portrait.png",
                filename: "Portrait",
              },
            ],
            0
          )
        }
      >
        Open chat gallery
      </button>
      <button
        onClick={() => {
          viewer.setMediaGallery(
            "retry-gallery",
            [
              { url: "https://storage.example/wide.png", filename: "Wide" },
              { url: "", filename: "Offscreen", retry: retryGallery },
            ],
            1
          )
          viewer.updateMediaGalleryItem("retry-gallery", 1, "", true)
        }}
      >
        Open failing chat gallery
      </button>
      <ImageViewer />
    </>
  )
}
const setup = () =>
  render(() => (
    <ImageViewerProvider>
      <Controls />
    </ImageViewerProvider>
  ))

let resize = () => {}
beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        resize = callback
      }
      observe() {}
      disconnect() {}
    }
  )
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  vi.restoreAllMocks()
})

describe("declaresNonImageType", () => {
  it.each([
    ["", false],
    ["application/octet-stream", false],
    ["image/jpeg", false],
    [" IMAGE/PNG; charset=binary ", false],
    // Not MIME types: the memory content kind stored on legacy attachments
    // (DITTO-2388) and other subtype-less values say nothing about the bytes.
    ["image", false],
    ["Image ", false],
    ["jpeg", false],
    ["text/html", true],
    ["text/html; charset=utf-8", true],
    ["application/json", true],
    ["application/pdf", true],
  ])("treats Blob.type %j as a non-image declaration: %s", (type, expected) => {
    expect(declaresNonImageType(type)).toBe(expected)
  })
})

describe("Reporting a generated image (DITTO-4430)", () => {
  it("offers Report on a generated image and stores it on its chat turn", async () => {
    submitPairFeedback.mockResolvedValue({ ok: { success: true } })
    render(() => (
      <QueryClientProvider client={new QueryClient()}>
        <ImageViewerProvider>
          <Controls />
        </ImageViewerProvider>
      </QueryClientProvider>
    ))
    await fireEvent.click(screen.getByText("Open artifact image"))
    expect(
      screen.queryByRole("button", { name: "Report image" })
    ).not.toBeInTheDocument()

    await fireEvent.click(screen.getByText("Open generated image"))
    await fireEvent.click(screen.getByRole("button", { name: "Report image" }))
    await screen.findByRole("dialog", { name: "Report image" })
    await fireEvent.click(screen.getByRole("button", { name: "Submit report" }))
    await waitFor(() =>
      expect(submitPairFeedback).toHaveBeenCalledExactlyOnceWith({
        pairId: "pair-3",
        kgId: "",
        feedbackType: "dislike",
        comment:
          "[FLAG] Reason: inappropriate\nDetails: Generated image: generated-images/bird.png (artifact image-3, agent main)",
      })
    )
    expect(closeViewer).not.toHaveBeenCalled()
  })
})

describe("Authenticated image recovery", () => {
  it.each([
    ["text/html", "", true],
    ["application/json", "", true],
    ["image/png", "", true],
    [" IMAGE/PNG; charset=binary ", "", true],
    [undefined, "", true],
    ["application/octet-stream", "", true],
    ["text/html", "image/png", true],
    ["image/png", "text/html", false],
    // DITTO-2388: chat attachments are stored and served as "image". jsdom's
    // Response normalizes that to an empty Blob.type, while Chromium and
    // WebKit keep "image", so this row checks wiring only; the
    // declaresNonImageType table above is the regression guard.
    ["image", "image", true],
    ["image", "application/json", false],
  ])(
    "validates metadata MIME %s when response MIME is %s (accepted=%s)",
    async (contentType, responseType, accepted) => {
      const createURL = vi
        .spyOn(URL, "createObjectURL")
        .mockReturnValue("blob:validated")
      contentFetch.mockResolvedValue(
        new Response("content", {
          headers: { "Content-Type": responseType },
        })
      )
      const Open = () => {
        const viewer = useImageViewer()
        onSettled(() => {
          viewer.setMediaUrl("https://storage.test/expired.png", {
            contentType,
            filename: "MIME recovery",
            artifact: { agentId: "main", id: "mime-image", kg: "" },
          })
        })
        return <ImageViewer />
      }
      render(() => (
        <ImageViewerProvider>
          <Open />
        </ImageViewerProvider>
      ))
      fireEvent.error(screen.getByAltText("MIME recovery"))
      flush()
      if (accepted) {
        await waitFor(() =>
          expect(screen.getByAltText("MIME recovery")).toHaveAttribute(
            "src",
            "blob:validated"
          )
        )
        expect(createURL).toHaveBeenCalledOnce()
      } else {
        const alert = await screen.findByRole("alert")
        expect(createURL).not.toHaveBeenCalled()
        // The raw parser detail stays technical; copy still comes through
        // toUserFacingError instead of leaking the exception or blaming network.
        expect(alert).toHaveTextContent("It's been logged. Try again")
        expect(alert).not.toHaveTextContent("Artifact content was not")
        expect(alert).not.toHaveTextContent("Check your connection")
      }
    }
  )

  it("recovers an expired artifact URL using its scoped authenticated content", async () => {
    const createURL = vi
      .spyOn(URL, "createObjectURL")
      .mockReturnValue("blob:recovered")
    const revokeURL = vi
      .spyOn(URL, "revokeObjectURL")
      .mockImplementation(() => {})
    contentFetch.mockResolvedValue(
      new Response("image", { headers: { "Content-Type": "image/png" } })
    )
    setup()
    fireEvent.click(screen.getByText("Open artifact image"))
    flush()
    fireEvent.error(screen.getByAltText("Artifact image"))
    flush()
    await waitFor(() =>
      expect(screen.getByAltText("Artifact image")).toHaveAttribute(
        "src",
        "blob:recovered"
      )
    )
    expect(contentFetch).toHaveBeenCalledWith("main", "image-1", {
      kg: "",
      download: true,
      signal: expect.any(AbortSignal),
    })
    expect(createURL).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByText("Open next image"))
    flush()
    expect(revokeURL).toHaveBeenCalledWith("blob:recovered")
  })

  it("reports a recovered image decode failure without blaming the connection", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:decode-error")
    contentFetch.mockResolvedValue(
      new Response("image", { headers: { "Content-Type": "image/png" } })
    )
    setup()
    fireEvent.click(screen.getByText("Open artifact image"))
    flush()
    fireEvent.error(screen.getByAltText("Artifact image"))
    flush()
    await waitFor(() =>
      expect(screen.getByAltText("Artifact image")).toHaveAttribute(
        "src",
        "blob:decode-error"
      )
    )
    fireEvent.error(screen.getByAltText("Artifact image"))
    flush()
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Try downloading the original."
    )
    expect(screen.getByRole("alert")).not.toHaveTextContent(
      "Check your connection"
    )
  })

  it("does not discard an initially mounted image before its identity changes", () => {
    const observer = new MutationObserver(() => {})
    observer.observe(document.body, { childList: true, subtree: true })
    const OpenInitialImage = () => {
      const viewer = useImageViewer()
      const [ready, setReady] = createSignal(false)
      onSettled(() => {
        viewer.setMediaUrl("https://storage.example/initial.png", {
          filename: "Initial image",
        })
        setReady(true)
      })
      return (
        <Show when={ready()}>
          <ImageViewer />
        </Show>
      )
    }
    render(() => (
      <ImageViewerProvider>
        <OpenInitialImage />
      </ImageViewerProvider>
    ))
    expect(screen.getByAltText("Initial image")).toHaveAttribute(
      "src",
      "https://storage.example/initial.png"
    )
    const removedImages = observer
      .takeRecords()
      .flatMap((record) => Array.from(record.removedNodes))
      .filter((node) => node instanceof HTMLImageElement)
    observer.disconnect()
    expect(removedImages).toHaveLength(0)
  })

  it("does not replace the next image when a previous recovery finishes late", async () => {
    let resolve!: (response: Response) => void
    contentFetch.mockReturnValue(
      new Promise<Response>((done) => {
        resolve = done
      })
    )
    const createURL = vi
      .spyOn(URL, "createObjectURL")
      .mockReturnValue("blob:stale")
    setup()
    fireEvent.click(screen.getByText("Open artifact image"))
    flush()
    fireEvent.error(screen.getByAltText("Artifact image"))
    flush()
    const signal = contentFetch.mock.calls[0][2].signal as AbortSignal
    fireEvent.click(screen.getByText("Open next image"))
    flush()
    expect(signal.aborted).toBe(true)
    resolve(new Response("image", { headers: { "Content-Type": "image/png" } }))
    await Promise.resolve()
    await Promise.resolve()
    expect(screen.getByAltText("next.png")).toHaveAttribute(
      "src",
      "https://storage.example/next.png"
    )
    expect(createURL).not.toHaveBeenCalled()
  })
  it("remounts an already loaded image when only the artifact identity changes", () => {
    setup()
    fireEvent.click(screen.getByText("Open artifact image"))
    flush()
    const original = screen.getByAltText("Artifact image")
    Object.defineProperties(original, {
      naturalWidth: { value: 1600 },
      naturalHeight: { value: 1200 },
    })
    fireEvent.load(original)
    flush()
    expect(screen.getByRole("button", { name: "Zoom in" })).toBeEnabled()
    fireEvent.click(screen.getByText("Open same URL artifact"))
    flush()
    const next = screen.getByAltText("Other artifact")
    expect(next).not.toBe(original)
    Object.defineProperties(next, {
      naturalWidth: { value: 1600 },
      naturalHeight: { value: 1200 },
    })
    fireEvent.load(next)
    flush()
    expect(screen.getByRole("button", { name: "Zoom in" })).toBeEnabled()
  })
  it("ignores load and error events from a superseded image render", () => {
    setup()
    fireEvent.click(screen.getByText("Open artifact image"))
    flush()
    const previous = screen.getByAltText("Artifact image")
    Object.defineProperties(previous, {
      naturalWidth: { value: 1600 },
      naturalHeight: { value: 1200 },
    })
    fireEvent.click(screen.getByText("Open same URL artifact"))
    flush()
    fireEvent.load(previous)
    flush()
    expect(screen.getByRole("button", { name: "Zoom in" })).toBeDisabled()
    fireEvent.error(previous)
    flush()
    expect(contentFetch).not.toHaveBeenCalled()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  })

  it("keeps keyboard focus in the canvas while retry replaces the error controls", () => {
    setup()
    fireEvent.click(screen.getByText("Open image"))
    flush()
    fireEvent.error(screen.getByAltText("photo.png"))
    flush()
    const retry = screen.getByRole("button", { name: "Try again" })
    retry.focus()
    fireEvent.click(retry)
    flush()
    expect(document.activeElement).toBe(screen.getByLabelText("Image canvas"))
  })
})

describe("viewer-owned connector blob URLs", () => {
  it("releases its image when the viewer closes without retaining the tile's lifetime", () => {
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {})
    const [visible, setVisible] = createSignal(true)
    let viewer!: ReturnType<typeof useImageViewer>
    function Content() {
      viewer = useImageViewer()
      return (
        <Show when={visible()}>
          <ImageViewer />
        </Show>
      )
    }
    render(() => (
      <ImageViewerProvider>
        <Content />
      </ImageViewerProvider>
    ))
    viewer.setMediaUrl("blob:viewer-owned", { ownedObjectURL: true })
    flush()
    setVisible(false)
    flush()
    expect(revoke).toHaveBeenCalledExactlyOnceWith("blob:viewer-owned")
    expect(viewer.mediaUrl()).toBe("")
  })

  it("releases the old owned URL on replacement but never a provider URL", () => {
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {})
    let viewer!: ReturnType<typeof useImageViewer>
    function Content() {
      viewer = useImageViewer()
      return null
    }
    const rendered = render(() => (
      <ImageViewerProvider>
        <Content />
      </ImageViewerProvider>
    ))
    viewer.setMediaUrl("blob:first", { ownedObjectURL: true })
    flush()
    viewer.setMediaUrl("https://images.example/next.png")
    flush()
    expect(revoke).toHaveBeenCalledExactlyOnceWith("blob:first")
    rendered.unmount()
    expect(revoke).toHaveBeenCalledTimes(1)
  })
})

describe("URL-only document preview", () => {
  it("loads Markdown with MIME metadata and resets to an image on the next open", async () => {
    const fetch = vi.fn().mockResolvedValue(new Response("# Pasted document"))
    vi.stubGlobal("fetch", fetch)
    setup()
    fireEvent.click(screen.getByText("Open Markdown"))
    flush()
    await screen.findByText("# Pasted document")
    expect(
      screen.getByRole("heading", { name: "pasted.md" })
    ).toBeInTheDocument()
    expect(screen.queryByAltText("Media preview")).not.toBeInTheDocument()
    expect(screen.queryByLabelText("Zoom in")).not.toBeInTheDocument()
    expect(authenticatedFetch).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText("Open image"))
    flush()
    expect(screen.getByAltText("photo.png")).toHaveAttribute(
      "src",
      "https://storage.example/photo.png"
    )
    expect(
      screen.queryByTestId("text-attachment-preview")
    ).not.toBeInTheDocument()
  })

  it("recognizes signed Markdown URLs without metadata", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response("Older attachment"))
    )
    setup()
    fireEvent.click(screen.getByText("Open old Markdown"))
    flush()
    await screen.findByText("Older attachment")
    expect(
      screen.getByRole("heading", { name: "NOTES.MD" })
    ).toBeInTheDocument()
  })

  it("displays native JSON as literal text with its original name", async () => {
    const data = '{"label":"<b>not markup</b>","n":9007199254740993}'
    authenticatedFetch.mockResolvedValue(new Response(data))
    setup()
    fireEvent.click(screen.getByText("Open JSON"))
    flush()
    expect((await screen.findByText(data)).tagName).toBe("PRE")
    expect(
      screen.getByRole("heading", { name: "ledger.json" })
    ).toBeInTheDocument()
  })

  it("opens a signed JSON URL without attachment metadata", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("[1,2]")))
    setup()
    fireEvent.click(screen.getByText("Open old JSON"))
    flush()
    expect((await screen.findByText("[1,2]")).tagName).toBe("PRE")
    expect(
      screen.getByRole("heading", { name: "RECORDS.JSON" })
    ).toBeInTheDocument()
  })

  it("shows WebVTT markup as literal text on an extensionless URL", async () => {
    authenticatedFetch.mockResolvedValue(new Response("<v Ava>Hello</v>"))
    setup()
    fireEvent.click(screen.getByText("Open subtitles"))
    flush()
    await screen.findByText("<v Ava>Hello</v>")
  })

  it("uses authenticated downloads for API files and renders CSV cells", async () => {
    authenticatedFetch.mockResolvedValue(
      new Response('name,note\nAda,"one, two"')
    )
    setup()
    fireEvent.click(screen.getByText("Open CSV"))
    flush()
    await screen.findByRole("cell", { name: "one, two" })
    expect(authenticatedFetch).toHaveBeenCalledWith(
      "https://api.example.test/download/2",
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    )
  })

  it("shows download failures and retries rather than displaying a broken image", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response("denied", { status: 403 }))
      .mockResolvedValueOnce(new Response("Recovered document"))
    vi.stubGlobal("fetch", fetch)
    setup()
    fireEvent.click(screen.getByText("Open Markdown"))
    flush()
    await screen.findByRole("alert")
    fireEvent.click(screen.getByText("Try again"))
    flush()
    await screen.findByText("Recovered document")
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it("does not display a stale response after switching files", async () => {
    let finish!: (response: Response) => void
    const oldLoad = new Promise<Response>((resolve) => {
      finish = resolve
    })
    vi.stubGlobal("fetch", vi.fn().mockReturnValue(oldLoad))
    authenticatedFetch.mockResolvedValue(new Response("name\nCurrent file"))
    setup()
    fireEvent.click(screen.getByText("Open Markdown"))
    flush()
    fireEvent.click(screen.getByText("Open CSV"))
    flush()
    await screen.findByRole("cell", { name: "Current file" })
    finish(new Response("Stale document"))
    await oldLoad
    await Promise.resolve()
    expect(screen.queryByText("Stale document")).not.toBeInTheDocument()
    expect(
      screen.getByRole("cell", { name: "Current file" })
    ).toBeInTheDocument()
  })
})

describe("image and media viewing", () => {
  it("keeps connected chat gallery navigation and retry available", () => {
    setup()
    fireEvent.click(screen.getByText("Open chat gallery"))
    flush()
    expect(
      screen.getByRole("button", { name: "Next image" })
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Next image" }))
    flush()
    expect(
      screen.getByRole("heading", { name: "Portrait" })
    ).toBeInTheDocument()
    fireEvent.click(screen.getByText("Open failing chat gallery"))
    flush()
    fireEvent.click(
      screen.getByRole("button", { name: "Attachment unavailable · Try again" })
    )
    flush()
    expect(retryGallery).toHaveBeenCalledOnce()
  })
  it("navigates the actual collection, preserves artifact identity for shared URLs, and shows only known metadata", () => {
    const gallery = [
      {
        url: "https://storage.test/shared.png?signature=secret",
        filename: "First.png",
        thumbnailURL: "https://storage.test/first-thumbnail.png",
        contentType: "image/png",
        sizeBytes: 1234,
        artifact: {
          id: "first",
          agentId: "agent-1",
          agentName: "Trip planner",
          createdAt: "2026-11-29T12:00:00Z",
          kg: "",
        },
      },
      {
        url: "https://storage.test/shared.png?signature=secret",
        filename: "Second.png",
        contentType: "image/png",
        sizeBytes: 0,
        artifact: { id: "second", agentId: "main", kg: "" },
      },
      {
        url: "https://storage.test/third.jpg",
        filename: "Third.jpg",
        contentType: "image/jpeg",
        artifact: { id: "third", agentId: "main", kg: "" },
      },
    ]
    let viewer!: ReturnType<typeof useImageViewer>
    const Open = () => {
      viewer = useImageViewer()
      onSettled(() => {
        viewer.setMediaUrl(gallery[0].url, { ...gallery[0], gallery })
      })
      return <ImageViewer />
    }
    render(() => (
      <ImageViewerProvider>
        <Open />
      </ImageViewerProvider>
    ))
    expect(
      screen.getByRole("button", { name: "First.png" }).querySelector("img")
    ).toHaveAttribute("src", "https://storage.test/first-thumbnail.png")
    expect(screen.getByRole("status", { name: "" })).toHaveTextContent(
      "Loading image"
    )
    const image = screen.getByAltText("First.png")
    Object.defineProperties(image, {
      naturalWidth: { value: 1600 },
      naturalHeight: { value: 900 },
    })
    fireEvent.load(image)
    flush()
    expect(screen.queryByText("Loading image…")).not.toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Previous image" })
    ).toBeDisabled()
    const information = screen.getByRole("button", {
      name: "Image information",
    })
    fireEvent.click(information)
    flush()
    const panel = screen.getByRole("complementary", {
      name: "Image information",
    })
    expect(panel).toHaveTextContent("1,600 × 900 px")
    expect(panel).toHaveTextContent("1,234 bytes")
    expect(panel).not.toHaveTextContent("signature")
    expect(panel).toHaveTextContent("AgentTrip planner")
    expect(panel).toHaveTextContent(/CreatedNov 29, 2026/)
    fireEvent.keyDown(panel, { key: "Escape" })
    flush()
    expect(screen.queryByRole("complementary")).not.toBeInTheDocument()
    expect(information).toHaveFocus()
    expect(closeViewer).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Actual size" }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Next image" }))
    flush()
    expect(viewer.mediaMetadata().artifact?.id).toBe("second")
    fireEvent.load(screen.getByAltText("Second.png"))
    flush()
    fireEvent.click(information)
    flush()
    expect(screen.queryByText("Size")).not.toBeInTheDocument()
    // Nothing is known about where the second image came from.
    expect(screen.queryByText("Agent")).not.toBeInTheDocument()
    expect(screen.queryByText("Created")).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Close information" }))
    flush()
    expect(
      screen.getByRole("heading", { name: "Second.png" })
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Second.png" })).toHaveAttribute(
      "aria-current",
      "true"
    )
    expect(screen.queryByText("Loading image…")).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Fit image" })).toHaveAttribute(
      "aria-pressed",
      "true"
    )
    fireEvent.keyDown(screen.getByLabelText("Image canvas"), {
      key: "ArrowRight",
    })
    flush()
    expect(viewer.mediaMetadata().artifact?.id).toBe("third")
    expect(screen.getByRole("button", { name: "Next image" })).toBeDisabled()
    fireEvent.click(screen.getByRole("button", { name: "First.png" }))
    flush()
    expect(viewer.mediaGallery()).toBe(gallery)
    expect(viewer.mediaMetadata().artifact?.id).toBe("first")
    fireEvent.click(screen.getByRole("button", { name: "Close image viewer" }))
    flush()
    expect(closeViewer).toHaveBeenCalledOnce()
  })

  it("shows image load failures and omits collection controls for a single image", () => {
    setup()
    fireEvent.click(screen.getByText("Open image"))
    flush()
    expect(
      screen.queryByRole("button", { name: "Next image" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("navigation", { name: "Images in this collection" })
    ).not.toBeInTheDocument()
    fireEvent.error(screen.getByAltText("photo.png"))
    flush()
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Image couldn’t be loaded"
    )
    expect(
      screen.getByRole("button", { name: "Download original" })
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Zoom in" })).toBeDisabled()
    fireEvent.click(screen.getByText("Open next image"))
    flush()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    expect(screen.getByRole("status", { name: "" })).toHaveTextContent(
      "Loading image"
    )
  })

  it.each([
    ["https://storage.test/movie.MP4?signature=abc#frame", undefined, "video"],
    ["https://storage.test/audio.M4A?signature=abc", undefined, "audio"],
    ["blob:opaque", "video/webm", "video"],
    ["blob:opaque", "Audio/OGG; codecs=opus", "audio"],
    ["https://storage.test/photo.png?name=.pdf", undefined, "image"],
    ["https://storage.test/download", "image/png", "image"],
  ])("opens %s with MIME %s as %s", (url, contentType, type) => {
    const Open = () => {
      const viewer = useImageViewer()
      onSettled(() => {
        viewer.setMediaUrl(url, { contentType, filename: "Attachment" })
      })
      return <ImageViewer />
    }
    const { container } = render(() => (
      <ImageViewerProvider>
        <Open />
      </ImageViewerProvider>
    ))
    expect(
      container.querySelector(`.media-viewer-container.${type}`)
    ).not.toBeNull()
    expect(
      container.querySelector(type === "image" ? "img" : type)
    ).not.toBeNull()
    expect(
      screen.getByRole("heading", { name: "Attachment" })
    ).toBeInTheDocument()
  })

  it("clamps a panned image to the new viewport when the viewer grows", () => {
    const width = vi
      .spyOn(HTMLElement.prototype, "clientWidth", "get")
      .mockReturnValue(832)
    const height = vi
      .spyOn(HTMLElement.prototype, "clientHeight", "get")
      .mockReturnValue(696)
    setup()
    fireEvent.click(screen.getByText("Open image"))
    flush()
    const image = screen.getByAltText("photo.png") as HTMLImageElement
    Object.defineProperties(image, {
      naturalWidth: { value: 1600 },
      naturalHeight: { value: 1200 },
    })
    fireEvent.load(image)
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Actual size" }))
    flush()
    const canvas = screen.getByLabelText("Image canvas")
    fireEvent.mouseDown(canvas, { button: 0, clientX: 0, clientY: 0 })
    flush()
    fireEvent.mouseMove(canvas, { clientX: 5000, clientY: 5000 })
    flush()
    fireEvent.mouseUp(canvas)
    flush()
    expect(image.style.transform).toContain("translate(400px, 300px)")

    width.mockReturnValue(2032)
    height.mockReturnValue(1696)
    resize()
    flush()
    expect(image.style.transform).toContain("translate(0px, 0px)")
  })

  it("keeps one toolbar and stable image geometry while fitting, zooming, panning and switching files", () => {
    const width = vi
      .spyOn(HTMLElement.prototype, "clientWidth", "get")
      .mockReturnValue(832)
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(696)
    setup()
    fireEvent.click(screen.getByText("Open image"))
    flush()
    const image = screen.getByAltText("photo.png") as HTMLImageElement
    Object.defineProperties(image, {
      naturalWidth: { value: 1600 },
      naturalHeight: { value: 1200 },
    })
    fireEvent.load(image)
    flush()
    const canvas = screen.getByLabelText("Image canvas")
    expect(screen.getAllByRole("button", { name: "Zoom in" })).toHaveLength(1)
    expect(screen.getByLabelText("Zoom level")).toHaveTextContent("50%")
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }))
    flush()
    expect(screen.getByLabelText("Zoom level")).toHaveTextContent("75%")
    expect(image.style.width).toBe("1600px")
    expect(image.style.height).toBe("1200px")
    fireEvent.click(screen.getByRole("button", { name: "Actual size" }))
    flush()
    expect(screen.getByLabelText("Zoom level")).toHaveTextContent("100%")
    fireEvent.mouseDown(canvas, { button: 0, clientX: 0, clientY: 0 })
    flush()
    fireEvent.mouseMove(canvas, { clientX: 5000, clientY: 5000 })
    flush()
    fireEvent.mouseUp(canvas)
    flush()
    expect(image.style.transform).toContain("translate(400px, 300px)")
    fireEvent.keyDown(canvas, { key: "0" })
    flush()
    expect(screen.getByLabelText("Zoom level")).toHaveTextContent("50%")
    expect(image.style.transform).toContain("translate(0px, 0px)")
    fireEvent.keyDown(canvas, { key: "+" })
    flush()
    expect(screen.getByLabelText("Zoom level")).toHaveTextContent("75%")
    fireEvent.keyDown(canvas, { key: "1" })
    flush()
    expect(screen.getByRole("button", { name: "Actual size" })).toHaveAttribute(
      "aria-pressed",
      "true"
    )
    fireEvent.click(screen.getByRole("button", { name: "Fit image" }))
    flush()
    width.mockReturnValue(432)
    resize()
    flush()
    expect(screen.getByLabelText("Zoom level")).toHaveTextContent("25%")
    fireEvent.keyDown(canvas, { key: "1" })
    flush()
    fireEvent.click(screen.getByText("Open next image"))
    flush()
    fireEvent.load(screen.getByAltText("next.png"))
    flush()
    expect(screen.getByRole("button", { name: "Fit image" })).toHaveAttribute(
      "aria-pressed",
      "true"
    )
    expect(screen.getByAltText("next.png").style.transform).toContain(
      "translate(0px, 0px)"
    )
  })

  it("transfers focus to Zoom in when Zoom out returns to fit and becomes disabled", () => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(832)
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(696)
    setup()
    fireEvent.click(screen.getByText("Open image"))
    flush()
    const image = screen.getByAltText("photo.png") as HTMLImageElement
    Object.defineProperties(image, {
      naturalWidth: { value: 1600 },
      naturalHeight: { value: 1200 },
    })
    fireEvent.load(image)
    flush()
    const zoomIn = screen.getByRole("button", { name: "Zoom in" })
    const zoomOut = screen.getByRole("button", { name: "Zoom out" })
    fireEvent.click(zoomIn)
    flush()
    zoomOut.focus()
    expect(document.activeElement).toBe(zoomOut)
    fireEvent.click(zoomOut)
    flush()
    expect(zoomOut).toBeDisabled()
    expect(document.activeElement).toBe(zoomIn)
  })

  it("ignores double-click events bubbling from Zoom in so rapid taps never reset zoom", () => {
    setup()
    fireEvent.click(screen.getByText("Open image"))
    flush()
    const image = screen.getByAltText("photo.png") as HTMLImageElement
    Object.defineProperties(image, {
      naturalWidth: { value: 1600 },
      naturalHeight: { value: 1200 },
    })
    fireEvent.load(image)
    flush()
    const zoomIn = screen.getByRole("button", { name: "Zoom in" })
    const zoomOut = screen.getByRole("button", { name: "Zoom out" })
    fireEvent.click(zoomIn)
    fireEvent.click(zoomIn)
    fireEvent.dblClick(zoomIn)
    flush()
    expect(zoomOut).toBeEnabled()
  })
})

it("refuses authenticated recovery for an incomplete artifact namespace", () => {
  let viewer!: ReturnType<typeof useImageViewer>
  const Harness = () => {
    viewer = useImageViewer()
    return <ImageViewer />
  }
  render(() => (
    <ImageViewerProvider>
      <Harness />
    </ImageViewerProvider>
  ))
  viewer.setMediaUrl("https://images.example/expired.png", {
    filename: "Incomplete artifact",
    artifact: { id: "collision", agentId: "", kg: "" },
  })
  flush()
  fireEvent.error(screen.getByAltText("Incomplete artifact"))
  flush()
  expect(contentFetch).not.toHaveBeenCalled()
  expect(
    screen.getByText("Wait for the workspace to load, then try again.")
  ).toBeInTheDocument()
})
