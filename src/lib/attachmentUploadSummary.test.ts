import { describe, expect, it } from "vitest"
import { summarizeAttachmentUploads } from "@/lib/attachmentUploadSummary"
import type { AttachmentUploadSnapshot } from "@/lib/attachmentUploads"

const s = (status: AttachmentUploadSnapshot["status"]) => ({
  status,
  attempt: 1,
})

describe("summarizeAttachmentUploads", () => {
  it("is empty with no attachments", () => {
    expect(summarizeAttachmentUploads([], { deferred: false })).toBeNull()
  })

  it("reports a failure before anything else", () => {
    expect(
      summarizeAttachmentUploads(
        [s("failed"), s("uploading"), s("waiting-online"), s("ready")],
        { deferred: false }
      )
    ).toEqual({ kind: "failed", total: 4, ready: 1, failed: 1 })
  })

  it("reports an outage before progress", () => {
    expect(
      summarizeAttachmentUploads([s("waiting-online"), s("uploading")], {
        deferred: false,
      })?.kind
    ).toBe("waiting-online")
  })

  it("is uploading until every attachment is ready", () => {
    expect(
      summarizeAttachmentUploads([s("ready"), s("retrying")], {
        deferred: false,
      })
    ).toEqual({ kind: "uploading", total: 2, ready: 1, failed: 0 })
    expect(
      summarizeAttachmentUploads([s("ready"), undefined], { deferred: false })
        ?.kind
    ).toBe("uploading")
    expect(
      summarizeAttachmentUploads([s("ready"), s("ready")], { deferred: false })
        ?.kind
    ).toBe("ready")
  })

  it("says uploads wait for Send only when they are deferred", () => {
    expect(
      summarizeAttachmentUploads([undefined], { deferred: true })?.kind
    ).toBe("deferred")
    expect(
      summarizeAttachmentUploads([undefined], { deferred: false })
    ).toBeNull()
  })
})
