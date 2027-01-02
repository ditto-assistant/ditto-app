import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { strToU8, zipSync } from "fflate"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { createSignal, flush } from "solid-js"
import type { AgentArtifact } from "@/api/agentArtifacts"
import { DittoHTTPError } from "@/types/errors"

const fetchContent = vi.hoisted(() => vi.fn())
const downloadBlob = vi.hoisted(() => vi.fn())
const feedback = vi.hoisted(() => ({ loading: vi.fn(), dismiss: vi.fn() }))
vi.mock("@/lib/toast", () => ({ toast: feedback }))
const activeKG = vi.hoisted(() => ({ value: "", ready: true }))
const renderPreview = vi.hoisted(() =>
  vi.fn(
    async (
      _data: Blob,
      container: HTMLElement,
      styleContainer: HTMLElement
    ) => {
      const style = document.createElement("style")
      style.textContent = [
        "p.docx_heading1 span { color: #ff0000; font-size: 16pt; }",
        "p.docx_heading1 span { color: #365f91; font-size: 14pt; }",
      ].join("\n")
      styleContainer.append(style)
      const page = document.createElement("section")
      page.className = "docx"
      const heading = document.createElement("p")
      heading.className = "docx_heading1"
      const text = document.createElement("span")
      text.textContent = "Red heading"
      heading.append(text)
      page.append(heading)
      container.append(page)
    }
  )
)
const defaultRenderPreview = renderPreview.getMockImplementation()!
vi.mock("@/lib/docxPreview", () => ({ renderDocxPreview: renderPreview }))
vi.mock("@/api/agentArtifacts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/agentArtifacts")>()),
  fetchAgentArtifactContent: fetchContent,
}))
vi.mock("@/lib/artifactDownloads", () => ({ downloadBlob }))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({
    alias: "main",
    kgID: activeKG.value,
    status: activeKG.ready ? "main" : "loading",
    ready: activeKG.ready,
  }),
}))

import DocxArtifactViewer, {
  DOCX_PREVIEW_OPTIONS,
  getDocxPreviewLinkedParagraphStyleOverrides,
  normalizeDocxPreviewListMarkerCSS,
} from "./DocxArtifactViewer"

const bytes = zipSync({
  "[Content_Types].xml": strToU8(
    '<Types><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'
  ),
  "word/document.xml": strToU8(
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Original text</w:t></w:r></w:p></w:body></w:document>'
  ),
})

const artifact: AgentArtifact = {
  id: "docx-1",
  userId: "user",
  agentId: "main",
  path: "reports/test.docx",
  title: "Test",
  artifactType: "attachment",
  fileType: "docx",
  contentType:
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  content: "",
  downloadURL: "https://files.example/test.docx",
  fileURL: "",
  previewURL: "",
  storageKey: "",
  fileID: "",
  originalFilename: "test.docx",
  sourcePairID: "",
  sourceUserContentID: null,
  messageRole: "",
  contentIndex: null,
  metadata: {},
  revision: 3,
  editable: false,
  sizeBytes: bytes.length,
  totalLines: 0,
  createdAt: "",
  updatedAt: "",
}

beforeEach(() => {
  activeKG.value = ""
  activeKG.ready = true
  fetchContent.mockReset()
  fetchContent.mockResolvedValue(
    new Response(bytes.slice().buffer, {
      status: 200,
      headers: {
        "content-type": artifact.contentType,
        "x-artifact-revision": String(artifact.revision),
      },
    })
  )
  downloadBlob.mockReset()
  feedback.loading.mockReset().mockReturnValue("word-preview-refresh")
  feedback.dismiss.mockReset()
  renderPreview.mockReset().mockImplementation(defaultRenderPreview)
  vi.stubGlobal(
    "fetch",
    vi.fn(() =>
      Promise.reject(new Error("Signed storage URL must not be fetched"))
    )
  )
})

describe("DocxArtifactViewer", () => {
  it("normalizes private-use Office list markers without changing other symbol text", () => {
    const css = [
      'p.docx-num-4-0:before { content: "\uF0B7\\9"; font-family: Symbol; }',
      'p.docx-num-5-0:before { content: "\\f0a7\\9"; font-family: "Wingdings 2"; }',
      'p.docx-num-6-0:before { content: "\uF0D8\\9"; font-family: Wingdings 3; }',
      ".formula-symbol { font-family: Symbol; }",
    ].join("\n")

    const normalized = normalizeDocxPreviewListMarkerCSS(css)

    expect(normalized).toContain('content: "\u2022\\9"')
    expect(normalized).toContain('content: "\\25aa\\9"')
    expect(normalized).toContain('content: "\u25B8\\9"')
    expect(normalized).toContain(
      'font-family: Arial, "Liberation Sans", sans-serif;'
    )
    expect(normalized).toContain(".formula-symbol { font-family: Symbol; }")
  })

  it("preserves private-use list markers from custom fonts", () => {
    const css =
      'p.custom-marker:before { content: "\uF0B7\\9"; font-family: MyCorporateIcons; }'

    expect(normalizeDocxPreviewListMarkerCSS(css)).toBe(css)
  })

  it("restores paragraph run formatting after stale linked character styles", () => {
    const css = [
      "p.docx_heading1 span { color: #FF0000; font-size: 16pt; }",
      "p.docx_heading1 span { color: #365F91; font-size: 14pt; }",
      "span.docx_heading1char { color: #365F91; font-size: 14pt; }",
      "span.docx_heading1char { color: #FF0000; font-size: 16pt; }",
    ].join("\n")

    const overrides = getDocxPreviewLinkedParagraphStyleOverrides(css)

    expect(overrides).toContain("p.docx_heading1 span")
    expect(overrides).toContain("color: #FF0000")
    expect(overrides).toContain("font-size: 16pt")
    expect(overrides).not.toContain("#365F91")
  })

  it("does not add overrides for ordinary single style rules", () => {
    expect(
      getDocxPreviewLinkedParagraphStyleOverrides(
        "p.docx_body span { color: #222222; }"
      )
    ).toBe("")
  })

  it("always renders the paginated Word preview, including editable documents", async () => {
    render(() => <DocxArtifactViewer artifact={artifact} canEdit={true} />)
    const preview = (await screen.findByTitle(
      "Local Word document preview"
    )) as HTMLIFrameElement
    await waitFor(() => expect(renderPreview).toHaveBeenCalledTimes(1))
    expect(fetchContent).toHaveBeenCalledWith("main", "docx-1", {
      kg: "",
      signal: expect.any(AbortSignal),
    })
    expect(globalThis.fetch).not.toHaveBeenCalled()
    expect(preview).toHaveAttribute(
      "sandbox",
      "allow-same-origin allow-popups allow-popups-to-escape-sandbox"
    )
    expect(preview.getAttribute("sandbox")).not.toContain("allow-scripts")
    await waitFor(() =>
      expect(
        getComputedStyle(
          preview.contentDocument!.querySelector(
            "p.docx_heading1 span"
          ) as HTMLElement
        ).color
      ).toBe("rgb(255, 0, 0)")
    )
    expect(
      screen.queryByRole("button", { name: "Edit paragraph" })
    ).not.toBeInTheDocument()
    expect(DOCX_PREVIEW_OPTIONS.useBase64URL).toBe(false)
    fireEvent.click(
      screen.getByRole("button", { name: "Download Word document" })
    )
    expect(downloadBlob).toHaveBeenCalledWith(expect.any(Blob), "test.docx")
  })

  it("keeps the last good preview mounted while a newer revision loads", async () => {
    const [current, setCurrent] = createSignal(artifact)
    render(() => <DocxArtifactViewer artifact={current()} canEdit={true} />)
    const preview = (await screen.findByTitle(
      "Local Word document preview"
    )) as HTMLIFrameElement
    await waitFor(() => expect(renderPreview).toHaveBeenCalledTimes(1))

    let resolveRefresh!: (response: Response) => void
    fetchContent.mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        resolveRefresh = resolve
      })
    )
    setCurrent({ ...artifact, revision: 4 })

    await waitFor(() =>
      expect(feedback.loading).toHaveBeenCalledWith("Updating Word preview", {
        description: "test.docx",
        retention: "transient",
        duration: Infinity,
        dismissible: false,
      })
    )
    expect(screen.queryByText("Updating Word preview")).toBeNull()
    expect(screen.getByTitle("Local Word document preview")).toBe(preview)
    expect(preview.contentDocument?.body).toHaveTextContent("Red heading")

    resolveRefresh(
      new Response(bytes.slice().buffer, {
        status: 200,
        headers: {
          "content-type": artifact.contentType,
          "x-artifact-revision": "4",
        },
      })
    )
    await waitFor(() =>
      expect(feedback.dismiss).toHaveBeenCalledWith("word-preview-refresh")
    )
    expect(screen.getByTitle("Local Word document preview")).toBe(preview)
  })

  it("dismisses refresh feedback when the Word viewer closes", async () => {
    const [current, setCurrent] = createSignal(artifact)
    const view = render(() => <DocxArtifactViewer artifact={current()} />)
    await screen.findByTitle("Local Word document preview")
    await waitFor(() => expect(renderPreview).toHaveBeenCalledTimes(1))
    expect(feedback.loading).not.toHaveBeenCalled()
    fetchContent.mockImplementationOnce(
      (
        _agentId: string,
        _artifactId: string,
        options: { signal: AbortSignal }
      ) =>
        new Promise((_resolve, reject) => {
          options.signal.addEventListener("abort", () =>
            reject(new DOMException("cancelled", "AbortError"))
          )
        })
    )
    setCurrent({ ...artifact, revision: 4 })
    await waitFor(() => expect(feedback.loading).toHaveBeenCalledOnce())
    view.unmount()
    expect(feedback.dismiss).toHaveBeenCalledWith("word-preview-refresh")
  })

  it("swaps a completed DOCX render without clearing the visible revision", async () => {
    const [current, setCurrent] = createSignal(artifact)
    render(() => <DocxArtifactViewer artifact={current()} canEdit={true} />)
    const preview = (await screen.findByTitle(
      "Local Word document preview"
    )) as HTMLIFrameElement
    await waitFor(() =>
      expect(preview.contentDocument?.body).toHaveTextContent("Red heading")
    )

    let replacementStarted!: () => void
    const started = new Promise<void>((resolve) => {
      replacementStarted = resolve
    })
    let finishReplacement!: () => void
    const replacementGate = new Promise<void>((resolve) => {
      finishReplacement = resolve
    })
    // A late iframe load may request the same revision again. Every render
    // of the replacement must stay gated and produce that revision's bytes.
    renderPreview.mockImplementation(
      async (_data: Blob, container: HTMLElement) => {
        replacementStarted()
        await replacementGate
        const page = document.createElement("section")
        page.className = "docx"
        page.textContent = "Replacement revision"
        container.append(page)
      }
    )
    fetchContent.mockResolvedValueOnce(
      new Response(bytes.slice().buffer, {
        status: 200,
        headers: {
          "content-type": artifact.contentType,
          "x-artifact-revision": "4",
        },
      })
    )

    setCurrent({ ...artifact, revision: 4 })
    await started
    expect(preview.contentDocument?.body).toHaveTextContent("Red heading")
    expect(preview.contentDocument?.body).not.toHaveTextContent(
      "Replacement revision"
    )

    finishReplacement()
    await waitFor(() =>
      expect(preview.contentDocument?.body).toHaveTextContent(
        "Replacement revision"
      )
    )
  })

  it("passes selected rendered text into the file prompt context", async () => {
    const onSelectionChange = vi.fn()
    render(() => (
      <DocxArtifactViewer
        artifact={artifact}
        canEdit={true}
        onSelectionChange={onSelectionChange}
      />
    ))
    const preview = (await screen.findByTitle(
      "Local Word document preview"
    )) as HTMLIFrameElement
    await waitFor(() => expect(renderPreview).toHaveBeenCalledTimes(1))
    const frameDocument = preview.contentDocument!
    vi.spyOn(frameDocument, "getSelection").mockReturnValue({
      toString: () => "Red heading",
    } as Selection)
    await Promise.resolve()
    frameDocument.dispatchEvent(
      new frameDocument.defaultView!.Event("selectionchange")
    )
    await waitFor(() =>
      expect(onSelectionChange).toHaveBeenLastCalledWith("Red heading")
    )
  })

  it("keeps editing unavailable in a read-only graph", async () => {
    render(() => <DocxArtifactViewer artifact={artifact} canEdit={false} />)
    const preview = await screen.findByTitle("Local Word document preview")
    expect(preview).toHaveAttribute(
      "sandbox",
      "allow-same-origin allow-popups allow-popups-to-escape-sandbox"
    )
    expect(preview.getAttribute("sandbox")).not.toContain("allow-scripts")
    expect(preview.getAttribute("srcdoc")).toContain("connect-src 'none'")
    expect(
      screen.queryByRole("button", { name: "Edit paragraph" })
    ).not.toBeInTheDocument()
  })

  it.each([
    [401, /session expired/i],
    [403, /do not have permission/i],
    [409, /document changed/i],
    [413, /larger than the 25 MB preview limit/i],
  ])(
    "shows actionable authenticated content error copy for HTTP %s",
    async (status, copy) => {
      fetchContent.mockRejectedValueOnce(
        new DittoHTTPError(status, `HTTP ${status}`)
      )
      render(() => <DocxArtifactViewer artifact={artifact} canEdit={true} />)
      expect(await screen.findByText(copy)).toBeVisible()
      expect(globalThis.fetch).not.toHaveBeenCalled()
    }
  )

  it("asks to check the connection instead of showing the browser's own text", async () => {
    fetchContent.mockRejectedValueOnce(new TypeError("Failed to fetch"))
    render(() => <DocxArtifactViewer artifact={artifact} canEdit={true} />)
    expect(
      await screen.findByText("Check your connection and try again.")
    ).toBeVisible()
    expect(screen.queryByText("Failed to fetch")).toBeNull()
  })

  it("fails safe when the body response omits authoritative revision metadata", async () => {
    fetchContent.mockResolvedValueOnce(
      new Response(bytes.slice().buffer, { status: 200 })
    )
    render(() => <DocxArtifactViewer artifact={artifact} canEdit={true} />)
    expect(
      await screen.findByText(/missing valid version metadata/i)
    ).toBeVisible()
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument()
  })

  it("aborts the authenticated content request on unmount", async () => {
    let signal: AbortSignal | undefined
    fetchContent.mockImplementationOnce(
      (
        _agentId: string,
        _artifactId: string,
        options: { signal: AbortSignal }
      ) =>
        new Promise((_resolve, reject) => {
          signal = options.signal
          options.signal.addEventListener("abort", () =>
            reject(new DOMException("cancelled", "AbortError"))
          )
        })
    )
    const view = render(() => (
      <DocxArtifactViewer artifact={artifact} canEdit={true} />
    ))
    await waitFor(() => expect(signal).toBeDefined())
    view.unmount()
    expect(signal?.aborted).toBe(true)
  })

  it("reloads when the viewer switches to a different same-revision artifact", async () => {
    const other = {
      ...artifact,
      id: "docx-2",
      path: "reports/other.docx",
      originalFilename: "other.docx",
    }
    const [current, setCurrent] = createSignal(artifact)
    render(() => <DocxArtifactViewer artifact={current()} canEdit={true} />)
    await waitFor(() => expect(fetchContent).toHaveBeenCalledTimes(1))
    setCurrent(other)
    await waitFor(() => expect(fetchContent).toHaveBeenCalledTimes(2))
    expect(fetchContent.mock.calls[1][1]).toBe("docx-2")
  })

  it("reloads the exact preview in the newly selected graph", async () => {
    const other = {
      ...artifact,
      id: "docx-2",
      path: "reports/other.docx",
    }
    const [current, setCurrent] = createSignal(artifact)
    render(() => <DocxArtifactViewer artifact={current()} canEdit={true} />)
    await waitFor(() => expect(fetchContent).toHaveBeenCalledTimes(1))
    activeKG.value = "company-b"
    setCurrent(other)
    await waitFor(() => expect(fetchContent).toHaveBeenCalledTimes(2))
    expect(fetchContent.mock.calls[1]).toEqual([
      "main",
      "docx-2",
      { kg: "company-b", signal: expect.any(AbortSignal) },
    ])
  })

  it("waits until the active graph finishes resolving before fetching content", async () => {
    activeKG.ready = false
    activeKG.value = ""
    const [current, setCurrent] = createSignal(artifact)
    render(() => <DocxArtifactViewer artifact={current()} canEdit={true} />)
    flush()
    await Promise.resolve()
    expect(fetchContent).not.toHaveBeenCalled()

    activeKG.ready = true
    activeKG.value = "shared-kg"
    setCurrent({ ...artifact })
    await waitFor(() => expect(fetchContent).toHaveBeenCalledTimes(1))
    expect(fetchContent.mock.calls[0]).toEqual([
      "main",
      "docx-1",
      { kg: "shared-kg", signal: expect.any(AbortSignal) },
    ])
  })

  it("does not advance loaded revision when a refresh fails", async () => {
    const [current, setCurrent] = createSignal(artifact)
    render(() => <DocxArtifactViewer artifact={current()} canEdit={true} />)
    await waitFor(() => expect(renderPreview).toHaveBeenCalledTimes(1))

    fetchContent.mockRejectedValueOnce(new DittoHTTPError(500, "HTTP 500"))
    setCurrent({ ...artifact, revision: 4 })
    await waitFor(() =>
      expect(screen.getByText(/latest revision could not load/i)).toBeVisible()
    )

    // Re-emitting revision 4 must still retry instead of being skipped.
    fetchContent.mockResolvedValueOnce(
      new Response(bytes.slice().buffer, {
        status: 200,
        headers: {
          "content-type": artifact.contentType,
          "x-artifact-revision": "4",
        },
      })
    )
    setCurrent({ ...artifact, revision: 4 })
    await waitFor(() => expect(fetchContent).toHaveBeenCalledTimes(3))
  })

  it("scales wide pages to fit narrow mobile viewports using iframe clientWidth", async () => {
    renderPreview.mockImplementationOnce(
      async (_data: Blob, container: HTMLElement) => {
        const wrapper = document.createElement("div")
        wrapper.className = "docx-wrapper"
        const page = document.createElement("section")
        page.className = "docx"
        page.textContent = "Wide page"
        Object.defineProperty(page, "offsetWidth", { value: 800 })
        Object.defineProperty(wrapper, "scrollHeight", { value: 1200 })
        wrapper.append(page)
        container.append(wrapper)
      }
    )
    render(() => <DocxArtifactViewer artifact={artifact} canEdit={true} />)
    const preview = (await screen.findByTitle(
      "Local Word document preview"
    )) as HTMLIFrameElement
    Object.defineProperty(preview, "clientWidth", {
      value: 400,
      configurable: true,
    })
    await waitFor(() => expect(renderPreview).toHaveBeenCalledTimes(1))
    await waitFor(() => {
      const wrapper =
        preview.contentDocument?.querySelector<HTMLElement>(".docx-wrapper")
      expect(wrapper?.style.transform).toBe("scale(0.5)")
    })
    expect(preview.style.height).toBe("616px")
    expect(preview.getAttribute("srcdoc")).toContain("overflow:hidden")
  })
})
