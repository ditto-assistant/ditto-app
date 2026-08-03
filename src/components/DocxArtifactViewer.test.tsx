import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { strToU8, zipSync } from "fflate"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { createSignal } from "solid-js"
import type { AgentArtifact } from "@/api/agentArtifacts"
import { DittoHTTPError } from "@/types/errors"

const updateBinary = vi.hoisted(() => vi.fn())
const fetchContent = vi.hoisted(() => vi.fn())
const downloadBlob = vi.hoisted(() => vi.fn())
const activeKG = vi.hoisted(() => ({ value: "" }))
const renderPreview = vi.hoisted(() =>
  vi.fn(async (_data: Blob, container: HTMLElement) => {
    const page = document.createElement("section")
    page.className = "docx"
    page.textContent = "Original text"
    container.append(page)
  })
)
vi.mock("docx-preview", () => ({ renderAsync: renderPreview }))
vi.mock("@/api/agentArtifacts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/agentArtifacts")>()),
  fetchAgentArtifactContent: fetchContent,
  updateAgentArtifactBinary: updateBinary,
}))
vi.mock("@/lib/artifactDownloads", () => ({ downloadBlob }))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({
    alias: "main",
    kgID: activeKG.value,
    status: "main",
    ready: true,
  }),
}))

import DocxArtifactViewer, {
  DOCX_PREVIEW_OPTIONS,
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
  updateBinary.mockReset()
  activeKG.value = ""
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
  updateBinary.mockResolvedValue({ ...artifact, revision: 4 })
  renderPreview.mockClear()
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

  it("loads locally and saves a package-preserving paragraph edit", async () => {
    render(() => <DocxArtifactViewer artifact={artifact} canEdit={true} />)
    const editButton = await screen.findByRole("button", {
      name: "Edit paragraph",
    })
    await waitFor(() => expect(editButton).toBeEnabled())
    expect(fetchContent).toHaveBeenCalledWith("main", "docx-1", {
      kg: "",
      signal: expect.any(AbortSignal),
    })
    expect(globalThis.fetch).not.toHaveBeenCalled()
    expect(
      screen.queryByTitle("Local Word document preview")
    ).not.toBeInTheDocument()
    expect(DOCX_PREVIEW_OPTIONS.useBase64URL).toBe(false)
    fireEvent.click(editButton)
    const editor = screen.getByRole("textbox", {
      name: "Edit Word paragraph",
    })
    fireEvent.input(editor, { target: { value: "Updated text" } })
    expect(editor).toHaveValue("Updated text")
    fireEvent.click(screen.getByRole("button", { name: "Save paragraph" }))
    await waitFor(() => expect(updateBinary).toHaveBeenCalledTimes(1))
    expect(updateBinary.mock.calls[0][0]).toMatchObject({
      artifactId: "docx-1",
      baseRevision: 3,
    })
    expect(updateBinary.mock.calls[0][0].contentBase64).toMatch(/^UEs/)
    fireEvent.click(
      screen.getByRole("button", { name: "Download Word document" })
    )
    expect(downloadBlob).toHaveBeenCalledWith(expect.any(Blob), "test.docx")
  })

  it("keeps the caret in the paragraph textarea while typing and can discard", async () => {
    render(() => <DocxArtifactViewer artifact={artifact} canEdit={true} />)
    fireEvent.click(
      await screen.findByRole("button", { name: "Edit paragraph" })
    )
    const editor = screen.getByRole<HTMLTextAreaElement>("textbox", {
      name: "Edit Word paragraph",
    })
    fireEvent.input(editor, { target: { value: "Original new text" } })
    editor.value = "Original! new text"
    editor.setSelectionRange(9, 9)
    fireEvent.input(editor)
    expect(editor).toHaveValue("Original! new text")
    expect(editor.selectionStart).toBe(9)

    fireEvent.click(
      screen.getByRole("button", { name: "Discard paragraph edit" })
    )
    expect(screen.getByText("Original text")).toBeInTheDocument()
    expect(updateBinary).not.toHaveBeenCalled()
  })

  it("keeps local edits and offers reload on a revision conflict", async () => {
    updateBinary.mockRejectedValueOnce(new DittoHTTPError(409, "conflict"))
    render(() => <DocxArtifactViewer artifact={artifact} canEdit={true} />)
    const editButton = await screen.findByRole("button", {
      name: "Edit paragraph",
    })
    await waitFor(() => expect(editButton).toBeEnabled())
    fireEvent.click(editButton)
    const editor = screen.getByRole("textbox", {
      name: "Edit Word paragraph",
    })
    fireEvent.input(editor, { target: { value: "Keep this draft" } })
    fireEvent.click(screen.getByRole("button", { name: "Save paragraph" }))
    expect(
      await screen.findByText(/newer version was saved elsewhere/i)
    ).toBeVisible()
    expect(
      screen.getByRole("textbox", { name: "Edit Word paragraph" })
    ).toHaveValue("Keep this draft")
    expect(
      screen.getByRole("button", { name: "Reload newer version" })
    ).toBeInTheDocument()
    fireEvent.click(
      screen.getByRole("button", { name: "Reload newer version" })
    )
    expect(
      screen.getByRole("textbox", { name: "Edit Word paragraph" })
    ).toHaveValue("Keep this draft")
    expect(
      screen.getByRole("button", { name: /confirm reload and discard edits/i })
    ).toBeInTheDocument()
  })

  it("keeps editing unavailable in a read-only graph", async () => {
    render(() => <DocxArtifactViewer artifact={artifact} canEdit={false} />)
    const preview = await screen.findByTitle("Local Word document preview")
    expect(preview).toHaveAttribute("sandbox", "allow-same-origin")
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

  it("keeps a dirty source scoped to its original KG until confirmed reload", async () => {
    updateBinary.mockRejectedValueOnce(new DittoHTTPError(409, "conflict"))
    const other = {
      ...artifact,
      id: "docx-2",
      path: "reports/other.docx",
    }
    const [current, setCurrent] = createSignal(artifact)
    render(() => <DocxArtifactViewer artifact={current()} canEdit={true} />)
    const editButton = await screen.findByRole("button", {
      name: "Edit paragraph",
    })
    await waitFor(() => expect(editButton).toBeEnabled())
    fireEvent.click(editButton)
    const editor = screen.getByRole("textbox", {
      name: "Edit Word paragraph",
    })
    fireEvent.input(editor, {
      target: { value: "Keep original graph draft" },
    })

    activeKG.value = "company-b"
    setCurrent(other)
    await screen.findByText(/newer version was saved elsewhere/i)
    fireEvent.click(screen.getByRole("button", { name: "Save paragraph" }))
    await waitFor(() => expect(updateBinary).toHaveBeenCalledTimes(1))
    expect(updateBinary.mock.calls[0][0]).toMatchObject({
      artifactId: "docx-1",
      kg: "",
    })

    fireEvent.click(
      screen.getByRole("button", { name: "Reload newer version" })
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
    fireEvent.click(
      screen.getByRole("button", { name: /confirm reload and discard edits/i })
    )
    await waitFor(() => expect(fetchContent).toHaveBeenCalledTimes(2))
    expect(fetchContent.mock.calls[1]).toEqual([
      "main",
      "docx-2",
      { kg: "company-b", signal: expect.any(AbortSignal) },
    ])
    fireEvent.click(
      await screen.findByRole("button", { name: "Edit paragraph" })
    )
    const reloadedEditor = await screen.findByRole("textbox", {
      name: "Edit Word paragraph",
    })
    fireEvent.input(reloadedEditor, {
      target: { value: "Edit authoritative revision" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Save paragraph" }))
    await waitFor(() => expect(updateBinary).toHaveBeenCalledTimes(2))
    expect(updateBinary.mock.calls[1][0]).toMatchObject({
      artifactId: "docx-2",
      baseRevision: 4,
      kg: "company-b",
    })
  })
})
