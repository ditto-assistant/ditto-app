import { flush } from "solid-js"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import AuthAction from "@/screens/AuthAction"

const mocks = vi.hoisted(() => ({
  search: "",
  navigate: vi.fn(),
  refreshUser: vi.fn(),
  remintActiveSession: vi.fn(async (..._args: unknown[]) => true),
  applyActionCode: vi.fn(),
  checkActionCode: vi.fn(),
  confirmPasswordReset: vi.fn(),
  sendPasswordResetEmail: vi.fn(),
  verifyPasswordResetCode: vi.fn(),
  currentUser: null as {
    uid: string
    email: string
    emailVerified: boolean
    reload: ReturnType<typeof vi.fn>
    getIdToken: ReturnType<typeof vi.fn>
  } | null,
}))

vi.mock("@solidjs/router", () => ({
  useLocation: () => ({
    pathname: "/auth/action",
    get search() {
      return mocks.search
    },
  }),
  useNavigate: () => mocks.navigate,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    refreshUser: mocks.refreshUser,
  }),
}))

vi.mock("@/lib/sharedSession", () => ({
  remintActiveSession: (...args: unknown[]) =>
    mocks.remintActiveSession(...args),
}))

vi.mock("@/lib/firebase", () => {
  const auth = {
    get currentUser() {
      return mocks.currentUser
    },
  }
  return {
    auth,
    getActiveAuth: () => auth,
  }
})

vi.mock("firebase/auth", () => ({
  applyActionCode: (...args: unknown[]) => mocks.applyActionCode(...args),
  checkActionCode: (...args: unknown[]) => mocks.checkActionCode(...args),
  confirmPasswordReset: (...args: unknown[]) =>
    mocks.confirmPasswordReset(...args),
  sendPasswordResetEmail: (...args: unknown[]) =>
    mocks.sendPasswordResetEmail(...args),
  verifyPasswordResetCode: (...args: unknown[]) =>
    mocks.verifyPasswordResetCode(...args),
}))

vi.mock("@/components/LanguageMenu", () => ({
  LanguageMenu: () => null,
}))

describe("AuthAction", () => {
  beforeEach(() => {
    mocks.search = ""
    mocks.currentUser = null
    mocks.navigate.mockReset()
    mocks.refreshUser.mockReset()
    mocks.remintActiveSession.mockReset().mockResolvedValue(true)
    mocks.applyActionCode.mockReset().mockResolvedValue(undefined)
    mocks.checkActionCode.mockReset()
    mocks.confirmPasswordReset.mockReset().mockResolvedValue(undefined)
    mocks.sendPasswordResetEmail.mockReset().mockResolvedValue(undefined)
    mocks.verifyPasswordResetCode.mockReset()
  })

  afterEach(() => {
    cleanup()
  })

  it("renders a branded Ditto password reset form and completes confirmPasswordReset", async () => {
    mocks.search = "?mode=resetPassword&oobCode=reset-code-1"
    mocks.verifyPasswordResetCode.mockResolvedValue("jane@example.com")

    render(() => <AuthAction />)

    expect(
      await screen.findByRole("heading", { name: "Choose a new password" })
    ).toBeInTheDocument()
    expect(screen.getByText("jane@example.com")).toBeInTheDocument()
    expect(mocks.verifyPasswordResetCode).toHaveBeenCalledWith(
      expect.anything(),
      "reset-code-1"
    )

    fireEvent.input(screen.getByLabelText("New password"), {
      target: { value: "new-secret-123" },
    })
    flush()
    fireEvent.input(screen.getByLabelText("Confirm new password"), {
      target: { value: "new-secret-123" },
    })
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Save new password" }))
    flush()

    expect(
      await screen.findByRole("heading", { name: "Password updated" })
    ).toBeInTheDocument()
    expect(mocks.confirmPasswordReset).toHaveBeenCalledWith(
      expect.anything(),
      "reset-code-1",
      "new-secret-123"
    )
    expect(mocks.navigate).toHaveBeenCalledWith("/auth/action", {
      replace: true,
    })

    fireEvent.click(screen.getByRole("button", { name: "Continue to sign in" }))
    expect(mocks.navigate).toHaveBeenCalledWith("/login")
  })

  it("validates mismatched passwords before calling confirmPasswordReset", async () => {
    mocks.search = "?mode=resetPassword&oobCode=reset-code-2"
    mocks.verifyPasswordResetCode.mockResolvedValue("jane@example.com")

    render(() => <AuthAction />)
    await screen.findByRole("heading", { name: "Choose a new password" })

    fireEvent.input(screen.getByLabelText("New password"), {
      target: { value: "secret123" },
    })
    flush()
    fireEvent.input(screen.getByLabelText("Confirm new password"), {
      target: { value: "different123" },
    })
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Save new password" }))
    flush()

    expect(
      await screen.findByText("Those passwords don't match.")
    ).toBeInTheDocument()
    expect(mocks.confirmPasswordReset).not.toHaveBeenCalled()
  })

  it("applies verifyEmail codes, scrubs the code, and refreshes the active user", async () => {
    const reload = vi.fn(async () => {})
    const getIdToken = vi.fn(async () => "fresh-token")
    mocks.currentUser = {
      uid: "u1",
      email: "jane@example.com",
      emailVerified: true,
      reload,
      getIdToken,
    }
    mocks.search = "?mode=verifyEmail&oobCode=verify-code-1"

    render(() => <AuthAction />)

    expect(
      await screen.findByRole("heading", { name: "Email verified" })
    ).toBeInTheDocument()
    expect(mocks.applyActionCode).toHaveBeenCalledWith(
      expect.anything(),
      "verify-code-1"
    )
    expect(reload).toHaveBeenCalledOnce()
    expect(getIdToken).toHaveBeenCalledWith(true)
    expect(mocks.remintActiveSession).toHaveBeenCalledWith(mocks.currentUser, {
      forceRefresh: false,
    })
    expect(mocks.refreshUser).toHaveBeenCalledOnce()
  })

  it("applies recoverEmail and offers to send a password reset link", async () => {
    mocks.search = "?mode=recoverEmail&oobCode=recover-code-1"
    mocks.checkActionCode.mockResolvedValue({
      operation: "RECOVER_EMAIL",
      data: { email: "owner@example.com" },
    })

    render(() => <AuthAction />)

    expect(
      await screen.findByRole("heading", { name: "Email address restored" })
    ).toBeInTheDocument()
    expect(screen.getByText("owner@example.com")).toBeInTheDocument()

    fireEvent.click(
      screen.getByRole("button", { name: "Send password reset link" })
    )
    flush()

    await waitFor(() =>
      expect(mocks.sendPasswordResetEmail).toHaveBeenCalledWith(
        expect.anything(),
        "owner@example.com",
        expect.objectContaining({ handleCodeInApp: false })
      )
    )
  })

  it("forwards mode=signIn links directly to /login with oobCode and safe redirect", async () => {
    mocks.search =
      "?apiKey=key&oobCode=signin-code&mode=signIn&continueUrl=https%3A%2F%2Flocalhost%3A3000%2Flogin%3Fredirect%3D%252Fsettings"

    render(() => <AuthAction />)

    await waitFor(() =>
      expect(mocks.navigate).toHaveBeenCalledWith(
        expect.stringMatching(/^\/login\?.*oobCode=signin-code/),
        { replace: true }
      )
    )
    expect(mocks.applyActionCode).not.toHaveBeenCalled()
  })

  it("shows a branded error screen when the code is expired or missing", async () => {
    mocks.search = "?mode=resetPassword&oobCode=expired-code"
    mocks.verifyPasswordResetCode.mockRejectedValue(
      Object.assign(new Error("expired"), { code: "auth/expired-action-code" })
    )

    render(() => <AuthAction />)

    expect(
      await screen.findByRole("heading", { name: "Link expired or invalid" })
    ).toBeInTheDocument()
    expect(screen.getByText(/This link has expired/i)).toBeInTheDocument()
  })

  it("scrubs oobCode from the URL when the action mode is unsupported", async () => {
    mocks.search = "?mode=unknown&oobCode=secret-code"

    render(() => <AuthAction />)

    expect(
      await screen.findByRole("heading", { name: "Link expired or invalid" })
    ).toBeInTheDocument()
    expect(mocks.navigate).toHaveBeenCalledWith("/auth/action", {
      replace: true,
    })
  })
})
