import { describe, expect, it, vi } from "vitest"
import {
  documentContentTypeFor,
  routeAttachmentFiles,
} from "./attachmentRouting"

const route = (file: File, supportsFileInput = true) =>
  routeAttachmentFiles(
    [file],
    {
      supportsFileInput,
      supportsImageInput: true,
      supportsAudioInput: true,
      docxEnabled: false,
    },
    vi.fn()
  )

describe("plain text attachments", () => {
  it.each([
    ["notes.txt", "text/plain"],
    ["notes.TXT", ""],
    ["server.log", "application/octet-stream"],
    ["Dockerfile", "text/plain;charset=utf-8"],
  ])("sends %s (%j) as Markdown under its own name", async (name, type) => {
    const { documents, unsupported } = route(
      new File(["KIWI1220"], name, { type })
    )
    expect(unsupported).toEqual([])
    expect(documents).toHaveLength(1)
    expect(documents[0]!.name).toBe(name)
    expect(documents[0]!.type).toBe("text/markdown")
    expect(await documents[0]!.text()).toBe("KIWI1220")
    expect(documentContentTypeFor(documents[0]!, "")).toBe("text/markdown")
  })

  it("says when the model can't read files", () => {
    const file = new File(["hi"], "notes.txt", { type: "text/plain" })
    expect(route(file, false).unsupportedDocumentCount).toBe(1)
  })

  it("still refuses files it can't read", () => {
    expect(route(new File(["PK"], "archive.zip")).unsupported).toHaveLength(1)
  })
})
