import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import RecoveryKit from "./RecoveryKit"
const mocks = vi.hoisted(() => ({
  qr: vi.fn(),
  pdf: vi.fn(),
  download: vi.fn(),
}))
vi.mock("@/lib/vaultRecoveryKit", () => ({
  recoveryQr: mocks.qr,
  recoveryPdf: mocks.pdf,
}))
vi.mock("@/lib/artifactDownloads", () => ({ downloadBlob: mocks.download }))
afterEach(() => {
  cleanup()
  vi.resetAllMocks()
})
describe("RecoveryKit", () => {
  it("downloads a PDF containing the current code", async () => {
    mocks.qr.mockResolvedValue("data:image/png;base64,test")
    mocks.pdf.mockResolvedValue(new Uint8Array([1, 2]))
    render(() => <RecoveryKit code="synthetic-code" />)
    const button = screen.getByRole("button", {
      name: "Download recovery kit (PDF)",
    })
    await waitFor(() => expect(button.hasAttribute("disabled")).toBe(false))
    fireEvent.click(button)
    await waitFor(() => expect(mocks.download).toHaveBeenCalledTimes(1))
    expect(mocks.pdf).toHaveBeenCalledWith(
      "synthetic-code",
      "data:image/png;base64,test"
    )
    expect(mocks.download.mock.calls[0][1]).toBe("ditto-recovery-kit.pdf")
  })
  it("does not download an old code after the account/card is removed", async () => {
    mocks.qr.mockResolvedValue("data:image/png;base64/test")
    let resolve!: (bytes: Uint8Array) => void
    mocks.pdf.mockReturnValue(
      new Promise<Uint8Array>((done) => {
        resolve = done
      })
    )
    const view = render(() => <RecoveryKit code="old-code" />)
    const button = screen.getByRole("button", {
      name: "Download recovery kit (PDF)",
    })
    await waitFor(() => expect(button.hasAttribute("disabled")).toBe(false))
    fireEvent.click(button)
    view.unmount()
    resolve(new Uint8Array([1]))
    await Promise.resolve()
    expect(mocks.download).not.toHaveBeenCalled()
  })
  it("ignores a late QR response when the code changes", async () => {
    let finishOld!: (image: string) => void
    mocks.qr
      .mockReturnValueOnce(
        new Promise<string>((done) => {
          finishOld = done
        })
      )
      .mockResolvedValueOnce("data:image/png;base64,new")
    const [code, setCode] = createSignal("old")
    render(() => <RecoveryKit code={code()} />)
    setCode("new")
    await waitFor(() =>
      expect(screen.getByRole("img").getAttribute("src")).toBe(
        "data:image/png;base64,new"
      )
    )
    finishOld("data:image/png;base64,old")
    await Promise.resolve()
    expect(screen.getByRole("img").getAttribute("src")).toBe(
      "data:image/png;base64,new"
    )
  })
  it("keeps a retry and readable-code fallback when QR generation fails", async () => {
    mocks.qr.mockRejectedValue(new Error("offline chunk"))
    render(() => <RecoveryKit code="synthetic-code" />)
    await screen.findByRole("alert")
    expect(screen.getByRole("button", { name: "Try QR again" })).toBeTruthy()
    expect(mocks.download).not.toHaveBeenCalled()
  })
})
