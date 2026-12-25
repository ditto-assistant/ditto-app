import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  native: true,
  android: true,
  documents: new Map<string, string>(),
  // A file another install owns: stat can't see it, writes are refused.
  hidden: "",
  writeError: undefined as Error | undefined,
  appendError: undefined as Error | undefined,
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
}))

vi.mock("@/lib/platform", () => ({
  isNativePlatform: () => mocks.native,
  isNativeAndroidPlatform: () => mocks.native && mocks.android,
}))
vi.mock("@/lib/toast", () => ({
  toast: { success: mocks.success, error: mocks.error, info: mocks.info },
}))
vi.mock("@capacitor/filesystem", () => ({
  Directory: { Documents: "DOCUMENTS" },
  Filesystem: {
    stat: async ({ path }: { path: string }) => {
      if (!mocks.documents.has(path)) throw new Error("missing")
      return {}
    },
    writeFile: async ({ path, data }: { path: string; data: string }) => {
      if (mocks.writeError) throw mocks.writeError
      if (mocks.hidden === path) throw new Error("EACCES")
      mocks.documents.set(path, atob(data))
    },
    appendFile: async ({ path, data }: { path: string; data: string }) => {
      if (mocks.appendError) throw mocks.appendError
      mocks.documents.set(path, mocks.documents.get(path) + atob(data))
    },
    deleteFile: async ({ path }: { path: string }) => {
      mocks.documents.delete(path)
    },
  },
}))

import { downloadBlob } from "./artifactDownloads"
import { saveBlobNatively } from "./nativeFileSave"

const text = (body: string) => new Blob([body], { type: "text/plain" })

const stubShare = (share: (data: ShareData) => Promise<void>) =>
  Object.assign(navigator, { canShare: () => true, share })

describe("saving a file from the phone apps", () => {
  beforeEach(() => {
    mocks.native = true
    mocks.android = true
    mocks.documents.clear()
    mocks.hidden = ""
    mocks.writeError = undefined
    mocks.appendError = undefined
    vi.clearAllMocks()
    vi.spyOn(console, "error").mockImplementation(() => undefined)
  })
  afterEach(() => {
    Reflect.deleteProperty(navigator, "canShare")
    Reflect.deleteProperty(navigator, "share")
    vi.restoreAllMocks()
  })

  it("downloadBlob hands the file over instead of clicking a link", async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click")
    const saved = Promise.withResolvers<void>()
    mocks.success.mockImplementationOnce(() => saved.resolve())
    downloadBlob(text("hello"), "note.txt")
    await saved.promise
    expect(mocks.documents.get("note.txt")).toBe("hello")
    expect(click).not.toHaveBeenCalled()
  })

  it("keeps an existing file and says the name it used", async () => {
    mocks.documents.set("report.pdf", "old")
    await saveBlobNatively(text("new"), "report.pdf")
    expect(mocks.documents.get("report.pdf")).toBe("old")
    expect(mocks.documents.get("report (1).pdf")).toBe("new")
    expect(mocks.success).toHaveBeenCalledWith("Saved to Documents", {
      description: "report (1).pdf",
    })
  })

  it("writes a large file in pieces, byte for byte", async () => {
    const body = "0123456789".repeat(400_001)
    await saveBlobNatively(text(body), "big.csv")
    expect(mocks.documents.get("big.csv") === body).toBe(true)
  })

  it("leaves no partial file behind and says the save failed", async () => {
    mocks.appendError = new Error("disk full")
    await saveBlobNatively(text("x".repeat(4_000_000)), "big.csv")
    expect(mocks.documents.size).toBe(0)
    expect(mocks.error).toHaveBeenCalledOnce()
    expect(mocks.success).not.toHaveBeenCalled()
  })

  it("uses another name when a file it can't see has taken this one", async () => {
    mocks.hidden = "report.pdf"
    await saveBlobNatively(text("new"), "report.pdf")
    const [name] = [...mocks.documents.keys()]
    expect(name).toMatch(/^report \(\d+\)\.pdf$/)
    expect(mocks.documents.get(name)).toBe("new")
    expect(mocks.error).not.toHaveBeenCalled()
  })

  it("says so when every write is refused", async () => {
    mocks.writeError = new Error("permission denied")
    await saveBlobNatively(text("x"), "a.txt")
    expect(mocks.error).toHaveBeenCalledOnce()
  })

  it("keeps the file inside Documents whatever its name says", async () => {
    await saveBlobNatively(text("x"), "../../secret/target.txt")
    const [name] = [...mocks.documents.keys()]
    expect(name).not.toMatch(/[\\/]/)
    expect(name).toMatch(/target\.txt$/)
  })

  it("keeps the extension of a very long name", async () => {
    await saveBlobNatively(text("x"), `${"long ".repeat(60)}report.docx`)
    const [name] = [...mocks.documents.keys()]
    expect(name).toMatch(/\.docx$/)
    expect(name!.length).toBeLessThan(160)
  })

  it("two saves of one name at once keep both files", async () => {
    await Promise.all([
      saveBlobNatively(text("one"), "memo.docx"),
      saveBlobNatively(text("two"), "memo.docx"),
    ])
    expect(mocks.documents.get("memo.docx")).toBe("one")
    expect(mocks.documents.get("memo (1).docx")).toBe("two")
  })

  it("opens the share sheet on iOS with the named file", async () => {
    mocks.android = false
    const share = vi.fn(async (_: ShareData) => undefined)
    stubShare(share)
    await saveBlobNatively(text("hi"), "note.txt")
    expect(share.mock.calls[0][0].files?.[0].name).toBe("note.txt")
    expect(mocks.documents.size).toBe(0)
    expect(mocks.error).not.toHaveBeenCalled()
  })

  it("stays quiet when the person closes the share sheet", async () => {
    mocks.android = false
    stubShare(() => Promise.reject(new DOMException("closed", "AbortError")))
    await saveBlobNatively(text("hi"), "note.txt")
    expect(mocks.error).not.toHaveBeenCalled()
    expect(mocks.info).not.toHaveBeenCalled()
  })

  it("asks for a fresh tap when the first one expired, then shares", async () => {
    mocks.android = false
    const share = vi
      .fn<(data: ShareData) => Promise<void>>()
      .mockRejectedValueOnce(new DOMException("late", "NotAllowedError"))
      .mockResolvedValueOnce(undefined)
    stubShare(share)
    await saveBlobNatively(text("hi"), "note.txt")
    expect(mocks.error).not.toHaveBeenCalled()
    const { action } = mocks.info.mock.calls[0][1]
    await action.onClick()
    expect(share).toHaveBeenCalledTimes(2)
    expect(mocks.error).not.toHaveBeenCalled()
  })

  it("says so on an iOS webview with no file sharing", async () => {
    mocks.android = false
    await saveBlobNatively(text("hi"), "note.txt")
    expect(mocks.error).toHaveBeenCalledOnce()
  })

  it("still clicks a download link on the web", () => {
    mocks.native = false
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => undefined)
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:x")
    downloadBlob(text("hi"), "note.txt")
    expect(click).toHaveBeenCalledOnce()
  })
})
