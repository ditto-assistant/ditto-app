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
import RecoveryScanner from "./RecoveryScanner"

const mocks = vi.hoisted(() => ({
  pdf: vi.fn(),
  decode: vi.fn(),
  frame: vi.fn(),
  image: vi.fn(),
}))
vi.mock("@/lib/vaultRecoveryPdf", () => ({ scanRecoveryPdf: mocks.pdf }))
vi.mock("@/lib/vaultRecoveryScanner", () => ({
  decodeRecoveryPixels: mocks.decode,
  recoveryFrame: mocks.frame,
  scanRecoveryImage: mocks.image,
}))
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.resetAllMocks()
  Reflect.deleteProperty(navigator, "mediaDevices")
})
const code = `ditto_rec_${"0123456789abcdef".repeat(4)}`
function camera() {
  const stop = vi.fn()
  const stream = { getTracks: () => [{ stop }] } as unknown as MediaStream
  const getUserMedia = vi.fn().mockResolvedValue(stream)
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: { getUserMedia },
  })
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined)
  mocks.frame.mockReturnValue({
    data: new Uint8ClampedArray(4),
    width: 1,
    height: 1,
  })
  return { stop, stream, getUserMedia }
}
describe("RecoveryScanner lifecycle", () => {
  it("offers file recovery instead of camera scanning in Electron", async () => {
    vi.stubGlobal("dittoDesktop", { platform: "electron" })
    const cam = camera()
    mocks.image.mockResolvedValue(code)
    const onScan = vi.fn()
    render(() => <RecoveryScanner onScan={onScan} />)
    expect(screen.queryByRole("button", { name: "Scan QR code" })).toBeNull()
    expect(
      screen.getByRole("button", { name: "Upload recovery PDF" })
    ).toBeEnabled()
    fireEvent.change(screen.getByLabelText("Choose recovery QR image"), {
      target: {
        files: [new File(["fixture"], "kit.png", { type: "image/png" })],
      },
    })
    await waitFor(() => expect(onScan).toHaveBeenCalledExactlyOnceWith(code))
    expect(cam.getUserMedia).not.toHaveBeenCalled()
  })

  it("fills from an uploaded PDF without submitting recovery", async () => {
    mocks.pdf.mockResolvedValue(code)
    const onScan = vi.fn()
    render(() => <RecoveryScanner onScan={onScan} />)
    flush()
    fireEvent.change(screen.getByLabelText("Choose recovery PDF"), {
      target: {
        files: [
          new File(["%PDF-fixture"], "kit.pdf", { type: "application/pdf" }),
        ],
      },
    })
    flush()
    await waitFor(() => expect(onScan).toHaveBeenCalledExactlyOnceWith(code))
  })
  it("aborts a PDF import on cancellation and ignores its late result", async () => {
    let finish!: (value: string) => void
    mocks.pdf.mockReturnValue(
      new Promise<string>((done) => {
        finish = done
      })
    )
    const onScan = vi.fn()
    render(() => <RecoveryScanner onScan={onScan} />)
    flush()
    fireEvent.change(screen.getByLabelText("Choose recovery PDF"), {
      target: {
        files: [
          new File(["%PDF-fixture"], "kit.pdf", { type: "application/pdf" }),
        ],
      },
    })
    flush()
    await waitFor(() => expect(mocks.pdf).toHaveBeenCalledOnce())
    const signal = mocks.pdf.mock.calls[0][1] as AbortSignal
    fireEvent.click(screen.getByRole("button", { name: "Cancel import" }))
    flush()
    expect(signal.aborted).toBe(true)
    finish(code)
    await Promise.resolve()
    expect(onScan).not.toHaveBeenCalled()
  })
  it("keeps paste and scan available when a PDF has no usable code", async () => {
    mocks.pdf.mockResolvedValue(null)
    const onScan = vi.fn()
    render(() => <RecoveryScanner onScan={onScan} />)
    flush()
    fireEvent.change(screen.getByLabelText("Choose recovery PDF"), {
      target: {
        files: [
          new File(["%PDF-fixture"], "kit.pdf", { type: "application/pdf" }),
        ],
      },
    })
    flush()
    await screen.findByText(
      /Choose a Ditto recovery PDF with one recovery code/
    )
    expect(onScan).not.toHaveBeenCalled()
    expect(
      screen
        .getByRole("button", { name: "Scan QR code" })
        .hasAttribute("disabled")
    ).toBe(false)
  })
  it("starts only on a click, fills a code without submitting, and stops the camera", async () => {
    const cam = camera()
    mocks.decode.mockResolvedValue(code)
    const onScan = vi.fn()
    render(() => <RecoveryScanner onScan={onScan} />)
    flush()
    expect(cam.getUserMedia).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Scan QR code" }))
    flush()
    await waitFor(() => expect(onScan).toHaveBeenCalledExactlyOnceWith(code))
    expect(cam.stop).toHaveBeenCalledTimes(1)
    expect(screen.queryByLabelText("Recovery QR camera preview")).toBeNull()
  })
  it("stops a permission request that resolves after cancellation", async () => {
    const cam = camera()
    let allow!: (value: MediaStream) => void
    cam.getUserMedia.mockReturnValue(
      new Promise<MediaStream>((done) => {
        allow = done
      })
    )
    const onScan = vi.fn()
    render(() => <RecoveryScanner onScan={onScan} />)
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Scan QR code" }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Cancel scan" }))
    flush()
    allow(cam.stream)
    await waitFor(() => expect(cam.stop).toHaveBeenCalledTimes(1))
    expect(onScan).not.toHaveBeenCalled()
  })
  it("stops the active camera on unmount and ignores an in-flight decode", async () => {
    const cam = camera()
    let decode!: (value: string) => void
    mocks.decode.mockReturnValue(
      new Promise<string>((done) => {
        decode = done
      })
    )
    const onScan = vi.fn()
    const view = render(() => <RecoveryScanner onScan={onScan} />)
    fireEvent.click(screen.getByRole("button", { name: "Scan QR code" }))
    flush()
    await waitFor(() => expect(mocks.decode).toHaveBeenCalledTimes(1))
    view.unmount()
    decode(code)
    await Promise.resolve()
    expect(cam.stop).toHaveBeenCalledTimes(1)
    expect(onScan).not.toHaveBeenCalled()
  })
  it("stops when the recovery form becomes disabled", async () => {
    const cam = camera()
    mocks.decode.mockResolvedValue(null)
    const [disabled, setDisabled] = createSignal(false)
    render(() => <RecoveryScanner disabled={disabled()} onScan={vi.fn()} />)
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Scan QR code" }))
    flush()
    await waitFor(() => expect(mocks.decode).toHaveBeenCalledTimes(1))
    setDisabled(true)
    flush()
    expect(cam.stop).toHaveBeenCalledTimes(1)
  })
  it("offers image/manual fallback after permission denial without leaking raw errors", async () => {
    const cam = camera()
    cam.getUserMedia.mockRejectedValue(new Error("private-device-details"))
    render(() => <RecoveryScanner onScan={vi.fn()} />)
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Scan QR code" }))
    flush()
    await screen.findByText(/Allow camera access and try again/)
    expect(screen.queryByText(/private-device-details/)).toBeNull()
    expect(screen.getByRole("button", { name: "Use QR image" })).toBeTruthy()
  })
  it("reads an image locally and fills the existing recovery value", async () => {
    mocks.image.mockResolvedValue(code)
    const onScan = vi.fn()
    render(() => <RecoveryScanner onScan={onScan} />)
    flush()
    fireEvent.change(screen.getByLabelText("Choose recovery QR image"), {
      target: {
        files: [new File(["fixture"], "qr.png", { type: "image/png" })],
      },
    })
    flush()
    await waitFor(() => expect(onScan).toHaveBeenCalledExactlyOnceWith(code))
  })
})
