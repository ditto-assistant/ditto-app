import { flush } from "solid-js"
import { readFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { FirebaseError } from "firebase/app"
import Login from "@/components/Login"
import { AccountSessionEndedError } from "@/lib/accountSessionEnded"
import { DittoHTTPError } from "@/types/errors"
import { auth } from "@/lib/firebase"

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..")
const authStyles = readFileSync(
  resolve(repoRoot, "src/components/shell/auth.css"),
  "utf8"
)

const mocks = vi.hoisted(() => ({
  pathname: "/login",
  previewID: "" as string | undefined,
  searchParams: {} as Record<string, string>,
  authUser: null as {
    uid: string
    email: string | null
    emailVerified: boolean
    providerData: unknown[]
  } | null,
  beginGoogleRedirectSignIn: vi.fn(),
  completeGoogleRedirectSignIn: vi.fn(),
  navigate: vi.fn(),
  setSearchParams: vi.fn(),
  signOut: vi.fn(),
  createUserWithEmailAndPassword: vi.fn(),
  getUser: vi.fn(),
  getUserForAuth: vi.fn(),
  prepareGitHubRecovery: vi.fn(),
  removeGitHubRecovery: vi.fn(),
  googleCustomParameters: vi.fn(),
  hasPendingGoogleRedirect: false,
  platform: {
    isIOS: false,
    isMac: false,
    isMobile: false,
    isTablet: false,
  },
  signInWithEmailAndPassword: vi.fn(),
  signInWithPopup: vi.fn(),
  linkWithCredential: vi.fn(),
  toastError: vi.fn(),
  githubPendingCredential: {
    providerId: "github.com",
    accessToken: "synthetic-secret",
  },
  sendEmailVerification: vi.fn(),
  shouldFallbackGooglePopupToRedirect: false,
  supportsGoogleRedirectHostname: true,
  createUser: vi.fn(),
  accountSessions: [] as Array<{
    id: string
    uid: string
    email: string | null
    displayName: string | null
    photoURL: string | null
    lastActiveAt: number
  }>,
  activeAccountID: "default",
  switchAccount: vi.fn(),
}))

vi.mock("@/lib/previewEnvironment", () => ({
  previewEnvironmentID: () => mocks.previewID,
}))

vi.mock("firebase/app", async (importOriginal) => ({
  ...(await importOriginal<typeof import("firebase/app")>()),
}))
vi.mock("@/lib/toast", () => ({
  toast: { error: mocks.toastError, success: vi.fn(), info: vi.fn() },
}))

vi.mock("@solidjs/router", () => ({
  useLocation: () => ({
    get pathname() {
      return mocks.pathname
    },
    search: "",
  }),
  useNavigate: () => mocks.navigate,
  useSearchParams: () => [mocks.searchParams, mocks.setSearchParams],
}))

vi.mock("@capacitor/core", () => ({
  Capacitor: {
    getPlatform: () => "web",
    isNativePlatform: () => false,
  },
}))

vi.mock("@capacitor-firebase/authentication", () => ({
  FirebaseAuthentication: {
    signInWithApple: vi.fn(),
    signInWithGithub: vi.fn(),
    signInWithGoogle: vi.fn(),
    signInWithTwitter: vi.fn(),
  },
}))

vi.mock("firebase/auth", () => ({
  GithubAuthProvider: class {
    addScope() {
      return this
    }
    static credentialFromError() {
      return mocks.githubPendingCredential
    }
  },
  GoogleAuthProvider: class {
    static credential() {
      return {}
    }
    static credentialFromError() {
      return null
    }
    setCustomParameters(params: Record<string, string>) {
      mocks.googleCustomParameters(params)
    }
  },
  OAuthProvider: class {
    static credentialFromError() {
      return null
    }
    addScope() {}
    credential() {
      return {}
    }
  },
  TwitterAuthProvider: class {
    static credential() {
      return {}
    }
    static credentialFromError() {
      return null
    }
  },
  createUserWithEmailAndPassword: (...args: unknown[]) =>
    mocks.createUserWithEmailAndPassword(...args),
  linkWithCredential: mocks.linkWithCredential,
  sendEmailVerification: (...args: unknown[]) =>
    mocks.sendEmailVerification(...args),
  sendPasswordResetEmail: vi.fn(),
  signInWithCredential: vi.fn(),
  signInWithEmailAndPassword: (...args: unknown[]) =>
    mocks.signInWithEmailAndPassword(...args),
  signInWithPopup: (...args: unknown[]) => mocks.signInWithPopup(...args),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => mocks.authUser,
    signOut: mocks.signOut,
    accountSessions: () => mocks.accountSessions,
    activeAccountID: () => mocks.activeAccountID,
    switchAccount: mocks.switchAccount,
  }),
}))

vi.mock("@/lib/firebase", () => {
  const fakeAuth = {
    signOut: (...args: unknown[]) => mocks.signOut(...args),
    get currentUser() {
      return mocks.authUser
    },
  }
  return {
    auth: fakeAuth,
    getActiveAuth: () => fakeAuth,
    getActiveAccountID: () => mocks.activeAccountID,
    listAccountSessions: () => [],
  }
})

vi.mock("@/lib/githubUnprovisionedRecovery", () => ({
  prepareGitHubRecovery: mocks.prepareGitHubRecovery,
  removeUnprovisionedGitHubIdentity: mocks.removeGitHubRecovery,
}))

vi.mock("@/api/createUser", () => ({
  createUser: (...args: unknown[]) => mocks.createUser(...args),
}))

vi.mock("@/api/getUser", () => ({
  getUser: (...args: unknown[]) => mocks.getUser(...args),
  getUserForAuth: (...args: unknown[]) => mocks.getUserForAuth(...args),
}))

vi.mock("@/lib/googleAuthRedirect", () => ({
  beginGoogleRedirectSignIn: (...args: unknown[]) =>
    mocks.beginGoogleRedirectSignIn(...args),
  completeGoogleRedirectSignIn: (...args: unknown[]) =>
    mocks.completeGoogleRedirectSignIn(...args),
  hasPendingGoogleRedirect: () => mocks.hasPendingGoogleRedirect,
  shouldFallbackGooglePopupToRedirect: () =>
    mocks.shouldFallbackGooglePopupToRedirect,
  supportsGoogleRedirectHostname: () => mocks.supportsGoogleRedirectHostname,
}))

vi.mock("@/lib/platform", () => ({
  getPlatformInfo: () => mocks.platform,
}))

vi.mock("@/components/ui/TermsOfServiceDialog", () => ({
  default: (props: { open: boolean | (() => boolean) }) => {
    const isOpen = () =>
      typeof props.open === "function" ? props.open() : props.open

    return isOpen() ? (
      <div role="dialog" aria-label="Terms of Service">
        Terms of Service
      </div>
    ) : null
  },
}))

function fillInput(label: string, value: string) {
  fireEvent.input(screen.getByLabelText(new RegExp(`^${label}$`, "i")), {
    target: { value },
  })
  flush()
}

describe("Login", () => {
  beforeEach(() => {
    mocks.pathname = "/login"
    mocks.authUser = null
    mocks.beginGoogleRedirectSignIn.mockReset().mockResolvedValue(undefined)
    mocks.completeGoogleRedirectSignIn.mockReset().mockResolvedValue(null)
    mocks.navigate.mockReset()
    mocks.signOut.mockReset()
    mocks.createUserWithEmailAndPassword.mockReset()
    mocks.getUser.mockReset().mockResolvedValue({ ok: {} })
    mocks.getUserForAuth
      .mockReset()
      .mockResolvedValue({ err: new DittoHTTPError(404, "not found") })
    mocks.prepareGitHubRecovery.mockReset().mockResolvedValue(null)
    mocks.removeGitHubRecovery.mockReset().mockResolvedValue(undefined)
    mocks.googleCustomParameters.mockReset()
    mocks.hasPendingGoogleRedirect = false
    Object.assign(mocks.platform, {
      isIOS: false,
      isMac: false,
      isMobile: false,
      isTablet: false,
    })
    mocks.signInWithEmailAndPassword.mockReset()
    mocks.signInWithPopup.mockReset()
    mocks.linkWithCredential.mockReset()
    mocks.toastError.mockReset()
    mocks.sendEmailVerification.mockReset()
    mocks.shouldFallbackGooglePopupToRedirect = false
    mocks.supportsGoogleRedirectHostname = true
    mocks.createUser.mockReset()
    mocks.signOut.mockImplementation(() => {
      mocks.authUser = null
      return Promise.resolve()
    })
    mocks.createUserWithEmailAndPassword.mockImplementation(() => {
      mocks.authUser = {
        uid: "new-user-1",
        email: "new@example.com",
        emailVerified: false,
        providerData: [],
      }

      return Promise.resolve({ user: mocks.authUser })
    })
    mocks.signInWithEmailAndPassword.mockImplementation(() => {
      mocks.authUser = {
        uid: "new-user-1",
        email: "new@example.com",
        emailVerified: false,
        providerData: [],
      }

      return Promise.resolve({ user: mocks.authUser })
    })
    mocks.sendEmailVerification.mockResolvedValue(undefined)
    mocks.createUser.mockResolvedValue({ ok: { userID: "new-user-1" } })
    mocks.accountSessions = []
    mocks.activeAccountID = "default"
    mocks.switchAccount.mockReset()
    mocks.switchAccount.mockResolvedValue(undefined)
  })

  afterEach(() => {
    cleanup()
    mocks.searchParams = {}
    mocks.previewID = ""
    // Login stashes ?redirect= in localStorage (pendingRedirect); drop it so
    // the funnel test cannot leak its destination into later cases.
    localStorage.clear()
  })

  it("hides the preview shortcut during password reset", () => {
    mocks.previewID = "3624"
    render(() => <Login />)
    expect(
      screen.getByRole("button", { name: "Use encrypted test account" })
    ).toBeInTheDocument()
    fireEvent.click(
      screen.getByRole("button", { name: "Forgot your password?" })
    )
    flush()
    expect(
      screen.queryByRole("button", { name: "Use encrypted test account" })
    ).not.toBeInTheDocument()
  })

  it("switches signup to sign-in when selecting the existing preview account", () => {
    mocks.previewID = "3624"
    mocks.pathname = "/signup"
    render(() => <Login />)
    fireEvent.click(
      screen.getByRole("button", { name: "Use encrypted test account" })
    )
    flush()
    expect(mocks.navigate).toHaveBeenCalledWith("/login")
    expect(screen.getByLabelText("Email")).toHaveValue(
      "pr3624-encrypted@preview-test.heyditto.ai"
    )
    expect(
      screen.getByRole("button", { name: /^Sign in$/ })
    ).toBeInTheDocument()
  })

  it("explains how existing accounts link GitHub and preserves the setup destination after sign-in", async () => {
    mocks.searchParams = { redirect: "/github/setup" }
    render(() => <Login />)
    expect(
      screen.getByText(
        /Already use Ditto\? Sign in with your usual method first/
      )
    ).toBeVisible()
    mocks.signInWithPopup.mockResolvedValueOnce({
      user: {
        uid: "existing",
        email: "existing@example.test",
        providerData: [{ providerId: "github.com" }],
      },
    })
    mocks.getUserForAuth.mockResolvedValueOnce({ ok: { userID: "existing" } })
    await fireEvent.click(
      screen.getByRole("button", { name: "Continue with GitHub" })
    )
    await waitFor(() =>
      expect(mocks.navigate).toHaveBeenCalledWith("/github/setup")
    )
  })

  it.each([undefined, "same@example.test"])(
    "identifies a GitHub collision safely with email %s",
    async (email) => {
      mocks.signInWithPopup.mockRejectedValueOnce(
        new FirebaseError(
          "auth/account-exists-with-different-credential",
          "provider-secret-sentinel",
          email ? { email } : {}
        )
      )
      render(() => <Login />)
      await fireEvent.click(
        screen.getByRole("button", { name: "Continue with GitHub" })
      )
      const title = email
        ? `An account with ${email} already exists. Sign in with your existing method first.`
        : "Sign in with your existing method first."
      await waitFor(() =>
        expect(mocks.toastError).toHaveBeenCalledWith(title, expect.anything())
      )
      expect(JSON.stringify(mocks.toastError.mock.calls)).not.toContain(
        "provider-secret-sentinel"
      )
      expect(mocks.linkWithCredential).not.toHaveBeenCalled()
      expect(mocks.createUser).not.toHaveBeenCalled()
    }
  )

  it("never silently attaches a collided GitHub credential after another provider signs in", async () => {
    mocks.signInWithPopup.mockRejectedValueOnce(
      new FirebaseError(
        "auth/account-exists-with-different-credential",
        "provider-secret-sentinel",
        { email: "same@example.test" }
      )
    )
    render(() => <Login />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Continue with GitHub" })
    )
    await waitFor(() => expect(mocks.signInWithPopup).toHaveBeenCalledTimes(1))
    mocks.signInWithPopup.mockResolvedValueOnce({
      user: {
        uid: "existing",
        email: "same@example.test",
        providerData: [{ providerId: "google.com" }],
      },
    })
    mocks.getUser.mockResolvedValueOnce({ ok: { userID: "existing" } })
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Continue with Google" })
      ).not.toBeDisabled()
    )
    await fireEvent.click(
      screen.getByRole("button", { name: "Continue with Google" })
    )
    await waitFor(() => expect(mocks.signInWithPopup).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(mocks.navigate).toHaveBeenCalled())
    expect(mocks.linkWithCredential).not.toHaveBeenCalled()
  })

  it("does not send a new GitHub identity without an email into unprovisioned onboarding", async () => {
    mocks.getUser.mockResolvedValueOnce({ err: new Error("profile missing") })
    mocks.signInWithPopup.mockResolvedValueOnce({
      user: {
        uid: "github-no-email",
        email: null,
        providerData: [{ providerId: "github.com" }],
      },
    })
    render(() => <Login />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Continue with GitHub" })
    )
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Continue with GitHub" })
      ).not.toBeDisabled()
    )
    expect(mocks.createUser).not.toHaveBeenCalled()
    expect(mocks.navigate).not.toHaveBeenCalled()
  })

  it("keeps missing-email guidance and blocks onboarding when clearing the GitHub session fails", async () => {
    mocks.getUser.mockResolvedValueOnce({ err: new Error("profile missing") })
    mocks.signInWithPopup.mockImplementationOnce(async () => {
      mocks.authUser = {
        uid: "github-no-email",
        email: null,
        emailVerified: false,
        providerData: [{ providerId: "github.com" }],
      }
      return { user: mocks.authUser }
    })
    mocks.signOut.mockRejectedValueOnce(
      new Error("synthetic sign-out storage failure")
    )
    render(() => <Login />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Continue with GitHub" })
    )
    await waitFor(() => expect(mocks.signOut).toHaveBeenCalledOnce())
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Continue with GitHub" })
      ).not.toBeDisabled()
    )
    expect(mocks.toastError).toHaveBeenCalledWith(
      "GitHub didn't provide an email address.",
      expect.anything()
    )
    expect(mocks.createUser).not.toHaveBeenCalled()
    expect(mocks.navigate).not.toHaveBeenCalled()
  })

  it("clears the same GitHub identity even if Firebase replaces its user object", async () => {
    const user = {
      uid: "github-no-email",
      email: null,
      emailVerified: false,
      providerData: [{ providerId: "github.com" }],
    }
    mocks.signInWithPopup.mockImplementationOnce(async () => {
      mocks.authUser = user
      return { user }
    })
    mocks.getUserForAuth.mockImplementationOnce(async () => {
      mocks.authUser = { ...user }
      mocks.activeAccountID = "other-slot"
      return { err: new DittoHTTPError(404, "not found") }
    })
    render(() => <Login />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Continue with GitHub" })
    )
    await waitFor(() => expect(mocks.signOut).toHaveBeenCalledOnce())
    expect(mocks.removeGitHubRecovery).not.toHaveBeenCalled()
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
  })

  it.each([null, "existing@example.test"])(
    "fails closed on a profile lookup error for GitHub email %s",
    async (email) => {
      localStorage.setItem("hasSeenTOS", "true")
      const user = {
        uid: "github-no-email",
        email,
        emailVerified: false,
        providerData: [{ providerId: "github.com" }],
      }
      mocks.signInWithPopup.mockImplementationOnce(async () => {
        mocks.authUser = user
        return { user }
      })
      mocks.getUserForAuth.mockResolvedValueOnce({
        err: new DittoHTTPError(500, "lookup failed"),
      })
      render(() => <Login />)
      await fireEvent.click(
        screen.getByRole("button", { name: "Continue with GitHub" })
      )
      await waitFor(() =>
        expect(mocks.toastError).toHaveBeenCalledWith(
          "Couldn't check your account.",
          expect.anything()
        )
      )
      expect(mocks.prepareGitHubRecovery).not.toHaveBeenCalled()
      expect(mocks.removeGitHubRecovery).not.toHaveBeenCalled()
      expect(mocks.signOut).toHaveBeenCalledOnce()
      expect(mocks.createUser).not.toHaveBeenCalled()
      expect(mocks.navigate).not.toHaveBeenCalled()
      expect(localStorage.getItem("hasSeenTOS")).toBe("true")
    }
  )

  it("requires a separate confirmation before removing a new unprovisioned GitHub sign-in", async () => {
    const user = {
      uid: "github-new",
      email: null,
      emailVerified: false,
      providerData: [{ providerId: "github.com" }],
      auth,
    }
    const grant = {
      uid: user.uid,
      slot: "default",
      auth,
      credential: {},
      expiresAt: Date.now() + 60000,
    }
    mocks.signInWithPopup.mockImplementationOnce(async () => {
      mocks.authUser = user
      return { user }
    })
    mocks.prepareGitHubRecovery.mockResolvedValueOnce(grant)
    render(() => <Login />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Continue with GitHub" })
    )
    const dialog = await screen.findByRole("dialog", {
      name: "Remove the new GitHub sign-in?",
    })
    expect(mocks.removeGitHubRecovery).not.toHaveBeenCalled()
    await fireEvent.click(
      within(dialog).getByRole("button", { name: "Not now" })
    )
    expect(mocks.removeGitHubRecovery).not.toHaveBeenCalled()
  })

  it("calls cleanup only after the user confirms", async () => {
    const user = {
      uid: "github-new",
      email: null,
      emailVerified: false,
      providerData: [{ providerId: "github.com" }],
      auth,
    }
    const grant = {
      uid: user.uid,
      slot: "default",
      auth,
      credential: {},
      expiresAt: Date.now() + 60000,
    }
    mocks.signInWithPopup.mockImplementationOnce(async () => {
      mocks.authUser = user
      return { user }
    })
    mocks.prepareGitHubRecovery.mockResolvedValueOnce(grant)
    render(() => <Login />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Continue with GitHub" })
    )
    const dialog = await screen.findByRole("dialog", {
      name: "Remove the new GitHub sign-in?",
    })
    await fireEvent.click(
      within(dialog).getByRole("button", { name: "Remove new sign-in" })
    )
    await waitFor(() =>
      expect(mocks.removeGitHubRecovery).toHaveBeenCalledWith(grant)
    )
  })

  it("names the CLI harness when the CLI device flow sent the user here", () => {
    mocks.pathname = "/signup"
    mocks.searchParams = {
      authReason: "signed-out",
      redirect: "/device?code=ABCD-1234&intent=claude&client=heyditto-cli",
    }
    render(() => <Login />)

    expect(
      screen.getByRole("heading", { name: "Connect Claude Code" })
    ).toBeInTheDocument()
    expect(
      screen.getByText(/Create an account to connect Claude Code/)
    ).toBeInTheDocument()
    // Providers still lead; email stays behind its option.
    expect(
      screen.getByRole("button", { name: "Continue with Google" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("textbox", { name: "First name" })
    ).not.toBeInTheDocument()

    cleanup()
    mocks.pathname = "/login"
    render(() => <Login />)
    expect(
      screen.getByText(/Sign in to connect Claude Code/)
    ).toBeInTheDocument()
  })

  it("asks for the account to add when an MCP account link sent the user here", () => {
    mocks.pathname = "/login"
    mocks.searchParams = {
      authReason: "signed-out",
      redirect: "/device?code=ABCD-1234&intent=mcp_link&client=ditto-mcp",
    }
    render(() => <Login />)

    expect(
      screen.getByRole("heading", { name: "Link a Ditto account" })
    ).toBeInTheDocument()
    expect(
      screen.getByText(/Sign in to the account you want to add/)
    ).toBeInTheDocument()
    expect(screen.queryByText(/your terminal/)).not.toBeInTheDocument()

    cleanup()
    mocks.pathname = "/signup"
    render(() => <Login />)
    expect(
      screen.getByText(/Create the account you want to add/)
    ).toBeInTheDocument()
  })

  it("offers the accounts already signed in on this device", async () => {
    // Mid "Add account": the active slot is a fresh, empty session.
    mocks.activeAccountID = "adding"
    mocks.searchParams = { redirect: "/oauth/consent?client_id=abc" }
    mocks.accountSessions = [
      {
        id: "work",
        uid: "work-uid",
        email: "work@example.com",
        displayName: "Work User",
        photoURL: null,
        lastActiveAt: 1,
      },
    ]
    render(() => <Login />)

    expect(
      screen.getByText("Continue with a signed-in account")
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Use Work User" }))
    flush()
    await Promise.resolve()
    expect(mocks.switchAccount).toHaveBeenCalledWith("work")
  })

  it("hands an account whose session ended back to the sign-in form", async () => {
    const work = {
      id: "work",
      uid: "work-uid",
      email: "work@example.com",
      displayName: "Work User",
      photoURL: null,
      lastActiveAt: 1,
    }
    mocks.activeAccountID = "adding"
    mocks.accountSessions = [work]
    mocks.switchAccount.mockRejectedValueOnce(
      new AccountSessionEndedError(work)
    )
    vi.spyOn(console, "error").mockImplementationOnce(() => {})
    render(() => <Login />)

    fireEvent.click(screen.getByRole("button", { name: "Use Work User" }))
    flush()

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "work@example.com was signed out on this device. Sign in again."
    )
    expect(screen.getByLabelText(/^Email$/i)).toHaveValue("work@example.com")
    expect(mocks.navigate).not.toHaveBeenCalled()
  })

  it("hides the signed-in account list when none are saved", () => {
    render(() => <Login />)

    expect(
      screen.queryByText("Continue with a signed-in account")
    ).not.toBeInTheDocument()
  })

  it("submits input event values with the sign-in button without requiring blur", () => {
    render(() => <Login />)

    fillInput("Email", "person@example.com")
    fillInput("Password", "secret123")
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }))
    flush()

    expect(mocks.signInWithEmailAndPassword).toHaveBeenCalledWith(
      expect.anything(),
      "person@example.com",
      "secret123"
    )
  })

  it("submits input event values through the native form path used by Enter", () => {
    render(() => <Login />)

    fillInput("Email", "keyboard@example.com")
    const passwordInput = screen.getByLabelText<HTMLInputElement>(/^Password$/i)
    fireEvent.input(passwordInput, { target: { value: "keyboard-secret" } })
    flush()

    const form = passwordInput.closest("form")
    expect(form).not.toBeNull()
    fireEvent.submit(form!)
    flush()

    expect(mocks.signInWithEmailAndPassword).toHaveBeenCalledWith(
      expect.anything(),
      "keyboard@example.com",
      "keyboard-secret"
    )
  })

  it("uses same-origin Google redirect on mobile web", async () => {
    mocks.platform.isMobile = true

    render(() => <Login />)
    fireEvent.click(
      screen.getByRole("button", { name: "Continue with Google" })
    )
    flush()

    await waitFor(() =>
      expect(mocks.beginGoogleRedirectSignIn).toHaveBeenCalledWith(
        expect.anything(),
        "/"
      )
    )
    expect(mocks.signInWithPopup).not.toHaveBeenCalled()
  })

  it("lands a brand-new Google account in the app, with no Terms pop-up", async () => {
    mocks.getUser.mockResolvedValue({ err: new Error("user not found") })
    mocks.signInWithPopup.mockImplementation(() => {
      mocks.authUser = {
        uid: "social-new-1",
        email: "social@example.com",
        emailVerified: true,
        providerData: [],
      }
      return Promise.resolve({ user: mocks.authUser })
    })

    render(() => <Login />)
    fireEvent.click(
      screen.getByRole("button", { name: "Continue with Google" })
    )
    flush()

    // The welcome modal in the app collects the Terms; no setup route.
    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith("/"))
    expect(mocks.navigate).not.toHaveBeenCalledWith("/onboarding")
    expect(mocks.createUser).toHaveBeenCalled()
    expect(
      screen.queryByRole("dialog", { name: "Terms of Service" })
    ).not.toBeInTheDocument()
  })

  it("keeps a new Google account's deep link instead of forcing onboarding", async () => {
    mocks.searchParams = {
      redirect: "/onboarding?template=google-docs-notion",
    }
    mocks.getUser.mockResolvedValue({ err: new Error("user not found") })
    mocks.signInWithPopup.mockImplementation(() => {
      mocks.authUser = {
        uid: "social-new-2",
        email: "social2@example.com",
        emailVerified: true,
        providerData: [],
      }
      return Promise.resolve({ user: mocks.authUser })
    })

    render(() => <Login />)
    fireEvent.click(
      screen.getByRole("button", { name: "Continue with Google" })
    )
    flush()

    await waitFor(() =>
      expect(mocks.navigate).toHaveBeenCalledWith(
        "/onboarding?template=google-docs-notion"
      )
    )
    expect(mocks.navigate).not.toHaveBeenCalledWith("/onboarding")
  })

  it("preserves password value and exposes visibility state accessibly", () => {
    render(() => <Login />)

    const passwordInput = screen.getByLabelText<HTMLInputElement>(/^Password$/i)
    const showPasswordButton = screen.getByRole("button", {
      name: "Show password",
    })

    expect(passwordInput).toHaveAttribute("type", "password")
    expect(passwordInput).toHaveAttribute("autocomplete", "current-password")
    expect(showPasswordButton).toHaveAttribute(
      "aria-controls",
      "login-password"
    )
    expect(showPasswordButton).toHaveAttribute("aria-pressed", "false")

    fireEvent.input(passwordInput, { target: { value: "still-secret" } })
    flush()
    fireEvent.click(showPasswordButton)
    flush()

    expect(passwordInput).toHaveAttribute("type", "text")
    expect(passwordInput).toHaveValue("still-secret")
    expect(
      screen.getByRole("button", { name: "Hide password" })
    ).toHaveAttribute("aria-pressed", "true")
  })

  it("opens /signup as a provider picker with Email as one of the options", () => {
    mocks.pathname = "/signup"
    render(() => <Login />)

    expect(
      screen.getByRole("heading", { name: "Create account" })
    ).toBeInTheDocument()
    // Providers lead; the email form (and its submit) stays hidden until the
    // Email option is picked.
    expect(
      screen.getByRole("button", { name: "Continue with Google" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Sign up with email" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Create account" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("textbox", { name: "First name" })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Sign in instead" })
    ).toBeInTheDocument()
  })

  it("reveals the email form behind the Email option and hides the providers", () => {
    mocks.pathname = "/signup"
    render(() => <Login />)

    fireEvent.click(screen.getByRole("button", { name: "Sign up with email" }))
    flush()

    expect(mocks.setSearchParams).toHaveBeenCalledWith({ method: "email" })
    expect(
      screen.getByRole("textbox", { name: "First name" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Create account" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Continue with Google" })
    ).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "All sign-up options" }))
    flush()

    expect(mocks.setSearchParams).toHaveBeenCalledWith({ method: undefined })
    expect(
      screen.getByRole("button", { name: "Continue with Google" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Create account" })
    ).not.toBeInTheDocument()
  })

  it("navigates to /signup when switching to create-account mode", () => {
    render(() => <Login />)

    fireEvent.click(screen.getByRole("button", { name: "Create an account" }))
    flush()

    expect(mocks.navigate).toHaveBeenCalledWith("/signup")
    expect(
      screen.getByRole("button", { name: "Sign up with email" })
    ).toBeInTheDocument()
  })

  it("shows a verification screen after email signup instead of opening terms", async () => {
    render(() => <Login />)

    fireEvent.click(screen.getByRole("button", { name: "Create an account" }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Sign up with email" }))
    flush()
    fillInput("First Name", "New")
    fillInput("Last Name", "User")
    fillInput("Email", "new@example.com")
    fillInput("Password", "secret123")
    fillInput("Confirm password", "secret123")

    fireEvent.click(screen.getByRole("button", { name: "Create account" }))
    flush()

    expect(
      await screen.findByRole("heading", { name: "Account created" })
    ).toBeInTheDocument()
    expect(
      screen.getByText("Verify your email before signing in to Ditto.", {
        exact: false,
      })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Back to login" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Try again in a minute" })
    ).toBeDisabled()
    const inboxNav = screen.getByRole("navigation", { name: "Open your inbox" })
    expect(
      within(inboxNav)
        .getAllByRole("link")
        .map((link) => link.getAttribute("aria-label"))
    ).toEqual([
      "Open Gmail",
      "Open Outlook",
      "Open Yahoo Mail",
      "Open iCloud Mail",
    ])
    expect(
      within(inboxNav).getByRole("link", { name: "Open Gmail" })
    ).toHaveAttribute(
      "href",
      "https://mail.google.com/mail/u/?authuser=new%40example.com"
    )
    expect(
      screen.queryByRole("dialog", { name: "Terms of Service" })
    ).not.toBeInTheDocument()
    expect(mocks.sendEmailVerification).toHaveBeenCalledOnce()
    expect(mocks.sendEmailVerification).toHaveBeenCalledWith(mocks.authUser, {
      url: `${window.location.origin}/login`,
      handleCodeInApp: false,
    })
    expect(mocks.createUserWithEmailAndPassword).toHaveBeenCalledWith(
      expect.anything(),
      "new@example.com",
      "secret123"
    )
    expect(mocks.createUser).toHaveBeenCalledWith({
      userID: "new-user-1",
      email: "new@example.com",
      firstName: "New",
      lastName: "User",
    })
  })

  it("keeps the login surface scrollable on mobile-sized screens", () => {
    render(() => <Login />)

    const scrollRoot = document.querySelector("[data-login-scroll-root]")

    expect(scrollRoot).toHaveClass("h-dvh")
    expect(scrollRoot).toHaveClass("overflow-y-auto")
    expect(scrollRoot).toHaveClass("[-webkit-overflow-scrolling:touch]")
    expect(scrollRoot).toHaveClass("[touch-action:pan-y]")
  })

  it("loads the portal semantic colors without the full application shell", () => {
    const loadCSS = (filename: string): string => {
      const absolute = resolve(repoRoot, filename)
      return readFileSync(absolute, "utf8").replace(
        /@import "([^"]+)";/g,
        (_, imported: string) => loadCSS(resolve(dirname(absolute), imported))
      )
    }
    const standalone = loadCSS("src/components/shell/auth.css")
    const application = loadCSS("src/components/shell/app.css")
    const portalColors = (css: string) =>
      /\.product-shell,\s*\.portal-scope\s*\{([^}]+)\}/.exec(css)?.[1]
    expect(portalColors(standalone)).toBeDefined()
    expect(portalColors(standalone)).toBe(portalColors(application))
    expect(portalColors(standalone)).toContain("--input: var(--app-line)")
    expect(standalone).toContain("--app-line:")
    render(() => <Login />)
    expect(document.querySelector("[data-login-scroll-root]")).toHaveClass(
      "portal-scope"
    )
  })

  it("keeps login content below native safe areas", () => {
    expect(authStyles).toMatch(
      /\.auth-shell \{[\s\S]*?padding-top:\s*calc\(\s*env\(safe-area-inset-top, 0px\)\s*\+\s*clamp\(0\.75rem, 2dvh, 1\.5rem\)\s*\);/
    )
    expect(authStyles).toMatch(
      /\.auth-shell \{[\s\S]*?padding-bottom:\s*calc\(\s*env\(safe-area-inset-bottom, 0px\)\s*\+\s*clamp\(0\.75rem, 2dvh, 1\.5rem\)\s*\);/
    )
  })

  it("signs out the unverified signup session when returning to login", async () => {
    render(() => <Login />)

    fireEvent.click(screen.getByRole("button", { name: "Create an account" }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Sign up with email" }))
    flush()
    fillInput("First Name", "New")
    fillInput("Last Name", "User")
    fillInput("Email", "new@example.com")
    fillInput("Password", "secret123")
    fillInput("Confirm password", "secret123")

    fireEvent.click(screen.getByRole("button", { name: "Create account" }))
    flush()

    await screen.findByRole("heading", { name: "Account created" })
    fireEvent.click(screen.getByRole("button", { name: "Back to login" }))
    flush()

    expect(mocks.signOut).toHaveBeenCalledOnce()
    expect(
      await screen.findByRole("heading", { name: "Sign in to Ditto" })
    ).toBeInTheDocument()
    expect(screen.getByLabelText<HTMLInputElement>(/^Email$/i).value).toBe(
      "new@example.com"
    )
  })

  it("keeps the unverified-login resend button on cooldown after signup", async () => {
    render(() => <Login />)

    fireEvent.click(screen.getByRole("button", { name: "Create an account" }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Sign up with email" }))
    flush()
    fillInput("First Name", "New")
    fillInput("Last Name", "User")
    fillInput("Email", "new@example.com")
    fillInput("Password", "secret123")
    fillInput("Confirm password", "secret123")

    fireEvent.click(screen.getByRole("button", { name: "Create account" }))
    flush()

    await screen.findByRole("heading", { name: "Account created" })
    fireEvent.click(screen.getByRole("button", { name: "Back to login" }))
    flush()

    await screen.findByRole("heading", { name: "Sign in to Ditto" })
    fillInput("Password", "secret123")
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }))
    flush()

    expect(
      await screen.findByText("Please verify your email before signing in.")
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Try again in a minute" })
    ).toBeDisabled()
    expect(mocks.sendEmailVerification).toHaveBeenCalledOnce()
  })
})
