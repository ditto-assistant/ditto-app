import { createSignal, flush } from "solid-js"
/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import { Dialog, DialogContent } from "@/components/ui/dialog"
import RecoveryKitHandoff from "./RecoveryKitHandoff"

const mocks = vi.hoisted(() => ({
  copyTextToClipboard: vi.fn<(text: string) => Promise<boolean>>(),
}))

vi.mock("@/lib/clipboard", () => ({
  copyTextToClipboard: mocks.copyTextToClipboard,
}))

vi.mock("./RecoveryKit", () => ({
  default: (props: { code: string }) => (
    <div data-testid="mock-recovery-kit">{props.code}</div>
  ),
}))

afterEach(() => {
  cleanup()
  mocks.copyTextToClipboard.mockReset()
})

describe("RecoveryKitHandoff", () => {
  it("resets the saved acknowledgement when props.code changes while mounted", () => {
    const [code, setCode] = createSignal(`ditto_rec_${"1".repeat(64)}`)
    const onDone = vi.fn()
    render(() => (
      <Dialog open>
        <DialogContent>
          <RecoveryKitHandoff code={code()} onDone={onDone} />
        </DialogContent>
      </Dialog>
    ))
    flush()

    const checkbox = screen.getByTestId(
      "reissued-recovery-ack"
    ) as HTMLInputElement
    const done = screen.getByRole("button", { name: "Done" })
    expect(checkbox.checked).toBe(false)
    expect(done).toBeDisabled()

    fireEvent.click(checkbox)
    flush()
    expect(checkbox.checked).toBe(true)
    expect(done).not.toBeDisabled()

    setCode(`ditto_rec_${"2".repeat(64)}`)
    flush()
    expect(screen.getByTestId("reissued-recovery-code").textContent).toBe(
      `ditto_rec_${"2".repeat(64)}`
    )
    expect(checkbox.checked).toBe(false)
    expect(done).toBeDisabled()
  })

  it("warns on beforeunload while mounted and removes the listener on unmount", () => {
    const dispatchUnload = () => {
      const event = new Event("beforeunload", { cancelable: true })
      window.dispatchEvent(event)
      return event.defaultPrevented
    }

    expect(dispatchUnload()).toBe(false)
    const view = render(() => (
      <Dialog open>
        <DialogContent>
          <RecoveryKitHandoff
            code={`ditto_rec_${"3".repeat(64)}`}
            onDone={vi.fn()}
          />
        </DialogContent>
      </Dialog>
    ))
    flush()
    expect(dispatchUnload()).toBe(true)

    view.unmount()
    expect(dispatchUnload()).toBe(false)
  })

  it("says on the button that the code was copied, and shows a failed copy", async () => {
    const code = `ditto_rec_${"4".repeat(64)}`
    mocks.copyTextToClipboard
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false)

    render(() => (
      <Dialog open>
        <DialogContent>
          <RecoveryKitHandoff code={code} onDone={vi.fn()} />
        </DialogContent>
      </Dialog>
    ))
    flush()

    const copyButton = screen.getByRole("button", { name: "Copy code" })
    fireEvent.click(copyButton)
    await waitFor(() => expect(copyButton).toHaveTextContent("Copied"))
    expect(mocks.copyTextToClipboard).toHaveBeenCalledWith(code)

    fireEvent.click(copyButton)
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't copy. Select the code and copy it manually."
    )
    expect(copyButton).toHaveTextContent("Copy code")
  })
})
