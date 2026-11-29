import { describe, expect, it, vi } from "vitest"
import { DOCX_CONTENT_TYPE } from "@/lib/docx"
import { routeAttachmentFiles } from "./attachmentRouting"

describe("routeAttachmentFiles DOCX gating", () => {
  it("reports docxDisabledCount even when the selected model lacks file input support", () => {
    const onError = vi.fn()
    const docx = new File([new Uint8Array([0x50, 0x4b])], "report.docx", {
      type: DOCX_CONTENT_TYPE,
    })

    const routing = routeAttachmentFiles(
      [docx],
      {
        supportsImageInput: true,
        supportsFileInput: false,
        supportsAudioInput: false,
        docxEnabled: false,
      },
      onError
    )

    expect(routing.docxDisabledCount).toBe(1)
    expect(routing.unsupportedDocumentCount).toBe(0)
    expect(routing.documents).toHaveLength(0)
    expect(onError).not.toHaveBeenCalled()
  })

  it("reports unsupportedDocumentCount when docx_artifacts is enabled but model lacks file input", () => {
    const onError = vi.fn()
    const docx = new File([new Uint8Array([0x50, 0x4b])], "report.docx", {
      type: DOCX_CONTENT_TYPE,
    })

    const routing = routeAttachmentFiles(
      [docx],
      {
        supportsImageInput: true,
        supportsFileInput: false,
        supportsAudioInput: false,
        docxEnabled: true,
      },
      onError
    )

    expect(routing.docxDisabledCount).toBe(0)
    expect(routing.unsupportedDocumentCount).toBe(1)
    expect(routing.documents).toHaveLength(0)
  })
})
