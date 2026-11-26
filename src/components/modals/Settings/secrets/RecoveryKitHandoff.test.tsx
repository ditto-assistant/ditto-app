import { createSignal, flush } from "solid-js"
/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import { Dialog, DialogContent } from "@/components/ui/dialog"
import RecoveryKitHandoff from "./RecoveryKitHandoff"

vi.mock("./RecoveryKit", () => ({
  default: (props: { code: string }) => (
    <div data-testid="mock-recovery-kit">{props.code}</div>
  ),
}))

afterEach(() => {
  cleanup()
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
})
