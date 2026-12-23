import { afterEach, describe, expect, it, vi } from "vitest"
import { recoveryCodesInText, scanRecoveryPdf } from "./vaultRecoveryPdf"

const code = `ditto_rec_${"0123456789abcdef".repeat(4)}`
const mocks = vi.hoisted(() => ({ getDocument: vi.fn() }))
vi.mock("pdfjs-dist", () => ({
  GlobalWorkerOptions: { workerSrc: "" },
  AnnotationMode: { DISABLE: 0 },
  getDocument: mocks.getDocument,
}))
afterEach(() => {
  vi.resetAllMocks()
})
const file = (value = "%PDF-1.7 synthetic") =>
  ({
    size: value.length,
    arrayBuffer: async () => new TextEncoder().encode(value).buffer,
  }) as File
function documentWith(...pages: string[]) {
  const destroy = vi.fn().mockResolvedValue(undefined)
  mocks.getDocument.mockReturnValue({
    destroy,
    promise: Promise.resolve({
      numPages: pages.length,
      getPage: async (number: number) => ({
        getTextContent: async () => ({
          items: pages[number - 1].split("\n").map((str) => ({ str })),
        }),
        cleanup: vi.fn(),
      }),
    }),
  })
  return destroy
}

describe("local recovery PDF import", () => {
  it("reads a single-line code and the old two-line printed format", () => {
    expect(
      recoveryCodesInText(`Your recovery code\n${code}\nKeep this private`)
    ).toEqual([code])
    expect(
      recoveryCodesInText(
        `${code.slice(0, 48)}\n${code.slice(48)}\nKeep this private`
      )
    ).toEqual([code])
    expect(recoveryCodesInText(`${code}\n${code}`)).toEqual([code])
  })
  it("does not append unrelated hex after a complete recovery code", () => {
    expect(recoveryCodesInText(`${code}\ndeadbeef`)).toEqual([code])
    expect(
      recoveryCodesInText(`${code.slice(0, 48)}\n${code.slice(48)}\ndeadbeef`)
    ).toEqual([code])
  })
  it.each([
    `https://example.com/#${code}`,
    code + "f",
    code.slice(0, -1),
    "ditto_rec_invalid",
    "unrelated content",
  ])("rejects incomplete, URL and unrelated text", (text) => {
    expect(recoveryCodesInText(text)).toEqual([])
  })
  it("passes local bytes to PDF.js and destroys the worker after extraction", async () => {
    const destroy = documentWith(`Your recovery code\n${code}`)
    const network = vi.spyOn(globalThis, "fetch")
    try {
      expect(await scanRecoveryPdf(file())).toBe(code)
      expect(mocks.getDocument).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.any(Uint8Array),
          useWorkerFetch: false,
          maxImageSize: 4_000_000,
        })
      )
      expect(destroy).toHaveBeenCalledOnce()
      expect(network).not.toHaveBeenCalled()
    } finally {
      network.mockRestore()
    }
  })
  it("rejects conflicting recovery codes across pages", async () => {
    const destroy = documentWith(code, `ditto_rec_${"a".repeat(64)}`)
    expect(await scanRecoveryPdf(file())).toBeNull()
    expect(destroy).toHaveBeenCalledOnce()
  })
  it("limits file size, page count, and validates the PDF signature", async () => {
    expect(await scanRecoveryPdf({ size: 9 * 1024 * 1024 } as File)).toBeNull()
    expect(await scanRecoveryPdf(file("not a pdf"))).toBeNull()
    expect(mocks.getDocument).not.toHaveBeenCalled()
    const destroy = documentWith(code, "", "", "")
    expect(await scanRecoveryPdf(file())).toBeNull()
    expect(destroy).toHaveBeenCalledOnce()
  })
  it("destroys a malformed/password-protected PDF task", async () => {
    const destroy = vi.fn().mockResolvedValue(undefined)
    mocks.getDocument.mockReturnValue({
      destroy,
      promise: Promise.reject(new Error("unreadable PDF")),
    })
    await expect(scanRecoveryPdf(file())).rejects.toThrow("unreadable PDF")
    expect(destroy).toHaveBeenCalledOnce()
  })
  it("cancels parsing and releases the PDF worker", async () => {
    let reject!: (reason: Error) => void
    const destroy = vi.fn().mockImplementation(() => {
      reject(new DOMException("Cancelled", "AbortError"))
      return Promise.resolve()
    })
    mocks.getDocument.mockReturnValue({
      destroy,
      promise: new Promise((_resolve, fail) => {
        reject = fail
      }),
    })
    const controller = new AbortController()
    const result = scanRecoveryPdf(file(), controller.signal)
    const check = expect(result).rejects.toThrow()
    await vi.waitFor(() => expect(mocks.getDocument).toHaveBeenCalledOnce())
    controller.abort()
    await check
    expect(destroy).toHaveBeenCalled()
  })
})
