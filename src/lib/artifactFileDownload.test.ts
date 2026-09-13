import { describe, expect, it, vi } from "vitest"
import { DittoHTTPError } from "@/types/errors"
import {
  artifactFileDownloadName,
  downloadArtifactFile,
  filenameFromDisposition,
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
