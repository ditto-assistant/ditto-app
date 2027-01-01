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
  creatableTextArtifactType,
  CROSS_ORIGIN_HTML_FRAME_SANDBOX,
  crossOriginFrameURL,
  deployedAppFrameURL,
  getArtifactKindLabel,
  htmlFrameSandbox,
  isAudioArtifact,
  isDocxArtifact,
  isHtmlWrappedArtifact,
  legacyHtmlFrameSandbox,
  OPAQUE_HTML_FRAME_SANDBOX,
  safeExternalURL,
  uploadArtifactPlan,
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

describe("getArtifactKindLabel", () => {
  it.each([
    ["generic.bin", "attachment", "Attachment"],
    ["legacy.mp4", "mp4", "Audio"],
  ])("uses owned read video MIME to label %s", (path, fileType, fallback) => {
    const file = artifact("generic-label", {
      artifactType: "attachment",
      fileType,
      path,
      contentType: "application/octet-stream",
    })
    expect(
      getArtifactKindLabel(file, attachment({ contentType: "video/mp4" }))
    ).toBe("Video")
    expect(getArtifactKindLabel(file)).toBe(fallback)
  })
})

describe("artifactDisplayKind", () => {
  it.each(["video/mp4", "VIDEO/MP4; codecs=avc1", "video/webm"])(
    "routes %s ahead of the legacy MP4 audio fallback",
    (contentType) => {
      const video = artifact("video", {
        artifactType: "attachment",
        fileType: "mp4",
        path: "clip.mp4",
        contentType,
        editable: false,
      })
      expect(isAudioArtifact(video)).toBe(false)
      expect(artifactDisplayKind(video)).toBe("video")
      expect(artifactSourceKind(video)).toBe("video")
      expect(artifactCapabilities(video)).toMatchObject({
        canReadContent: false,
        canEdit: false,
        canUseArtifactAssistant: false,
        canDownloadFile: true,
      })
    }
  )

  it.each(["audio/mp4", "application/octet-stream", ""])(
    "preserves audio/legacy MP4 routing for %s",
    (contentType) => {
      const audio = artifact("audio", {
        artifactType: "attachment",
        fileType: "mp4",
        path: "recording.mp4",
        contentType,
      })
      expect(isAudioArtifact(audio)).toBe(true)
      expect(artifactDisplayKind(audio)).toBe("audio")
      expect(artifactSourceKind(audio)).toBe("audio")
    }
  )

  it("uses the read attachment's video MIME for a generic artifact", () => {
    const file = artifact("generic", {
      artifactType: "attachment",
      fileType: "attachment",
      path: "clip.bin",
      contentType: "application/octet-stream",
    })
    const options = {
      attachment: attachment({ contentType: "video/mp4", fileType: "mp4" }),
    }
    expect(artifactDisplayKind(file, options)).toBe("video")
    expect(artifactSourceKind(file, options)).toBe("video")
  })

  it.each([
    { metadata: { workbookFormat: "xlsx" }, path: "workbooks/1b2f.md" },
    { path: "Budget.xlsx", fileType: "xlsx", artifactType: "attachment" },
  ])("labels an Excel workbook as a spreadsheet: %j", (overrides) => {
    expect(getArtifactKindLabel(artifact("sheet", overrides))).toBe(
      "Spreadsheet"
    )
  })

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

  it("routes first-class CSV artifacts to the CSV viewer", () => {
    const csv = artifact("data", {
      path: "data.csv",
      artifactType: "attachment",
      fileType: "csv",
      contentType: "text/csv",
    })

    expect(artifactDisplayKind(csv)).toBe("csv")
    expect(artifactSourceKind(csv)).toBe("csv")
  })

  it("routes DOCX by MIME, file type, or extension before external URLs", () => {
    const variants = [
      artifact("mime", {
        contentType:
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        fileType: "attachment",
        path: "report.bin",
      }),
      artifact("type", {
        contentType: "application/octet-stream",
        fileType: "docx",
        path: "report.bin",
      }),
      artifact("extension", {
        contentType: "application/octet-stream",
        fileType: "attachment",
        path: "report.docx",
        downloadURL: "https://example.com/report.docx",
      }),
    ]
    for (const docx of variants) {
      expect(isDocxArtifact(docx)).toBe(true)
      expect(artifactDisplayKind(docx)).toBe("document")
      expect(artifactSourceKind(docx)).toBe("document")
    }
  })

  it("routes legacy .csv files stored as markdown to the CSV viewer", () => {
    const legacyCsv = artifact("legacy", {
      path: "exports/report.csv",
      artifactType: "markdown",
      fileType: "markdown",
      contentType: "text/markdown",
    })

    expect(artifactDisplayKind(legacyCsv)).toBe("csv")
  })

  it("routes artifacts-tool .csv.md wrapped files to the CSV viewer", () => {
    const wrappedCsv = artifact("wrapped", {
      path: "finance/omar_finances_snapshot.csv.md",
      artifactType: "markdown",
      fileType: "markdown",
      contentType: "text/markdown",
    })

    expect(artifactDisplayKind(wrappedCsv)).toBe("csv")
  })

  it("shows .tsv text files as tables, but not .tsv attachments", () => {
    for (const path of ["rows.tsv.md", "Data/rows (2).TSV.md", "out/rows.tsv"])
      expect(
        artifactDisplayKind(
          artifact("tsv", {
            path,
            artifactType: "markdown",
            fileType: "markdown",
            contentType: "text/markdown",
          })
        )
      ).toBe("csv")
    expect(
      artifactDisplayKind(
        artifact("attached", {
          path: "rows.tsv",
          artifactType: "attachment",
          fileType: "tsv",
          contentType: "application/octet-stream",
        })
      )
    ).not.toBe("csv")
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

  it("offers the stored file download only where a body can be served", () => {
    const image = artifactActionCapabilities(
      artifact("shot", {
        path: "shot.png",
        artifactType: "attachment",
        fileType: "png",
        contentType: "image/png",
        editable: false,
      })
    )
    const generatedPdf = artifactActionCapabilities(
      artifact("summary", {
        path: "summary.pdf",
        artifactType: "attachment",
        fileType: "pdf",
        contentType: "application/pdf",
        metadata: { generatedFrom: "html" },
      })
    )
    const markdown = artifactActionCapabilities(artifact("doc"))
    const bookmark = artifactActionCapabilities(
      artifact("link", { artifactType: "bookmark", fileType: "bookmark" })
    )
    const urlOnly = artifactActionCapabilities(
      artifact("legacy", {
        path: "legacy",
        artifactType: "attachment",
        fileType: "unknown",
        contentType: "",
        downloadURL: "https://storage.example/legacy",
        editable: false,
      })
    )
    const urlOnlyWithBody = artifactActionCapabilities(
      artifact("stored", {
        path: "stored",
        artifactType: "attachment",
        fileType: "unknown",
        contentType: "",
        downloadURL: "https://storage.example/stored",
        storageKey: "u/stored",
        editable: false,
      })
    )

    expect(image.canDownloadFile).toBe(true)
    expect(generatedPdf.canDownloadFile).toBe(true)
    expect(markdown.canDownloadFile).toBe(false)
    expect(bookmark.canDownloadFile).toBe(false)
    expect(urlOnly.canDownloadFile).toBe(false)
    expect(urlOnlyWithBody.canDownloadFile).toBe(true)
  })

  it("offers Smart name on files but not on bookmarked messages", () => {
    const canSmartName = (overrides: Partial<AgentArtifact> = {}) =>
      artifactActionCapabilities(artifact("item", overrides)).canSmartName

    expect(canSmartName()).toBe(true)
    expect(canSmartName({ artifactType: "attachment", fileType: "pdf" })).toBe(
      true
    )
    expect(
      canSmartName({ artifactType: "bookmark", fileType: "bookmark" })
    ).toBe(false)
  })

  it("enables editing, copying, and CSV download for CSV artifacts", () => {
    const csv = artifactActionCapabilities(
      artifact("data", {
        path: "data.csv",
        artifactType: "attachment",
        fileType: "csv",
        contentType: "text/csv",
      })
    )

    expect(csv.canReadContent).toBe(true)
    expect(csv.canEdit).toBe(true)
    expect(csv.canCopy).toBe(true)
    expect(csv.canDownloadCsv).toBe(true)
    expect(csv.canDownloadMarkdown).toBe(false)
    expect(csv.canDownloadPdf).toBe(false)
    // CSV artifacts are publishable: the share flow renders them server-side
    // as an HTML table (phase 3 of #1885).
    expect(csv.canPublish).toBe(true)
  })

  it("allows publishing CSV artifacts stored under the markdown file type", () => {
    // Ditto Code and the artifacts tool keep the bare `.csv` name / `.csv.md`
    // wrapper, so a CSV can arrive with fileType "markdown"; it must still be
    // publishable because artifactSourceKind routes it to "csv".
    const csv = artifactActionCapabilities(
      artifact("legacy", {
        path: "data.csv",
        artifactType: "markdown",
        fileType: "markdown",
        contentType: "text/markdown",
      })
    )

    expect(csv.canPublish).toBe(true)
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

  it("enables local DOCX reading, safe editing, and artifact assistant", () => {
    const docx = artifact("word", {
      path: "word.docx",
      artifactType: "attachment",
      fileType: "docx",
      contentType:
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      editable: false,
    })
    const actions = artifactActionCapabilities(docx)
    const viewer = artifactViewerCapabilities(docx)
    expect(actions.canReadContent).toBe(true)
    expect(actions.canEdit).toBe(true)
    expect(actions.canCopy).toBe(false)
    expect(viewer.canUseArtifactAssistant).toBe(true)
    expect(viewer.shouldShowDocumentChrome).toBe(true)
  })
})

describe("creatableTextArtifactType", () => {
  it("names only text types the create endpoint accepts (DITTO-847)", () => {
    expect(creatableTextArtifactType("md")).toBe("markdown")
    expect(creatableTextArtifactType("MD")).toBe("markdown")
    expect(creatableTextArtifactType("markdown")).toBe("markdown")
    expect(creatableTextArtifactType("html")).toBe("html")
    expect(creatableTextArtifactType("htm")).toBe("html")
    expect(creatableTextArtifactType("csv")).toBe("csv")
  })

  it("omits the type for text the endpoint cannot store, never naming document", () => {
    for (const extension of ["txt", "json", "ts", "js", "css", "", undefined])
      expect(creatableTextArtifactType(extension)).toBeUndefined()
  })
})

describe("uploadArtifactPlan", () => {
  it("sends storable text with its type and binaries as attachments", () => {
    expect(uploadArtifactPlan("notes.md", "text/markdown")).toEqual({
      encoding: "text",
      artifactType: "markdown",
    })
    expect(uploadArtifactPlan("rows.csv", "text/csv")).toEqual({
      encoding: "text",
      artifactType: "csv",
    })
    expect(uploadArtifactPlan("page.HTML", "")).toEqual({
      encoding: "text",
      artifactType: "html",
    })
    expect(uploadArtifactPlan("notes.md ", "")).toEqual({
      encoding: "text",
      artifactType: "markdown",
    })
    expect(uploadArtifactPlan("photo.png", "image/png")).toEqual({
      encoding: "binary",
      artifactType: "image",
    })
    expect(uploadArtifactPlan("report.pdf", "application/pdf")).toEqual({
      encoding: "binary",
      artifactType: "attachment",
    })
  })

  it("refuses text the backend cannot store instead of sending it untyped", () => {
    for (const [name, type] of [
      ["notes.txt", "text/plain"],
      ["data.json", "application/json"],
      ["app.ts", ""],
      ["style.css", "text/css"],
      ["README", "text/plain"],
    ])
      expect(uploadArtifactPlan(name, type)).toEqual({
        encoding: "unsupported",
      })
  })
})

describe("HTML frame sandboxes (DITTO-400)", () => {
  const tokens = (sandbox: string) => sandbox.split(/\s+/)

  it("never lets inline HTML run as the app", () => {
    expect(tokens(OPAQUE_HTML_FRAME_SANDBOX)).toContain("allow-scripts")
    expect(tokens(OPAQUE_HTML_FRAME_SANDBOX)).not.toContain("allow-same-origin")
    expect(tokens(OPAQUE_HTML_FRAME_SANDBOX)).not.toContain(
      "allow-popups-to-escape-sandbox"
    )
  })

  it.each([
    "",
    "https://attacker.example/app",
    "https://ditto-app-0123456789ab-uc.a.run.app",
  ])(
    "preserves legacy downloads without broadening the origin policy: %s",
    (value) => {
      expect(tokens(legacyHtmlFrameSandbox(value))).toContain("allow-downloads")
      expect(
        legacyHtmlFrameSandbox(value).replace(" allow-downloads", "")
      ).toBe(htmlFrameSandbox(value))
      expect(tokens(htmlFrameSandbox(value))).not.toContain("allow-downloads")
      expect(tokens(legacyHtmlFrameSandbox(value))).not.toContain(
        "allow-popups-to-escape-sandbox"
      )
    }
  )

  it.each([
    "javascript:alert(document.domain)",
    " JavaScript:alert(1)",
    "data:text/html,<script>parent.document.title=1</script>",
    "blob:https://attacker.example/0b3c5f1e",
    "/files/page.html",
    "page.html",
    `${window.location.origin}/files/page.html`,
    window.location.origin,
  ])("keeps %s off the app's origin", (value) => {
    expect(crossOriginFrameURL(value)).toBe("")
    expect(htmlFrameSandbox(value)).toBe(OPAQUE_HTML_FRAME_SANDBOX)
  })

  it("treats a missing URL as no live frame", () => {
    expect(crossOriginFrameURL(undefined)).toBe("")
    expect(crossOriginFrameURL("")).toBe("")
  })

  it("lets a recognized full-stack deployment keep its origin", () => {
    const live = "https://ditto-app-0123456789ab-uc.a.run.app"
    expect(crossOriginFrameURL(live)).toBe(`${live}/`)
    expect(htmlFrameSandbox(live)).toBe(CROSS_ORIGIN_HTML_FRAME_SANDBOX)
    expect(tokens(CROSS_ORIGIN_HTML_FRAME_SANDBOX)).toContain(
      "allow-same-origin"
    )
  })

  it.each([
    "https://attacker.example/app",
    "http://files.example/page.html",
    "https://share.heyditto.ai/artifact/page?render=html",
    "https://a.dittousercontent.com/artifact/page",
    "https://ditto-app-0123456789ab.run.app.example/page",
  ])("keeps a generic cross-origin preview opaque: %s", (value) => {
    expect(crossOriginFrameURL(value)).toBe(new URL(value).href)
    expect(htmlFrameSandbox(value)).toBe(OPAQUE_HTML_FRAME_SANDBOX)
  })

  it.each([
    "https://ditto-app-0123456789ab-uc.a.run.app",
    "https://ditto-app-0123456789ab-22790208601.us-central1.run.app/path",
  ])("accepts the deployed app URL %s", (value) => {
    expect(deployedAppFrameURL(value)).toBe(new URL(value).href)
  })

  it.each([
    "javascript:alert(1)",
    "http://ditto-app-0123456789ab-uc.a.run.app",
    "https://attacker.example/app",
    "https://ditto-app-0123456789ab.run.app.example",
    "https://evil-ditto-app-0123456789ab-uc.a.run.app",
    "https://ditto-app-0123456789ab-uc.a.run.app@attacker.example/",
    "https://ditto-app-xyz-uc.a.run.app",
  ])("refuses %s as a deployed app", (value) => {
    expect(deployedAppFrameURL(value)).toBe("")
  })
})

describe("safeExternalURL", () => {
  it.each(["https://github.com/acme/app", "http://localhost:3000/"])(
    "keeps the web address %s",
    (value) => {
      expect(safeExternalURL(value)).toBe(value)
    }
  )

  it.each([
    "javascript:alert(1)",
    " JavaScript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "blob:https://app.heyditto.ai/1",
    "/settings",
    "",
    undefined,
    { href: "https://example.com" },
  ])("refuses %s", (value) => {
    expect(safeExternalURL(value)).toBe("")
  })
})
