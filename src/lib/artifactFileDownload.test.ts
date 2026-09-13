import { describe, expect, it, vi } from "vitest"
import { DittoHTTPError } from "@/types/errors"
import {
  artifactFileDownloadName,
  downloadArtifactFile,
} from "./artifactFileDownload"

const artifact = {
  id: "art-1",
  agentId: "main",
  path: "images/pixel.png",
  title: "Pixel",
  fileType: "png",
  contentType: "image/png",
  downloadURL: "https://s3.example/pixel.png?X-Amz-Expires=1",
}

const deps = () => ({
  fetchContent: vi.fn(),
  fetchRemote: vi.fn(),
  save: vi.fn(),
  open: vi.fn(),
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

  it("strips path separators and control characters", () => {
    expect(
      artifactFileDownloadName({
        originalFilename: " ../..\\weird:name?.pdf ",
        fileType: "pdf",
      })
    ).toBe("weird-name-.pdf")
    expect(artifactFileDownloadName({ path: "", title: "" })).toBe("artifact")
  })
})

describe("downloadArtifactFile", () => {
  it("saves the authenticated API body under the server's filename", async () => {
    const io = deps()
    io.fetchContent.mockResolvedValue(
      new Response(new Uint8Array([1, 2, 3]), {
        status: 200,
        headers: {
          "content-type": "image/png",
          "content-disposition": 'attachment; filename="pixel-final.png"',
        },
      })
    )
    const result = await downloadArtifactFile(artifact, { kg: "graph" }, io)
    expect(result).toEqual({ method: "api", filename: "pixel-final.png" })
    expect(io.fetchContent).toHaveBeenCalledWith("main", "art-1", {
      kg: "graph",
      download: true,
    })
    const [blob, filename] = io.save.mock.calls[0]
    expect(filename).toBe("pixel-final.png")
    expect(new Uint8Array(await (blob as Blob).arrayBuffer())).toEqual(
      new Uint8Array([1, 2, 3])
    )
    expect(io.fetchRemote).not.toHaveBeenCalled()
    expect(io.open).not.toHaveBeenCalled()
  })

  it("falls back to fetching the storage URL when the API refuses", async () => {
    const io = deps()
    io.fetchContent.mockRejectedValue(new DittoHTTPError(404, "HTTP 404"))
    io.fetchRemote.mockResolvedValue(new Response("pdf-bytes", { status: 200 }))
    const result = await downloadArtifactFile(artifact, {}, io)
    expect(result).toEqual({ method: "remote", filename: "pixel.png" })
    expect(io.fetchRemote).toHaveBeenCalledWith(artifact.downloadURL)
    expect(io.save.mock.calls[0][1]).toBe("pixel.png")
    expect(io.open).not.toHaveBeenCalled()
  })

  it("opens the storage URL only when neither fetch could read the bytes", async () => {
    const io = deps()
    io.fetchContent.mockRejectedValue(new Error("network"))
    io.fetchRemote.mockResolvedValue(new Response("", { status: 403 }))
    const result = await downloadArtifactFile(artifact, {}, io)
    expect(result).toEqual({ method: "opened", filename: "pixel.png" })
    expect(io.save).not.toHaveBeenCalled()
    expect(io.open).toHaveBeenCalledWith(artifact.downloadURL)
  })

  it("rejects with the API error when there is no storage URL to fall back to", async () => {
    const io = deps()
    const failure = new DittoHTTPError(
      404,
      "HTTP 404: artifact content is missing from storage"
    )
    io.fetchContent.mockRejectedValue(failure)
    await expect(
      downloadArtifactFile({ ...artifact, downloadURL: "" }, {}, io)
    ).rejects.toBe(failure)
    expect(io.fetchRemote).not.toHaveBeenCalled()
    expect(io.open).not.toHaveBeenCalled()
  })
})
