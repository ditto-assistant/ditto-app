import { afterEach, describe, expect, it, vi } from "vitest"
import { DittoHTTPError } from "@/types/errors"
import {
  artifactFileDownloadName,
  downloadArtifactFile,
  filenameFromDisposition,
  isImportedCodeFile,
  saveRemoteFile,
} from "./artifactFileDownload"

const artifact = {
  id: "art-1",
  agentId: "main",
  path: "images/pixel.png",
  title: "Pixel",
  fileType: "png",
  contentType: "image/png",
}

const deps = () => ({ fetchContent: vi.fn(), save: vi.fn() })

describe("isImportedCodeFile", () => {
  it("covers files whose line breaks carry meaning", () => {
    expect(isImportedCodeFile("Docs/data.json.md", '{\n  "a": 1\n}')).toBe(true)
    expect(isImportedCodeFile("deploy.YML.md", "a: 1")).toBe(true)
    expect(isImportedCodeFile("main.go.md", "package main")).toBe(true)
  })

  it("leaves documents and fenced code to the document editor", () => {
    expect(isImportedCodeFile("notes.md", "# Notes")).toBe(false)
    expect(isImportedCodeFile("notes.txt.md", "Notes")).toBe(false)
    expect(isImportedCodeFile("notes.markdown.md", "# Notes")).toBe(false)
    expect(isImportedCodeFile("app/main.py.md", "```python\n1\n```")).toBe(
      false
    )
  })
})

describe("artifactFileDownloadName", () => {
  it("prefers the uploaded filename, then the path, then the title", () => {
    expect(
      artifactFileDownloadName({ ...artifact, originalFilename: "cat.png" })
    ).toBe("cat.png")
    expect(artifactFileDownloadName(artifact)).toBe("pixel.png")
    expect(
      artifactFileDownloadName({ path: "", title: "Report", fileType: "pdf" })
    ).toBe("Report.pdf")
  })

  it.each(["main.go", "Cargo.toml", "app.log", "nginx.conf", "a.markdown"])(
    "gives an uploaded %s its own name back",
    (name) => {
      expect(
        artifactFileDownloadName({ path: `${name}.md`, fileType: "markdown" })
      ).toBe(name)
    }
  )

  it("adds an extension implied by the type when the name lacks one", () => {
    expect(
      artifactFileDownloadName({ path: "notes/todo", fileType: "markdown" })
    ).toBe("todo.md")
    expect(
      artifactFileDownloadName({
        path: "audio/clip",
        fileType: "unknown",
        contentType: "audio/mpeg",
      })
    ).toBe("clip.mp3")
    expect(
      artifactFileDownloadName({ path: "sheet.csv.md", fileType: "markdown" })
    ).toBe("sheet.csv.md")
  })

  it("drops the suffix an imported text file is stored with", () => {
    const named = (path: string) =>
      artifactFileDownloadName({ path, fileType: "markdown" })
    expect(named("Docs/zebra-move.txt.md")).toBe("zebra-move.txt")
    expect(named("data.json.md")).toBe("data.json")
    expect(named("rows.tsv.md")).toBe("rows.tsv")
    expect(named("README.en.md")).toBe("README.en.md")
    expect(named("page.html.md")).toBe("page.html.md")
  })

  it("leaves out the random ID in a new document's path", () => {
    const named = (path: string) =>
      artifactFileDownloadName({ path, fileType: "markdown" })
    const id = "5641c4ac-5533-4e19-97a8-2e87861236c9"
    expect(named(`Untitled document ${id}.md`)).toBe("Untitled document.md")
    expect(named(`Docs/Untitled document ${id}.md`)).toBe(
      "Untitled document.md"
    )
    expect(named(`Untitled document ${id.replaceAll("-", "")}.md`)).toBe(
      "Untitled document.md"
    )
    expect(named(`${id}.md`)).toBe(`${id}.md`)
    expect(named("Plan 2026-12-26.md")).toBe("Plan 2026-12-26.md")
  })

  it("does not treat Hippius kind tokens as extensions", () => {
    expect(
      artifactFileDownloadName({
        originalFilename: "Makefile",
        fileType: "file",
      })
    ).toBe("Makefile")
    expect(
      artifactFileDownloadName({
        title: "写真",
        fileType: "image",
        contentType: "image/png",
      })
    ).toBe("写真.png")
  })

  it("strips path separators and control characters, and is empty without a name", () => {
    expect(
      artifactFileDownloadName({
        originalFilename: " ../..\\weird:name?.pdf ",
        fileType: "pdf",
      })
    ).toBe("weird-name-.pdf")
    expect(artifactFileDownloadName({ path: "", title: "" })).toBe("")
  })
})

describe("filenameFromDisposition", () => {
  it("reads quoted, bare and RFC 5987 filenames", () => {
    expect(
      filenameFromDisposition('attachment; filename="Q3; final.pdf"')
    ).toBe("Q3; final.pdf")
    expect(filenameFromDisposition("attachment; filename=plain.png")).toBe(
      "plain.png"
    )
    expect(
      filenameFromDisposition(
        "attachment; filename*=utf-8''%E5%86%99%E7%9C%9F.png"
      )
    ).toBe("写真.png")
    expect(filenameFromDisposition("inline")).toBe("")
  })
})

describe("downloadArtifactFile", () => {
  it("saves the authenticated API body under the artifact's name", async () => {
    const io = deps()
    io.fetchContent.mockResolvedValue(
      new Response(new Uint8Array([1, 2, 3]), {
        status: 200,
        headers: {
          "content-type": "image/png",
          "content-disposition": 'attachment; filename="pixel.png"',
        },
      })
    )
    await expect(
      downloadArtifactFile(artifact, { kg: "graph" }, io)
    ).resolves.toBe("pixel.png")
    expect(io.fetchContent).toHaveBeenCalledWith("main", "art-1", {
      kg: "graph",
      download: true,
    })
    const [blob, filename] = io.save.mock.calls[0]
    expect(filename).toBe("pixel.png")
    expect(new Uint8Array(await (blob as Blob).arrayBuffer())).toEqual(
      new Uint8Array([1, 2, 3])
    )
  })

  it("falls back to the server's filename when the artifact has no name", async () => {
    const io = deps()
    io.fetchContent.mockResolvedValue(
      new Response("x", {
        status: 200,
        headers: { "content-disposition": "attachment; filename=server.bin" },
      })
    )
    await expect(
      downloadArtifactFile({ id: "a", agentId: "" }, {}, io)
    ).resolves.toBe("server.bin")
    expect(io.fetchContent.mock.calls[0][0]).toBe("main")
  })

  it("saves the .xlsx a Library spreadsheet stands for", async () => {
    const io = deps()
    const blob = new Blob(["xlsx"])
    const readWorkbook = vi
      .fn()
      .mockResolvedValue({ blob, filename: "Budget.xlsx" })
    const row = {
      id: "wb",
      agentId: "main",
      title: "Budget.xlsx",
      path: "workbooks/1f2e.md",
      fileType: "markdown",
    }
    await expect(
      downloadArtifactFile(row, { kg: "graph" }, { ...io, readWorkbook })
    ).resolves.toBe("Budget.xlsx")
    expect(readWorkbook).toHaveBeenCalledExactlyOnceWith(row, "graph")
    expect(io.save).toHaveBeenCalledExactlyOnceWith(blob, "Budget.xlsx")
    expect(io.fetchContent).not.toHaveBeenCalled()

    // A document that only looks like one downloads as itself.
    readWorkbook.mockResolvedValue(null)
    io.fetchContent.mockResolvedValue(new Response("# Notes"))
    await expect(
      downloadArtifactFile(row, {}, { ...io, readWorkbook })
    ).resolves.toBe("1f2e.md")
  })

  it("rejects with the API error and saves nothing", async () => {
    const io = deps()
    const failure = new DittoHTTPError(
      404,
      "HTTP 404: artifact content is missing from storage"
    )
    io.fetchContent.mockRejectedValue(failure)
    await expect(downloadArtifactFile(artifact, {}, io)).rejects.toBe(failure)
    expect(io.save).not.toHaveBeenCalled()
  })
})

describe("saveRemoteFile", () => {
  afterEach(() => vi.unstubAllGlobals())

  it("saves an inline image in Desktop without a data URL fetch", async () => {
    vi.stubGlobal("dittoDesktop", { platform: "electron" })
    const fetch = vi.fn().mockRejectedValue(new TypeError("Blocked by CSP"))
    vi.stubGlobal("fetch", fetch)
    const save = vi.fn()

    await saveRemoteFile("data:image/png;base64,AP%2BA", "image.png", { save })

    expect(fetch).not.toHaveBeenCalled()
    expect(save).toHaveBeenCalledExactlyOnceWith(expect.any(Blob), "image.png")
    const [image] = save.mock.calls[0]
    expect(image.type).toBe("image/png")
    expect(image.size).toBe(3)
  })

  it("rejects malformed inline image data without saving it", async () => {
    vi.stubGlobal("dittoDesktop", { platform: "electron" })
    const save = vi.fn()

    await expect(
      saveRemoteFile("data:image/png;base64,!", "image.png", { save })
    ).rejects.toThrow()
    expect(save).not.toHaveBeenCalled()
  })
})
