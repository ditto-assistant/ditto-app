import { flush } from "solid-js"
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({ track: vi.fn() }))

vi.mock("@/lib/analytics", () => ({
  track: (...args: unknown[]) => mocks.track(...args),
}))

import { EmailLinkSent } from "./EmailLinkPanels"

describe("EmailLinkSent", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    mocks.track.mockReset()
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  const renderSent = (
    onResend: () => Promise<number | null>,
    inboxEvent = "login_open_inbox"
  ) =>
    render(() => (
      <EmailLinkSent
        email="pat@gmail.com"
        onResend={onResend}
        onUseDifferentEmail={() => {}}
        inboxEvent={inboxEvent}
      />
    ))

  it("records inbox shortcuts under the flow that sent the link", () => {
    renderSent(async () => 60, "login_open_inbox")

    fireEvent.click(screen.getByRole("link", { name: "Open Gmail" }))

    expect(mocks.track).toHaveBeenCalledWith("login_open_inbox", {
      provider: "gmail",
    })
    expect(mocks.track).not.toHaveBeenCalledWith(
      "signup_open_inbox",
      expect.anything()
    )
  })

  it("counts down to resend and restarts with the cooldown the send returned", async () => {
    const onResend = vi.fn(async () => 300)
    renderSent(onResend)

    expect(
      screen.getByRole("button", { name: "Resend link in 1:00" })
    ).toBeDisabled()
    vi.advanceTimersByTime(1_000)
    flush()
    expect(
      screen.getByRole("button", { name: "Resend link in 0:59" })
    ).toBeDisabled()
    vi.advanceTimersByTime(59_000)
    flush()

    const resend = screen.getByRole("button", { name: "Resend link" })
    expect(resend).toBeEnabled()
    fireEvent.click(resend)
    await vi.waitFor(() => expect(onResend).toHaveBeenCalledOnce())
    flush()

    // A rate-limited send hands back a longer wait.
    await vi.waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Resend link in 5:00" })
      ).toBeDisabled()
    )
  })

  it("unlocks on time even when a background tab delays the timer", () => {
    renderSent(async () => 60)

    // A throttled tab: 45 seconds pass but the interval fires only once.
    vi.setSystemTime(Date.now() + 45_000)
    vi.advanceTimersByTime(1_000)
    flush()
    expect(
      screen.getByRole("button", { name: "Resend link in 0:14" })
    ).toBeDisabled()

    vi.setSystemTime(Date.now() + 20_000)
    vi.advanceTimersByTime(1_000)
    flush()
    expect(screen.getByRole("button", { name: "Resend link" })).toBeEnabled()
  })

  it("contains a rejected resend and lets the person try again", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {})
    const onResend = vi.fn(async (): Promise<number | null> => {
      throw new Error("network down")
    })
    renderSent(onResend)
    vi.advanceTimersByTime(60_000)
    flush()

    fireEvent.click(screen.getByRole("button", { name: "Resend link" }))
    await vi.waitFor(() => expect(onResend).toHaveBeenCalledOnce())
    flush()

    await vi.waitFor(() =>
      expect(screen.getByRole("button", { name: "Resend link" })).toBeEnabled()
    )
    expect(consoleError).toHaveBeenCalledWith(
      "Error resending the sign-in link:",
      expect.any(Error)
    )
    consoleError.mockRestore()
  })

  it("does not restart the countdown when a resend settles after unmount", async () => {
    let settle!: (cooldown: number) => void
    const onResend = vi.fn(
      () => new Promise<number | null>((resolve) => (settle = resolve))
    )
    const { unmount } = renderSent(onResend)
    vi.advanceTimersByTime(60_000)
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Resend link" }))
    await vi.waitFor(() => expect(onResend).toHaveBeenCalledOnce())

    unmount()
    settle(300)
    await Promise.resolve()
    await Promise.resolve()

    expect(vi.getTimerCount()).toBe(0)
  })

  it.each(["signup_open_inbox", "login_open_inbox"])(
    "warns that the link replaces an unconfirmed password (%s)",
    (inboxEvent) => {
      renderSent(async () => 60, inboxEvent)
      expect(screen.getByText(/the link replaces that password/)).toBeVisible()
    }
  )

  it("keeps the warning out of the status line screen readers announce", () => {
    renderSent(async () => 60)
    expect(screen.getByRole("status")).not.toHaveTextContent(
      /replaces that password/
    )
  })

  it("omits the Forgot your password reference when password sign-in is disabled", () => {
    render(() => (
      <EmailLinkSent
        email="pat@gmail.com"
        onResend={async () => 60}
        onUseDifferentEmail={() => {}}
        inboxEvent="login_open_inbox"
        showPasswordResetHint={false}
      />
    ))

    expect(screen.queryByText(/Forgot your password/i)).not.toBeInTheDocument()
    expect(
      screen.getByText(/verifies your address automatically/i)
    ).toBeVisible()
  })

  it("stays available when the resend sent nothing", async () => {
    const onResend = vi.fn(async () => null)
    renderSent(onResend)
    vi.advanceTimersByTime(60_000)
    flush()

    fireEvent.click(screen.getByRole("button", { name: "Resend link" }))
    await vi.waitFor(() => expect(onResend).toHaveBeenCalledOnce())
    flush()

    await vi.waitFor(() =>
      expect(screen.getByRole("button", { name: "Resend link" })).toBeEnabled()
    )
  })
})
