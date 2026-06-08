import { describe, expect, it } from "vitest"
import type {
  AgentArtifact,
  AgentArtifactAttachment,
} from "@/api/agentArtifacts"
import {
  artifactActionCapabilities,
  artifactCapabilities,
  artifactDisplayKind,
  artifactSourceKind,
  artifactViewerCapabilities,
  isHtmlWrappedArtifact,
} from "./artifactTypes"

const artifact = (
  id: string,
  overrides: Partial<AgentArtifact> = {}
): AgentArtifact => ({
  id,
  userId: "user-1",
  agentId: "agent-1",
  path: `${id}.md`,
  title: id,
  artifactType: "markdown",
  fileType: "markdown",
  contentType: "text/markdown; charset=utf-8",
  content: "",
  downloadURL: "",
  fileURL: "",
  previewURL: "",
  storageKey: "",
  fileID: "",
  originalFilename: "",
  sourcePairID: "",
  sourceUserContentID: null,
  messageRole: "",
  contentIndex: null,
  metadata: {},
  revision: 1,
  editable: true,
  sizeBytes: 0,
  totalLines: 0,
  createdAt: "",
  updatedAt: "",
  ...overrides,
})

const attachment = (
  overrides: Partial<AgentArtifactAttachment> = {}
): AgentArtifactAttachment => ({
  kind: "file",
  url: "",
  previewURL: "",
  fileURL: "",
  contentType: "application/octet-stream",
  fileType: "",
  filename: "",
  modelReadable: false,
  hint: "",
  ...overrides,
})

describe("artifactDisplayKind", () => {
  it("routes editable Markdown artifacts to the Markdown viewer", () => {
    expect(artifactDisplayKind(artifact("doc"))).toBe("markdown")
  })

  it("routes Markdown-wrapped HTML ahead of normal Markdown", () => {
    const doc = artifact("app", { path: "apps/index.html.md" })
    const content = "```html\n<html><body>App</body></html>\n```"

    expect(isHtmlWrappedArtifact(doc, content)).toBe(true)
    expect(artifactDisplayKind(doc, { content })).toBe("html")
  })

  it("routes first-class HTML artifacts to the HTML viewer", () => {
    const doc = artifact("html", {
      path: "apps/index.html",
      artifactType: "html",
      fileType: "html",
      contentType: "text/html; charset=utf-8",
      editable: false,
    })

    expect(artifactDisplayKind(doc)).toBe("html")
    expect(artifactSourceKind(doc)).toBe("html")
  })

  it("routes native PDFs to the PDF viewer", () => {
    expect(
      artifactDisplayKind(
        artifact("pdf", {
          path: "report.pdf",
          artifactType: "attachment",
          fileType: "pdf",
          contentType: "application/pdf",
          editable: false,
          downloadURL: "https://example.com/report.pdf",
        })
      )
    ).toBe("pdf")
  })

  it("routes native PDFs ahead of accidental editable metadata", () => {
    expect(
      artifactDisplayKind(
        artifact("editable-pdf", {
          path: "report.pdf",
          artifactType: "attachment",
          fileType: "pdf",
          contentType: "application/pdf",
          editable: true,
        })
      )
    ).toBe("pdf")
  })

  it("keeps generated PDFs in the PDF viewer with editable HTML source", () => {
    const generated = artifact("generated-pdf", {
      path: "report.pdf",
      artifactType: "attachment",
      fileType: "pdf",
      contentType: "application/pdf",
      editable: true,
      metadata: {
        generatedFrom: "html",
        sourceContentType: "text/html",
      },
    })

    expect(artifactDisplayKind(generated)).toBe("pdf")
    expect(artifactSourceKind(generated)).toBe("html")
  })

  it("uses attachment metadata for generic image artifacts", () => {
    expect(
      artifactDisplayKind(
        artifact("attachment", {
          artifactType: "attachment",
          fileType: "attachment",
          contentType: "application/octet-stream",
          editable: false,
        }),
        {
          attachment: attachment({
            contentType: "image/png",
            fileType: "png",
            previewURL: "https://example.com/image.png",
          }),
        }
      )
    ).toBe("image")
  })

  it("routes SVG artifacts to the image viewer", () => {
    const svg = artifact("logo", {
      path: "logo.svg",
      artifactType: "attachment",
      fileType: "svg",
      contentType: "image/svg+xml",
      editable: false,
      downloadURL: "https://example.com/logo.svg",
    })

    expect(artifactDisplayKind(svg)).toBe("image")
    expect(artifactViewerCapabilities(svg).canReadContent).toBe(true)
  })

  it("routes SVG paths to the image viewer ahead of text metadata", () => {
    const svg = artifact("text-svg", {
      path: "icons/logo.svg",
      artifactType: "markdown",
      fileType: "markdown",
      contentType: "text/html; charset=utf-8",
      content: '<svg viewBox="0 0 10 10"></svg>',
      editable: true,
    })

    expect(artifactDisplayKind(svg, { content: svg.content })).toBe("image")
    expect(artifactSourceKind(svg, { content: svg.content })).toBe("image")
    expect(
      artifactViewerCapabilities(svg, { content: svg.content })
        .shouldShowDocumentChrome
    ).toBe(false)
  })

  it("routes fenced SVG content to the image viewer even without SVG metadata", () => {
    const svg = artifact("fenced-svg", {
      path: "generated.md",
      artifactType: "markdown",
      fileType: "markdown",
      contentType: "text/markdown; charset=utf-8",
      content: '```svg\n<svg viewBox="0 0 10 10"></svg>\n```',
      editable: true,
    })

    expect(artifactDisplayKind(svg, { content: svg.content })).toBe("image")
    expect(artifactSourceKind(svg, { content: svg.content })).toBe("image")
  })

  it("routes generic SVG attachments to the image viewer", () => {
    expect(
      artifactDisplayKind(
        artifact("attachment", {
          artifactType: "attachment",
          fileType: "attachment",
          contentType: "application/octet-stream",
          editable: false,
        }),
        {
          attachment: attachment({
            contentType: "application/octet-stream",
            fileType: "",
            filename: "diagram.svg",
            previewURL: "https://example.com/diagram.svg",
          }),
        }
      )
    ).toBe("image")
  })

  it("falls back to external files when no specialized viewer applies", () => {
    expect(
      artifactDisplayKind(
        artifact("data", {
          artifactType: "attachment",
          fileType: "zip",
          contentType: "application/zip",
          editable: false,
          downloadURL: "https://example.com/archive.zip",
        })
      )
    ).toBe("external")
  })
})

describe("artifactCapabilities", () => {
  it("separates display kind from source kind for Markdown-wrapped HTML", () => {
    const doc = artifact("app", { path: "apps/index.html.md" })
    const content = "```html\n<html><body>App</body></html>\n```"

    expect(artifactDisplayKind(doc, { content })).toBe("html")
    expect(artifactSourceKind(doc, { content })).toBe("markdown")
  })

  it("enables Markdown source and PDF downloads only for Markdown artifacts", () => {
    const markdown = artifactActionCapabilities(artifact("doc"))
    const pdf = artifactActionCapabilities(
      artifact("pdf", {
        path: "report.pdf",
        artifactType: "attachment",
        fileType: "pdf",
        contentType: "application/pdf",
        editable: false,
      })
    )

    expect(markdown.canDownloadMarkdown).toBe(true)
    expect(markdown.canDownloadPdf).toBe(true)
    expect(pdf.canDownloadMarkdown).toBe(false)
    expect(pdf.canDownloadPdf).toBe(false)
  })

  it("does not offer Markdown source downloads for first-class HTML", () => {
    const html = artifactActionCapabilities(
      artifact("html", {
        path: "apps/index.html",
        artifactType: "html",
        fileType: "html",
        contentType: "text/html; charset=utf-8",
        editable: false,
      })
    )

    expect(html.canCopy).toBe(true)
    expect(html.canDownloadMarkdown).toBe(false)
    expect(html.canDownloadPdf).toBe(false)
  })

  it("enables source editing for generated PDF artifacts", () => {
    const generatedPdf = artifact("generated-pdf", {
      path: "report.pdf",
      artifactType: "attachment",
      fileType: "pdf",
      contentType: "application/pdf",
      editable: true,
      metadata: {
        generatedFrom: "html",
        sourceContentType: "text/html",
      },
    })
    const pdf = artifactActionCapabilities(generatedPdf)
    const viewer = artifactViewerCapabilities(generatedPdf)

    expect(pdf.canReadContent).toBe(true)
    expect(pdf.canEdit).toBe(true)
    expect(pdf.canCopy).toBe(true)
    expect(pdf.canDownloadMarkdown).toBe(false)
    expect(pdf.canDownloadPdf).toBe(false)
    expect(pdf.canPublish).toBe(true)
    expect(viewer.shouldShowDocumentChrome).toBe(false)
    expect(viewer.shouldShowLineCount).toBe(false)
  })

  it("keeps source actions available for Markdown-wrapped HTML", () => {
    const doc = artifact("app", { path: "apps/index.html.md" })
    const content = "```html\n<html><body>App</body></html>\n```"
    const actionCapabilities = artifactActionCapabilities(doc, { content })
    const viewerCapabilities = artifactViewerCapabilities(doc, { content })

    expect(actionCapabilities.canCopy).toBe(true)
    expect(actionCapabilities.canDownloadMarkdown).toBe(true)
    expect(actionCapabilities.canDownloadPdf).toBe(true)
    expect(viewerCapabilities.shouldShowDocumentChrome).toBe(true)
  })

  it("disables assistant use for reader mode, loading, and truncated docs", () => {
    expect(
      artifactCapabilities(artifact("doc"), { readerMode: true })
        .canUseArtifactAssistant
    ).toBe(false)
    expect(
      artifactCapabilities(artifact("doc"), { readLoading: true })
        .canUseArtifactAssistant
    ).toBe(false)
    expect(
      artifactCapabilities(artifact("doc"), { truncated: true })
        .canUseArtifactAssistant
    ).toBe(false)
  })
})
