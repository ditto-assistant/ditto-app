import { describe, expect, it, vi } from "vitest"
import { getEffectiveFileType } from "@/lib/utils"
import {
  documentContentTypeFor,
  routeAttachmentFiles,
} from "./attachmentRouting"

describe("YouTube subtitle attachments", () => {
  it.each([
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
      expect(route(false).unsupported).toEqual([file])
      expect(route(true, false).unsupportedDocumentCount).toBe(1)
      expect(route(true).documents).toEqual([file])
      expect(getEffectiveFileType(file)).toBe(expected)
      expect(documentContentTypeFor(file, "")).toBe(expected)
    }
  )
})
