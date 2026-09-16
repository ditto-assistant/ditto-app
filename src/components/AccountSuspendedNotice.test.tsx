import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import AccountSuspendedNotice from "./AccountSuspendedNotice"
import {
  ACCOUNT_SUSPENSION_SUPPORT_EMAIL,
  accountSuspension,
  clearAccountSuspension,
  reportAccountSuspension,
} from "@/lib/accountSuspension"

const mocks = vi.hoisted(() => ({
  copyTextToClipboard: vi.fn(),
  signOut: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ signOut: mocks.signOut }),
}))

vi.mock("@/lib/clipboard", () => ({
  copyTextToClipboard: mocks.copyTextToClipboard,
}))

vi.mock("sonner-solid", () => ({
  toast: { success: mocks.toastSuccess, error: mocks.toastError },
}))

describe("AccountSuspendedNotice", () => {
  beforeEach(() => {
    clearAccountSuspension()
    reportAccountSuspension({
      reason: "Unusual API key activity requires a security review.",
      supportEmail: ACCOUNT_SUSPENSION_SUPPORT_EMAIL,
    })
    mocks.copyTextToClipboard.mockReset()
    mocks.copyTextToClipboard.mockResolvedValue(true)
    mocks.signOut.mockReset()
    mocks.signOut.mockResolvedValue(undefined)
    mocks.toastSuccess.mockReset()
    mocks.toastError.mockReset()
  })

  afterEach(() => {
    cleanup()
    clearAccountSuspension()
  })

  it("shows a blocking, human-readable notice with the stored reason", () => {
    render(() => <AccountSuspendedNotice />)

    expect(screen.getByRole("alertdialog")).toHaveAttribute(
      "aria-modal",
      "true"
    )
    expect(
      screen.getByRole("heading", { name: "Your account has been suspended" })
    ).toBeInTheDocument()
    expect(
      screen.getByText("Unusual API key activity requires a security review.")
    ).toBeInTheDocument()
    expect(
      screen.getByText(ACCOUNT_SUSPENSION_SUPPORT_EMAIL)
    ).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Email support" })).toHaveAttribute(
      "href",
      `mailto:${ACCOUNT_SUSPENSION_SUPPORT_EMAIL}`
    )
  })

  it("copies the support email", async () => {
    render(() => <AccountSuspendedNotice />)

    fireEvent.click(screen.getByRole("button", { name: "Copy email" }))

    await waitFor(() => {
      expect(mocks.copyTextToClipboard).toHaveBeenCalledWith(
        ACCOUNT_SUSPENSION_SUPPORT_EMAIL
      )
      expect(mocks.toastSuccess).toHaveBeenCalledWith("Support email copied")
    })
  })

  it("signs out before dismissing the notice", async () => {
    render(() => <AccountSuspendedNotice />)

    fireEvent.click(screen.getByRole("button", { name: "Sign out" }))

    await waitFor(() => {
      expect(mocks.signOut).toHaveBeenCalledOnce()
      expect(accountSuspension()).toBeNull()
    })
  })
})
