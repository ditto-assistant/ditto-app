/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import { recoveryCodeOnScreen } from "@/lib/recoveryCodeOnScreen"
import ReissueRecoveryKitDialog from "./ReissueRecoveryKitDialog"

const mocks = vi.hoisted(() => ({ reissue: vi.fn() }))

vi.mock("@/hooks/useSecrets", () => ({
  useReissueRecoveryKit: () => ({ mutate: mocks.reissue, isPending: false }),
  useRotatePassphrase: () => ({ mutate: vi.fn(), isPending: false }),
  useRecoverPassphrase: () => ({ mutate: vi.fn(), isPending: false }),
}))
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }))

afterEach(() => {
  cleanup()
  vi.resetAllMocks()
})

const NEW_CODE = `ditto_rec_${"fedcba9876543210".repeat(4)}`

function issueKit() {
  mocks.reissue.mockImplementation(
    (
      _p: string,
      opts?: { onSuccess?: (r: { recoveryCode: string }) => void }
    ) => opts?.onSuccess?.({ recoveryCode: NEW_CODE })
  )
  fireEvent.input(screen.getByLabelText(/Current passphrase/i), {
    target: { value: "correct horse battery staple" },
  })
  fireEvent.click(
    screen.getByRole("button", { name: /Get a new recovery kit/i })
  )
}

const escape = () =>
  fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" })

describe("ReissueRecoveryKitDialog", () => {
  it("authorises with the current passphrase and shows the new code", () => {
    render(() => <ReissueRecoveryKitDialog open onClose={vi.fn()} />)
    issueKit()
    expect(mocks.reissue).toHaveBeenCalledTimes(1)
    expect(mocks.reissue.mock.calls[0][0]).toBe("correct horse battery staple")
    expect(screen.getByTestId("secrets-recovery-code").textContent).toBe(
      NEW_CODE
    )
    expect(screen.getByText(/old recovery kit no longer works/i)).toBeTruthy()
    // The passphrase does not linger in the form behind the code.
    expect(screen.queryByLabelText(/Current passphrase/i)).toBeNull()
  })

  // Escape must actually reach the dialog in this environment, or the guard
  // test below would pass without testing anything.
  it("closes on Escape while no code is on screen", () => {
    const onClose = vi.fn()
    render(() => <ReissueRecoveryKitDialog open onClose={onClose} />)
    escape()
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  // The old kit is already dead when the code appears. Closing now would leave
  // the user with no working kit and no copy of the new one.
  it("cannot be dismissed while the new code is on screen", () => {
    const onClose = vi.fn()
    render(() => <ReissueRecoveryKitDialog open onClose={onClose} />)
    issueKit()
    expect(recoveryCodeOnScreen()).toBe(true)
    escape()
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.queryByRole("button", { name: /^Close$/i })).toBeNull()
    expect(screen.getByTestId("secrets-recovery-code")).toBeTruthy()

    const done = screen.getByRole("button", { name: /^Continue$/i })
    expect((done as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByTestId("secrets-recovery-ack"))
    fireEvent.click(screen.getByTestId("secrets-recovery-loss-ack"))
    expect((done as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(done)
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(recoveryCodeOnScreen()).toBe(false)
  })

  it("offers the recovery flow to someone who has forgotten the passphrase", () => {
    render(() => <ReissueRecoveryKitDialog open onClose={vi.fn()} />)
    fireEvent.click(screen.getByTestId("forgot-passphrase-link"))
    expect(screen.getByLabelText(/Recovery code/i)).toBeTruthy()
  })
})
