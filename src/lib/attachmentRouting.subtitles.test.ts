import { describe, expect, it, vi } from "vitest"
import { getEffectiveFileType } from "@/lib/utils"
import {
  documentContentTypeFor,
  routeAttachmentFiles,
  supportedDocumentFormats,
} from "./attachmentRouting"

describe("YouTube subtitle attachments", () => {
  it.each([
    ["captions", "text/vtt", "text/vtt"],
    ["captions", "application/x-subrip", "application/x-subrip"],
    ["talk.SRT", "", "application/x-subrip"],
    ["talk.vtt", "text/plain", "text/vtt"],
    ["talk.srt", "application/octet-stream", "application/x-subrip"],
  ])(
    "routes %s with browser type %s only when enabled",
    (name, type, expected) => {
      const file = new File(["caption"], name, { type })
      const route = (subtitlesEnabled: boolean, supportsFileInput = true) =>
        routeAttachmentFiles(
          [file],
          {
            subtitlesEnabled,
            supportsFileInput,
            supportsImageInput: true,
            supportsAudioInput: true,
            docxEnabled: false,
          },
          vi.fn()
        )
      expect(route(false).subtitlesDisabledCount).toBe(1)
      expect(route(false).unsupported).toEqual([])
      expect(route(true, false).unsupportedDocumentCount).toBe(1)
      expect(route(true).documents).toEqual([file])
      expect(getEffectiveFileType(file)).toBe(expected)
      expect(documentContentTypeFor(file, "")).toBe(expected)
    }
  )
})

// DITTO-4120: the rejection message named fewer types than Ditto accepts.
describe("supportedDocumentFormats", () => {
  const samples: Record<string, File> = {
    PDF: new File(["x"], "a.pdf", { type: "application/pdf" }),
    Markdown: new File(["x"], "a.md", { type: "text/markdown" }),
    TXT: new File(["x"], "a.txt", { type: "text/plain" }),
    CSV: new File(["x"], "a.csv", { type: "text/csv" }),
    DOCX: new File(["x"], "a.docx"),
    JSON: new File(["{}"], "a.json", { type: "application/json" }),
    SRT: new File(["x"], "a.srt"),
    VTT: new File(["x"], "a.vtt"),
  }
  it.each([
    [{ docxEnabled: false }],
    [{ docxEnabled: true }],
    [{ docxEnabled: false, jsonInspected: true }],
    [{ docxEnabled: false, subtitlesEnabled: true }],
    [{ docxEnabled: true, jsonInspected: true, subtitlesEnabled: true }],
  ])("names exactly the documents that attach with %o", (enabled) => {
    const attaches = Object.entries(samples)
      .filter(
        ([, file]) =>
          routeAttachmentFiles(
            [file],
            {
              supportsImageInput: true,
              supportsFileInput: true,
              supportsAudioInput: true,
              ...enabled,
            },
            vi.fn()
          ).documents.length === 1
      )
      .map(([format]) => format)
    expect(supportedDocumentFormats(enabled)).toEqual(attaches)
  })
})
