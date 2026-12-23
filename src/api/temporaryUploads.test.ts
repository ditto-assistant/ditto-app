import { describe, expect, it, vi } from "vitest"
import type { User } from "firebase/auth"

const putMock = vi.fn()
vi.mock("@/lib/fetch", () => ({
  fetchPresignedUpload: (...args: unknown[]) => putMock(...args),
}))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: vi.fn(async () => ({
    ok: {
      uploadURL: "https://storage/put",
      presignedURL: "https://storage/get?sig",
      storageKey: "user-1/attachments/temporary/note.md",
    },
  })),
}))
vi.mock("@/lib/firebase", () => ({ auth: { currentUser: null } }))

const { uploadTemporaryChatAttachment } = await import("./temporaryUploads")

describe("uploadTemporaryChatAttachment", () => {
  // Once the PUT has stored the object, the caller needs its key to record
  // or discard it; a cancel landing just then must not lose it.
  it("returns a finished upload even when the turn was cancelled meanwhile", async () => {
    const abort = new AbortController()
    putMock.mockImplementation(async () => {
      abort.abort()
      return new Response(null, { status: 200 })
    })

    const result = await uploadTemporaryChatAttachment(
      new File(["# note"], "note.md", { type: "text/markdown" }),
      "file",
      "text/markdown",
      {
        expiresAt: Date.now() + 60_000,
        user: { uid: "user-1" } as User,
        signal: abort.signal,
      }
    )

    expect(result).not.toBeInstanceOf(Error)
    expect(result).toMatchObject({
      storageKey: "user-1/attachments/temporary/note.md",
    })
  })
})
