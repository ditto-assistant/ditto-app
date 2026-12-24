import { flush } from "solid-js"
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
  user: vi.fn(() => ({ uid: "one", email: "paper+test6@example.org" })),
  sessions: vi.fn((): { uid: string; profile: { handle: string } }[] => []),
  qr: vi.fn(),
  pdf: vi.fn(),
  download: vi.fn(),
  native: vi.fn(),
  toastError: vi.fn(),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: mocks.user, accountSessions: mocks.sessions }),
}))
vi.mock("@/lib/vaultRecoveryKit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/vaultRecoveryKit")>()),
  recoveryQr: mocks.qr,
  recoveryPdf: mocks.pdf,
}))
vi.mock("@/lib/artifactDownloads", () => ({ downloadBlob: mocks.download }))
vi.mock("@/lib/platform", () => ({ isNativePlatform: mocks.native }))
vi.mock("@/lib/toast", () => ({
  toast: { error: mocks.toastError, success: vi.fn() },
}))
afterEach(() => {
  cleanup()
  vi.resetAllMocks()
})
describe("RecoveryKit", () => {
  it("downloads the QR image locally without calling fetch", async () => {
    mocks.qr.mockResolvedValue("data:image/png;base64,AQID")
    const fetchSpy = vi.spyOn(globalThis, "fetch")
    try {
      render(() => <RecoveryKit code="synthetic-code" />)
      flush()
      const button = screen.getByRole("button", { name: "Save QR image" })
      await waitFor(() => expect(button.hasAttribute("disabled")).toBe(false))
      fireEvent.click(button)
      flush()
      await waitFor(() => expect(mocks.download).toHaveBeenCalledTimes(1))
      const [blob, filename] = mocks.download.mock.calls[0]
      expect(blob.type).toBe("image/png")
      expect(blob.size).toBe(3)
      expect(filename).toBe("ditto-recovery-kit.png")
      expect(fetchSpy).not.toHaveBeenCalled()
    } finally {
      fetchSpy.mockRestore()
    }
  })

  it("downloads a PDF containing the current code", async () => {
    mocks.qr.mockResolvedValue("data:image/png;base64,test")
    mocks.pdf.mockResolvedValue(new Uint8Array([1, 2]))
    render(() => <RecoveryKit code="synthetic-code" />)
    flush()
    const button = screen.getByRole("button", {
      name: "Download recovery kit (PDF)",
    })
    await waitFor(() => expect(button.hasAttribute("disabled")).toBe(false))
    fireEvent.click(button)
    flush()
    await waitFor(() => expect(mocks.download).toHaveBeenCalledTimes(1))
    expect(mocks.pdf).toHaveBeenCalledWith(
      "synthetic-code",
      "data:image/png;base64,test",
      { accountLabel: "pa...st6@example.org" }
    )
    expect(mocks.download.mock.calls[0][1]).toBe(
      "ditto-recovery-kit-pa...st6@example.org.pdf"
    )
  })
  it("uses only the owner's handle and cancels a pending save on account switch", async () => {
    mocks.sessions.mockReturnValue([
      { uid: "two", profile: { handle: "wrong" } },
      { uid: "one", profile: { handle: "@paper_boat" } },
    ])
    mocks.qr.mockResolvedValue("data:image/png;base64,test")
    mocks.pdf.mockResolvedValue(new Uint8Array([1]))
    render(() => <RecoveryKit code="synthetic-code" />)
    const button = screen.getByRole("button", {
      name: "Download recovery kit (PDF)",
    })
    await waitFor(() => expect(button.hasAttribute("disabled")).toBe(false))
    await fireEvent.click(button)
    await waitFor(() => expect(mocks.download).toHaveBeenCalledOnce())
    expect(mocks.pdf.mock.calls[0][2]).toEqual({ accountLabel: "@paper_boat" })
    expect(mocks.download.mock.calls[0][1]).toBe(
      "ditto-recovery-kit-@paper_boat.pdf"
    )
    mocks.pdf.mockImplementationOnce(async () => {
      mocks.user.mockReturnValue({ uid: "two", email: "second@example.org" })
      return new Uint8Array([2])
    })
    await fireEvent.click(button)
    expect(mocks.pdf).toHaveBeenCalledTimes(2)
    expect(mocks.download).toHaveBeenCalledOnce()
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
    flush()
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
    flush()
    setCode("new")
    flush()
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
    flush()
    await screen.findByRole("alert")
    expect(screen.getByRole("button", { name: "Try QR again" })).toBeTruthy()
    expect(mocks.download).not.toHaveBeenCalled()
  })

  // Capacitor's iOS/Android shells ignore <a download>, so the web path
  // "succeeds" while saving nothing. Native uses the share sheet instead.
  it("saves through the share sheet in the native app", async () => {
    mocks.native.mockReturnValue(true)
    mocks.qr.mockResolvedValue("data:image/png;base64,test")
    mocks.pdf.mockResolvedValue(new Uint8Array([1, 2]))
    const share = vi.fn().mockResolvedValue(undefined)
    Object.assign(navigator, { canShare: () => true, share })
    try {
      render(() => <RecoveryKit code="synthetic-code" />)
      flush()
      const button = screen.getByRole("button", {
        name: "Download recovery kit (PDF)",
      })
      await waitFor(() => expect(button.hasAttribute("disabled")).toBe(false))
      fireEvent.click(button)
      flush()
      await waitFor(() => expect(share).toHaveBeenCalledTimes(1))
      const file = share.mock.calls[0][0].files[0] as File
      expect(file.name).toBe("ditto-recovery-kit-pa...st6@example.org.pdf")
      expect(mocks.download).not.toHaveBeenCalled()
      expect(mocks.toastError).not.toHaveBeenCalled()
    } finally {
      Reflect.deleteProperty(navigator, "canShare")
      Reflect.deleteProperty(navigator, "share")
    }
  })

  it("says so instead of silently doing nothing when native cannot save", async () => {
    mocks.native.mockReturnValue(true)
    mocks.qr.mockResolvedValue("data:image/png;base64,test")
    mocks.pdf.mockResolvedValue(new Uint8Array([1, 2]))
    render(() => <RecoveryKit code="synthetic-code" />)
    flush()
    const button = screen.getByRole("button", {
      name: "Download recovery kit (PDF)",
    })
    await waitFor(() => expect(button.hasAttribute("disabled")).toBe(false))
    fireEvent.click(button)
    flush()
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledTimes(1))
    expect(mocks.toastError.mock.calls[0][0]).toMatch(/can't save files/)
    expect(mocks.download).not.toHaveBeenCalled()
  })
})
