import { afterEach, describe, expect, it, vi } from "vitest"
import {
  addFeedbackAttachmentFiles,
  FEEDBACK_ATTACHMENT_MAX_BYTES,
} from "./feedbackReports"

const mocks = vi.hoisted(() => ({
  uploadFile: vi.fn(),
  fetchDittoAPIOrThrow: vi.fn(),
}))

vi.mock("@/api/userContent", () => ({ uploadFile: mocks.uploadFile }))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: vi.fn(),
  fetchDittoAPIOrThrow: mocks.fetchDittoAPIOrThrow,
}))

function file(name: string, size: number): File {
  const f = new File(["x"], name, { type: "text/plain" })
  Object.defineProperty(f, "size", { value: size })
  return f
}

describe("addFeedbackAttachmentFiles", () => {
  afterEach(() => vi.clearAllMocks())

  it("skips oversized files without uploading them", async () => {
    mocks.uploadFile.mockResolvedValue({
      fileURL: "https://storage.example/u1/feedback/log.txt",
      filename: "log.txt",
      contentType: "text/plain",
      size: 10,
    })
    mocks.fetchDittoAPIOrThrow.mockResolvedValue({
      id: "att-1",
      kind: "file",
      filename: "log.txt",
      included: true,
      addedBy: "user",
    })

    const result = await addFeedbackAttachmentFiles("u1", "r1", [
      file("log.txt", 10),
      file("capture.mov", FEEDBACK_ATTACHMENT_MAX_BYTES + 1),
    ])

    expect(mocks.uploadFile).toHaveBeenCalledTimes(1)
    expect(result.attached.map((a) => a.id)).toEqual(["att-1"])
    expect(result.tooLarge.map((f) => f.name)).toEqual(["capture.mov"])
    expect(result.failed).toEqual([])
  })

  it("registers the storage path under the user's folder", async () => {
    mocks.uploadFile.mockResolvedValue({
      fileURL: "https://storage.example/u1/feedback/trace.json",
      filename: "trace.json",
      contentType: "application/json",
      size: 42,
    })
    mocks.fetchDittoAPIOrThrow.mockResolvedValue({
      id: "att-2",
      kind: "file",
    })

    await addFeedbackAttachmentFiles("u1", "r1", [file("trace.json", 42)])

    const [path, , init] = mocks.fetchDittoAPIOrThrow.mock.calls[0]
    expect(path).toBe("/api/v4/users/u1/feedback-reports/r1/attachments")
    expect(init.body.storagePath).toBe("feedback/trace.json")
  })
})
