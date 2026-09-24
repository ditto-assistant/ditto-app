import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import { ImageViewerProvider, useImageViewer } from "@/hooks/useImageViewer"
import ImageViewer from "./ImageViewer"

const authenticatedFetch = vi.hoisted(() => vi.fn())
vi.mock("@/firebaseConfig", () => ({
  getAPIBaseURL: () => "https://api.example.test",
}))
vi.mock("@/lib/fetch", () => ({ fetchWithDittoHeaders: authenticatedFetch }))
vi.mock("@/components/modals/Modal", () => ({
  default: (props: any) => (
    <section>
      <h1>{props.title}</h1>
      {props.headerRightContent}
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
        onClick={() => viewer.setMediaUrl("https://storage.example/photo.png")}
      >
        Open image
      </button>
      <button
        onClick={() =>
          viewer.setMediaGallery(
            "test-gallery",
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
        Open gallery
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

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe("URL-only document preview", () => {
  it("navigates full images with visible controls and arrow keys", () => {
    setup()
    fireEvent.click(screen.getByText("Open gallery"))
    expect(screen.getByAltText("Media preview")).toHaveAttribute(
      "src",
      "https://storage.example/wide.png"
    )
    expect(screen.getByText("1 / 2")).toBeInTheDocument()
    fireEvent.keyDown(document, { key: "ArrowRight" })
    expect(screen.getByAltText("Media preview")).toHaveAttribute(
      "src",
      "https://storage.example/portrait.png"
    )
    expect(screen.getByText("2 / 2")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Previous image" }))
    expect(screen.getByAltText("Media preview")).toHaveAttribute(
      "src",
      "https://storage.example/wide.png"
    )
    fireEvent.click(screen.getByText("Open image"))
    expect(screen.queryByText("1 / 2")).toBeNull()
  })
  it("loads Markdown with MIME metadata and resets to an image on the next open", async () => {
    const fetch = vi.fn().mockResolvedValue(new Response("# Pasted document"))
    vi.stubGlobal("fetch", fetch)
    setup()
    fireEvent.click(screen.getByText("Open Markdown"))
    await screen.findByText("# Pasted document")
    expect(screen.getByText("Markdown Preview")).toBeInTheDocument()
    expect(screen.queryByAltText("Media preview")).not.toBeInTheDocument()
    expect(screen.queryByLabelText("Zoom in")).not.toBeInTheDocument()
    expect(authenticatedFetch).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText("Open image"))
    expect(screen.getByAltText("Media preview")).toHaveAttribute(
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
    await screen.findByText("Older attachment")
    expect(screen.getByText("Markdown Preview")).toBeInTheDocument()
  })

  it("uses authenticated downloads for API files and renders CSV cells", async () => {
    authenticatedFetch.mockResolvedValue(
      new Response('name,note\nAda,"one, two"')
    )
    setup()
    fireEvent.click(screen.getByText("Open CSV"))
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
    await screen.findByRole("alert")
    fireEvent.click(screen.getByText("Try again"))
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
    fireEvent.click(screen.getByText("Open CSV"))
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
