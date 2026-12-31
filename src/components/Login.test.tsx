import { clearCrew, pendingCrew } from "@/lib/crewPlan"
import { flush } from "solid-js"
import { readFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { FirebaseError } from "firebase/app"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { getPendingRedirect, setPendingRedirect } from "@/lib/pendingRedirect"
import { readLanding } from "@/lib/landingNote"
import Login from "@/components/Login"
import { userQueryKey } from "@/hooks/useUser"
import { AccountSessionEndedError } from "@/lib/accountSessionEnded"
import { resetInstantStartAutoForTests } from "@/lib/desktopInstantStart"
import { queryClient } from "@/lib/queryClient"
import { toast } from "@/lib/toast"

vi.mock("@/lib/verificationEmail", () => ({
  sendBrandedVerificationEmail: (...args: unknown[]) =>
    mocks.sendEmailVerification(...args),
}))

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..")
const authStyles = readFileSync(
  resolve(repoRoot, "src/components/shell/auth.css"),
  "utf8"
)

vi.mock("@/lib/analytics", () => ({
  track: mocks.track,
  isAnalyticsSuppressed: () => false,
}))

const mocks = vi.hoisted(() => ({
  track: vi.fn(),
  pathname: "/login",
  previewID: "" as string | undefined,
  searchParams: {} as Record<string, string>,
  authUser: null as {
    uid: string
    email: string
    displayName?: string | null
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
  googleCustomParameters: vi.fn(),
  hasPendingGoogleRedirect: false,
  platform: {
    isDesktopApp: false,
    isIOS: false,
    isMac: false,
    isMobile: false,
    isPWA: false,
    isSafari: false,
    isTablet: false,
  },
  signInWithEmailAndPassword: vi.fn(),
  signInWithPopup: vi.fn(),
  fetchSignInMethodsForEmail: vi.fn(),
  credentialFromError: vi.fn(),
  linkWithCredential: vi.fn(),
  linkWithPopup: vi.fn(),
  sendEmailVerification: vi.fn(),
  shouldFallbackGooglePopupToRedirect: false,
  supportsGoogleRedirectHostname: true,
  createUser: vi.fn(),
  updateUserName: vi.fn(),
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
  native: false,
  oauthProviders: [] as Array<{
    providerId: string
    scopes: string[]
    customParameters: Record<string, string>
  }>,
  signInWithCustomToken: vi.fn(),
  signInWithMicrosoft: vi.fn(),
  nativeGetIdToken: vi.fn(),
  nativeSignOut: vi.fn(),
  fetchRegionStatus: vi.fn(),
  addAccount: vi.fn(),
  refreshUser: vi.fn(),
  sendSignInLinkToEmail: vi.fn(),
  signInWithEmailLink: vi.fn(),
  getAdditionalUserInfo: vi.fn(),
  reauthenticateWithCredential: vi.fn(),
  authStateReady: vi.fn(),
  bittensorStatus: vi.fn(),
  createBittensorChallenge: vi.fn(),
  verifyBittensorChallenge: vi.fn(),
  fetchChatGPTSignIn: vi.fn(),
  startChatGPTAuth: vi.fn(),
  finishChatGPTAuth: vi.fn(),
  confirmChatGPTLink: vi.fn(),
}))

// Desktop instant start reads the shared status probe and the challenge API;
// the wallet button keeps its real probe.
vi.mock("@/api/chatgptAuth", () => ({
  fetchChatGPTSignIn: (...args: unknown[]) => mocks.fetchChatGPTSignIn(...args),
  startChatGPTAuth: (...args: unknown[]) => mocks.startChatGPTAuth(...args),
  finishChatGPTAuth: (...args: unknown[]) => mocks.finishChatGPTAuth(...args),
  confirmChatGPTLink: (...args: unknown[]) => mocks.confirmChatGPTLink(...args),
}))

vi.mock("@/hooks/useBittensorSignIn", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useBittensorSignIn")>()),
  bittensorStatus: () => mocks.bittensorStatus(),
}))

vi.mock("@/api/bittensorAuth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/bittensorAuth")>()),
  fetchBittensorStatus: () => mocks.bittensorStatus(),
  createBittensorChallenge: (...args: unknown[]) =>
    mocks.createBittensorChallenge(...args),
  verifyBittensorChallenge: (...args: unknown[]) =>
    mocks.verifyBittensorChallenge(...args),
}))

vi.mock("firebase/app", async (importOriginal) => ({
  ...(await importOriginal<typeof import("firebase/app")>()),
}))

vi.mock("@/lib/previewEnvironment", () => ({
  previewEnvironmentID: () => mocks.previewID,
}))

vi.mock("@/lib/apiBase", () => ({
  getAPIBaseURL: () => "https://api.test",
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
    getPlatform: () => (mocks.native ? "ios" : "web"),
    isNativePlatform: () => mocks.native,
  },
}))

vi.mock("@capacitor-firebase/authentication", () => ({
  FirebaseAuthentication: {
    signInWithApple: vi.fn(),
    signInWithGithub: vi.fn(),
    signInWithGoogle: vi.fn(),
    signInWithTwitter: vi.fn(),
    signInWithMicrosoft: (...args: unknown[]) =>
      mocks.signInWithMicrosoft(...args),
    getIdToken: (...args: unknown[]) => mocks.nativeGetIdToken(...args),
    signOut: (...args: unknown[]) => mocks.nativeSignOut(...args),
  },
}))

vi.mock("firebase/auth", () => ({
  EmailAuthProvider: {
    credentialWithLink: (email: string, link: string) => ({
      kind: "emailLink",
      email,
      link,
    }),
  },
  getAdditionalUserInfo: (...args: unknown[]) =>
    mocks.getAdditionalUserInfo(...args),
  isSignInWithEmailLink: (_auth: unknown, href: string) =>
    new URL(href).searchParams.get("mode") === "signIn",
  reauthenticateWithCredential: (...args: unknown[]) =>
    mocks.reauthenticateWithCredential(...args),
  sendSignInLinkToEmail: (...args: unknown[]) =>
    mocks.sendSignInLinkToEmail(...args),
  signInWithEmailLink: (...args: unknown[]) =>
    mocks.signInWithEmailLink(...args),
  GithubAuthProvider: class {
    static credentialFromError() {
      return mocks.credentialFromError()
    }
  },
  GoogleAuthProvider: class {
    static credential() {
      return {}
    }
    static credentialFromError() {
      return mocks.credentialFromError()
    }
    setCustomParameters(params: Record<string, string>) {
      mocks.googleCustomParameters(params)
    }
  },
  OAuthProvider: class {
    providerId: string
    scopes: string[] = []
    customParameters: Record<string, string> = {}
    constructor(providerId: string) {
      this.providerId = providerId
      mocks.oauthProviders.push(this)
    }
    static credentialFromError() {
      return mocks.credentialFromError()
    }
    addScope(scope: string) {
      this.scopes.push(scope)
    }
    setCustomParameters(params: Record<string, string>) {
      this.customParameters = params
    }
    credential() {
      return {}
    }
  },
  TwitterAuthProvider: class {
    static credential() {
      return {}
    }
    static credentialFromError() {
      return mocks.credentialFromError()
    }
  },
  createUserWithEmailAndPassword: (...args: unknown[]) =>
    mocks.createUserWithEmailAndPassword(...args),
  fetchSignInMethodsForEmail: (...args: unknown[]) =>
    mocks.fetchSignInMethodsForEmail(...args),
  linkWithCredential: (...args: unknown[]) => mocks.linkWithCredential(...args),
  linkWithPopup: (...args: unknown[]) => mocks.linkWithPopup(...args),
  sendEmailVerification: (...args: unknown[]) =>
    mocks.sendEmailVerification(...args),
  sendPasswordResetEmail: vi.fn(),
  signInWithCredential: vi.fn(),
  signInWithCustomToken: (...args: unknown[]) =>
    mocks.signInWithCustomToken(...args),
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
    addAccount: mocks.addAccount,
    refreshUser: mocks.refreshUser,
  }),
}))

vi.mock("@/lib/firebase", () => {
  const auth = {
    get currentUser() {
      return mocks.authUser
    },
    authStateReady: () => mocks.authStateReady(),
  }
  return {
    auth,
    getActiveAuth: () => auth,
    getActiveAccountID: () => mocks.activeAccountID,
    listAccountSessions: () => [],
  }
})

vi.mock("@/lib/sharedSession", () => ({
  remintActiveSession: vi.fn(async () => true),
}))

vi.mock("@/api/createUser", () => ({
  createUser: (...args: unknown[]) => mocks.createUser(...args),
}))

vi.mock("@/api/updateUserName", () => ({
  updateUserName: (...args: unknown[]) => mocks.updateUserName(...args),
}))

vi.mock("@/api/regionStatus", () => ({
  fetchRegionAnswer: (...args: unknown[]) => mocks.fetchRegionStatus(...args),
}))

vi.mock("@/api/getUser", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/getUser")>()),
  getUser: (...args: unknown[]) => mocks.getUser(...args),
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
  isDesktopApp: () => mocks.platform.isDesktopApp,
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
    mocks.fetchRegionStatus.mockReset().mockResolvedValue({
      countryCode: "US",
      regionNotice: null,
      blocked: false,
    })
    mocks.googleCustomParameters.mockReset()
    mocks.hasPendingGoogleRedirect = false
    Object.assign(mocks.platform, {
      isDesktopApp: false,
      isIOS: false,
      isMac: false,
      isMobile: false,
      isPWA: false,
      isSafari: false,
      isTablet: false,
    })
    mocks.signInWithEmailAndPassword.mockReset()
    mocks.signInWithPopup.mockReset()
    mocks.fetchSignInMethodsForEmail.mockReset().mockResolvedValue([])
    mocks.credentialFromError.mockReset().mockReturnValue(null)
    mocks.linkWithCredential.mockReset().mockResolvedValue({})
    mocks.linkWithPopup.mockReset().mockResolvedValue({})
    mocks.sendEmailVerification.mockReset()
    mocks.shouldFallbackGooglePopupToRedirect = false
    mocks.supportsGoogleRedirectHostname = true
    mocks.createUser.mockReset()
    mocks.updateUserName.mockReset().mockResolvedValue({
      ok: { firstName: "", lastName: "", handle: "", username: "" },
    })
    queryClient.clear()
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
    mocks.addAccount.mockReset().mockImplementation(() => {
      // A new account slot starts signed out.
      mocks.authUser = null
      return Promise.resolve()
    })
    mocks.refreshUser.mockReset()
    mocks.sendSignInLinkToEmail.mockReset().mockResolvedValue(undefined)
    mocks.signInWithEmailLink.mockReset()
    mocks.getAdditionalUserInfo.mockReset().mockReturnValue({ isNewUser: true })
    mocks.reauthenticateWithCredential.mockReset().mockResolvedValue({})
    mocks.authStateReady.mockReset().mockResolvedValue(undefined)
    mocks.bittensorStatus.mockReset().mockResolvedValue({
      enabled: false,
      instantStart: false,
      mobileEnabled: false,
    })
    mocks.createBittensorChallenge.mockReset()
    mocks.verifyBittensorChallenge.mockReset()
    mocks.fetchChatGPTSignIn.mockReset().mockResolvedValue(null)
    mocks.startChatGPTAuth.mockReset()
    mocks.finishChatGPTAuth.mockReset()
    mocks.confirmChatGPTLink.mockReset().mockResolvedValue(undefined)
    resetInstantStartAutoForTests()
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    delete window.dittoDesktop
    mocks.native = false
    mocks.oauthProviders = []
    mocks.searchParams = {}
    mocks.previewID = ""
    // Login stashes ?redirect= in localStorage (pendingRedirect); drop it so
    // the funnel test cannot leak its destination into later cases.
    localStorage.clear()
    sessionStorage.clear()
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

  describe("region blocks (backend#1702)", () => {
    const blocked = { countryCode: "IR", regionNotice: null, blocked: true }
    // Let the mount-time check settle so a click does not share it.
    const settle = () => new Promise((done) => setTimeout(done, 0))

    it("explains a blocked region before anyone tries to sign in", async () => {
      mocks.fetchRegionStatus.mockResolvedValue(blocked)
      render(() => <Login />)

      expect(
        await screen.findByRole("heading", {
          name: "Ditto is not available in your region",
        })
      ).toBeInTheDocument()
      expect(
        screen.queryByRole("button", { name: "Continue with Google" })
      ).not.toBeInTheDocument()
    })

    it("shows the region page, not Google's opaque error, when sign-in fails there", async () => {
      const toastError = vi.spyOn(toast, "error")
      mocks.signInWithPopup.mockRejectedValue(
        new FirebaseError("auth/network-request-failed", "network error")
      )
      // The mount check could not reach the backend; the failure asks again.
      mocks.fetchRegionStatus.mockRejectedValueOnce(new Error("offline"))
      render(() => <Login />)
      await waitFor(() => expect(mocks.fetchRegionStatus).toHaveBeenCalled())
      await settle()
      mocks.fetchRegionStatus.mockResolvedValue(blocked)

      fireEvent.click(
        screen.getByRole("button", { name: "Continue with Google" })
      )
      flush()

      expect(
        await screen.findByRole("heading", {
          name: "Ditto is not available in your region",
        })
      ).toBeInTheDocument()
      expect(toastError).not.toHaveBeenCalled()
      toastError.mockRestore()
    })

    it("asks again after a failed check, but not after a served answer", async () => {
      const toastError = vi.spyOn(toast, "error")
      mocks.signInWithPopup.mockRejectedValue(
        new FirebaseError("auth/network-request-failed", "network error")
      )
      mocks.fetchRegionStatus.mockRejectedValueOnce(new Error("offline"))
      render(() => <Login />)
      await waitFor(() =>
        expect(mocks.fetchRegionStatus).toHaveBeenCalledTimes(1)
      )
      await settle()
      const google = () =>
        screen.getByRole("button", { name: "Continue with Google" })

      // The mount check failed, so the first sign-in failure asks again.
      fireEvent.click(google())
      flush()
      await waitFor(() => expect(toastError).toHaveBeenCalledTimes(1))
      expect(mocks.fetchRegionStatus).toHaveBeenCalledTimes(2)

      // That answer said served: the next failure shows its error at once.
      fireEvent.click(google())
      flush()
      await waitFor(() => expect(toastError).toHaveBeenCalledTimes(2))
      expect(mocks.fetchRegionStatus).toHaveBeenCalledTimes(2)
      toastError.mockRestore()
    })

    it("does not remember a check the backend never answered", async () => {
      const toastError = vi.spyOn(toast, "error")
      mocks.signInWithPopup.mockRejectedValue(
        new FirebaseError("auth/network-request-failed", "network error")
      )
      // An outage or old backend: no answer, which must not read as served.
      mocks.fetchRegionStatus.mockResolvedValueOnce(null)
      render(() => <Login />)
      await waitFor(() =>
        expect(mocks.fetchRegionStatus).toHaveBeenCalledTimes(1)
      )
      await settle()
      mocks.fetchRegionStatus.mockResolvedValue(blocked)

      fireEvent.click(
        screen.getByRole("button", { name: "Continue with Google" })
      )
      flush()

      expect(
        await screen.findByRole("heading", {
          name: "Ditto is not available in your region",
        })
      ).toBeInTheDocument()
      expect(toastError).not.toHaveBeenCalled()
      toastError.mockRestore()
    })

    it("still shows the sign-in error everywhere else", async () => {
      const toastError = vi.spyOn(toast, "error")
      mocks.signInWithPopup.mockRejectedValue(
        new FirebaseError("auth/network-request-failed", "network error")
      )
      render(() => <Login />)

      fireEvent.click(
        screen.getByRole("button", { name: "Continue with Google" })
      )
      flush()

      await waitFor(() =>
        expect(toastError).toHaveBeenCalledWith(
          "Error signing in with google.",
          expect.anything()
        )
      )
      expect(
        screen.getByRole("button", { name: "Continue with Google" })
      ).toBeInTheDocument()
      toastError.mockRestore()
    })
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

  it("backfills Google displayName when AirdropMiddleware already created an empty user row", async () => {
    mocks.getUser.mockResolvedValue({
      ok: { firstName: "", lastName: "" },
    })
    mocks.signInWithPopup.mockImplementation(() => {
      mocks.authUser = {
        uid: "social-airdrop-1",
        email: "peyton@example.com",
        displayName: "Peyton Spencer",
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

    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith("/"))
    expect(mocks.updateUserName).toHaveBeenCalledWith(
      {
        firstName: "Peyton",
        lastName: "Spencer",
        onlyIfEmpty: true,
      },
      { expectedUserID: "social-airdrop-1" }
    )
  })

  it("preserves an existing backend lastName when backfilling a multi-word displayName", async () => {
    mocks.getUser.mockResolvedValue({
      ok: { firstName: "", lastName: "ExistingLast" },
    })
    mocks.signInWithPopup.mockImplementation(() => {
      mocks.authUser = {
        uid: "social-airdrop-2",
        email: "peyton2@example.com",
        displayName: "Peyton ProviderLast",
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

    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith("/"))
    expect(mocks.updateUserName).toHaveBeenCalledWith(
      {
        firstName: "Peyton",
        lastName: "ExistingLast",
        onlyIfEmpty: true,
      },
      { expectedUserID: "social-airdrop-2" }
    )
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
    // Used once: the next sign-in on this device doesn't go there (DITTO-3981).
    expect(getPendingRedirect()).toBe("")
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
    // Email is the only field: onboarding asks for the name.
    expect(screen.getAllByRole("textbox").map((field) => field.id)).toEqual([
      "login-email",
    ])
    expect(
      screen.getByRole("button", { name: "Continue with email" })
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
      screen.queryByRole("button", { name: "Continue with email" })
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

  it.each(["auth/network-request-failed", "auth/too-many-requests"])(
    "preserves the created account when verification mail fails (%s)",
    async (code) => {
      mocks.native = true
      mocks.sendEmailVerification.mockRejectedValueOnce(
        new FirebaseError(code, "Email unavailable", {
          retryAfterSeconds: 7200,
        })
      )
      render(() => <Login />)
      fireEvent.click(screen.getByRole("button", { name: "Create an account" }))
      flush()
      fireEvent.click(
        screen.getByRole("button", { name: "Sign up with email" })
      )
      flush()
      fillInput("Email", "new@example.com")
      fillInput("Password", "secret123")
      fillInput("Confirm password", "secret123")
      fireEvent.click(screen.getByRole("button", { name: "Create account" }))
      flush()
      expect(
        await screen.findByRole("heading", { name: "Account created" })
      ).toBeInTheDocument()
      expect(
        screen.getAllByText(/Your account was created, but we couldn't send/)
          .length
      ).toBeGreaterThan(0)
      expect(mocks.createUser).toHaveBeenCalledOnce()
      expect(mocks.createUserWithEmailAndPassword).toHaveBeenCalledOnce()
      if (code === "auth/too-many-requests") {
        expect(
          screen.getAllByText(/Try again once the resend option is available/)
            .length
        ).toBeGreaterThan(0)
        expect(
          screen.getByRole("button", { name: "Try again later" })
        ).toBeDisabled()
      } else {
        expect(
          screen.getByRole("button", { name: "Resend email" })
        ).toBeEnabled()
      }
    }
  )

  it("shows a verification screen after native password signup instead of opening terms", async () => {
    mocks.native = true
    render(() => <Login />)

    fireEvent.click(screen.getByRole("button", { name: "Create an account" }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Sign up with email" }))
    flush()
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
    expect(mocks.sendEmailVerification).toHaveBeenCalledWith(
      mocks.authUser,
      undefined
    )
    expect(mocks.createUserWithEmailAndPassword).toHaveBeenCalledWith(
      expect.anything(),
      "new@example.com",
      "secret123"
    )
    expect(mocks.createUser).toHaveBeenCalledWith({
      userID: "new-user-1",
      email: "new@example.com",
      firstName: "",
      lastName: "",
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

  it("signs out the unverified native signup session when returning to login", async () => {
    mocks.native = true
    render(() => <Login />)

    fireEvent.click(screen.getByRole("button", { name: "Create an account" }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Sign up with email" }))
    flush()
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

  it("keeps the unverified-login resend button on cooldown after native signup", async () => {
    mocks.native = true
    render(() => <Login />)

    fireEvent.click(screen.getByRole("button", { name: "Create an account" }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Sign up with email" }))
    flush()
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

  describe("Email sign-in links", () => {
    const LINK_QUERY = "?apiKey=key&oobCode=one-time-code&mode=signIn&lang=en"
    const rememberSentLink = (email: string, names = {}) =>
      localStorage.setItem(
        "ditto.emailLinkSignIn.v1",
        JSON.stringify({ email, ...names, at: Date.now() })
      )
    const openLink = () =>
      window.history.replaceState(null, "", `/login${LINK_QUERY}`)
    const signInFromLink = (email: string) =>
      mocks.signInWithEmailLink.mockImplementation(() => {
        mocks.authUser = {
          uid: "link-user",
          email,
          emailVerified: true,
          providerData: [{ providerId: "password" }],
        }
        return Promise.resolve({ user: mocks.authUser })
      })

    afterEach(() => {
      window.history.replaceState(null, "", "/")
    })

    it("signs up without a password by default and shows where the link went", async () => {
      mocks.pathname = "/signup"
      render(() => <Login />)

      fireEvent.click(
        screen.getByRole("button", { name: "Sign up with email" })
      )
      flush()
      expect(screen.queryByLabelText(/^Password$/i)).not.toBeInTheDocument()
      fillInput("Email", "new@example.com")
      fireEvent.click(
        screen.getByRole("button", { name: "Continue with email" })
      )
      flush()

      expect(
        await screen.findByRole("heading", { name: "Check your email" })
      ).toBeInTheDocument()
      expect(screen.getByRole("status")).toHaveTextContent("new@example.com")
      expect(mocks.sendSignInLinkToEmail).toHaveBeenCalledWith(
        expect.anything(),
        "new@example.com",
        {
          url: `${window.location.origin}/login`,
          handleCodeInApp: true,
          linkDomain: "app.heyditto.ai",
        }
      )
      expect(mocks.createUserWithEmailAndPassword).not.toHaveBeenCalled()
      // Resend says when it unlocks instead of a bare disabled button.
      expect(
        screen.getByRole("button", { name: "Resend link in 1:00" })
      ).toBeDisabled()

      fireEvent.click(
        screen.getByRole("button", { name: "Use a different email" })
      )
      flush()
      expect(screen.getByLabelText<HTMLInputElement>(/^Email$/i).value).toBe(
        "new@example.com"
      )
      // The address typed for that send is not left behind.
      expect(localStorage.getItem("ditto.emailLinkSignIn.v1")).toBeNull()
    })

    it("asks for the address before sending a sign-up link", () => {
      const toastError = vi.spyOn(toast, "error")
      mocks.pathname = "/signup"
      render(() => <Login />)

      fireEvent.click(
        screen.getByRole("button", { name: "Sign up with email" })
      )
      flush()
      fireEvent.submit(
        screen
          .getByRole("button", { name: "Continue with email" })
          .closest("form")!
      )
      flush()

      expect(toastError).toHaveBeenCalledWith(
        "Please enter your email address."
      )
      expect(mocks.sendSignInLinkToEmail).not.toHaveBeenCalled()
      toastError.mockRestore()
    })

    it("emails a sign-in link from the sign-in form without a password", async () => {
      render(() => <Login />)

      fillInput("Email", "existing@example.com")
      fireEvent.click(
        screen.getByRole("button", { name: "Email me a sign-in link" })
      )
      flush()

      expect(
        await screen.findByRole("heading", { name: "Check your email" })
      ).toBeInTheDocument()
      expect(mocks.sendSignInLinkToEmail).toHaveBeenCalledWith(
        expect.anything(),
        "existing@example.com",
        expect.objectContaining({ handleCodeInApp: true })
      )
      expect(mocks.signInWithEmailAndPassword).not.toHaveBeenCalled()
    })

    const paid =
      "/onboarding?landing=home&utm_campaign=paid&utm_content=run01--worlds"

    it.each([false, true])(
      "counts form entry but not the email callback (callback=%s)",
      (callback) => {
        mocks.searchParams = { redirect: paid }
        if (callback) openLink()
        else mocks.pathname = "/signup"
        mocks.track.mockClear()
        render(() => <Login />)
        flush()
        expect(
          mocks.track.mock.calls.filter(
            ([name]) => name === "campaign_signup_view"
          )
        ).toHaveLength(callback ? 0 : 1)
      }
    )

    it("stages campaign context for a Google signup inferred from the profile lookup", async () => {
      mocks.searchParams = { redirect: paid }
      mocks.getUser.mockResolvedValue({ err: new Error("user not found") })
      mocks.signInWithPopup.mockImplementation(() => {
        mocks.authUser = {
          uid: "google-new",
          email: "google@example.com",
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
      await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith(paid))
      expect(readLanding("google-new")).toMatchObject({ utm_campaign: "paid" })
    })

    it("returns the template through password verification without sharing ad credit", async () => {
      mocks.native = true
      mocks.pathname = "/signup"
      mocks.searchParams = { redirect: paid + "&template=google-docs-notion" }
      render(() => <Login />)
      fireEvent.click(
        screen.getByRole("button", { name: "Sign up with email" })
      )
      flush()
      fillInput("Email", "new@example.com")
      fillInput("Password", "secret123")
      fillInput("Confirm password", "secret123")
      fireEvent.click(screen.getByRole("button", { name: "Create account" }))
      flush()
      await waitFor(() =>
        expect(mocks.sendEmailVerification).toHaveBeenCalledOnce()
      )
      expect(mocks.sendEmailVerification.mock.calls[0][1]).toBe(
        "/onboarding?template=google-docs-notion&landing=home"
      )
      expect(readLanding("new-user-1")).toMatchObject({ utm_campaign: "paid" })
    })

    it("only recovers a Google campaign in the initiating redirect tab", () => {
      setPendingRedirect(paid)
      expect(getPendingRedirect()).toBe("")
      expect(getPendingRedirect(true)).toBe(paid)
      sessionStorage.clear()
      expect(getPendingRedirect(true)).toBe("")
      setPendingRedirect("/companies/join/example")
      expect(getPendingRedirect()).toBe("/companies/join/example")
    })

    it("does not replay a passive tab's ad when Firebase restores another session", async () => {
      setPendingRedirect("/settings")
      mocks.searchParams = { redirect: paid }
      mocks.authUser = {
        uid: "other",
        email: "other@example.com",
        emailVerified: true,
        providerData: [],
      }
      render(() => <Login />)
      await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith("/"))
      expect(mocks.navigate).not.toHaveBeenCalledWith(paid)
      expect(readLanding("other")).toBeNull()
      expect(getPendingRedirect()).toBe("")
    })

    it("does not borrow another tab's paid redirect for an untagged link", async () => {
      localStorage.setItem(
        "ditto.pendingRedirect",
        JSON.stringify({ path: paid, at: Date.now() })
      )
      rememberSentLink("new@example.com")
      signInFromLink("new@example.com")
      openLink()
      render(() => <Login />)
      await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith("/"))
      expect(readLanding("link-user")).toBeNull()
    })

    it.each([
      paid,
      "/onboarding?landing=home",
      "/onboarding?landing=crew-private-b1&utm_source=x&utm_medium=paid_social&utm_campaign=dec26_crew&utm_content=xad-16k-s2&intent=crew-v4-four-support-1-gsm-weekly-p31",
      paid + "&intent=crew-v4-two-support-email",
    ])(
      "carries a Crew plan through email signup to the verified owner %s",
      async (destination) => {
        mocks.searchParams = {
          redirect: destination.includes("&intent=crew-v4")
            ? destination
            : destination + "&intent=crew-v3-support-notes",
        }
        mocks.getAdditionalUserInfo.mockReturnValue({ isNewUser: true })
        rememberSentLink("new@example.com")
        signInFromLink("new@example.com")
        openLink()
        render(() => <Login />)
        await waitFor(() =>
          expect(pendingCrew("link-user")?.team).toBe("Support + Product")
        )
        expect(pendingCrew("other")).toBeNull()
        clearCrew("link-user")
      }
    )
    it("binds the emailed campaign to the verified account before onboarding mounts", async () => {
      mocks.searchParams = { redirect: paid }
      mocks.getAdditionalUserInfo.mockReturnValue({ isNewUser: true })
      rememberSentLink("new@example.com")
      signInFromLink("new@example.com")
      openLink()
      render(() => <Login />)
      await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith(paid))
      expect(readLanding("link-user")).toMatchObject({
        utm_campaign: "paid",
        utm_content: "run01--worlds",
      })
      expect(localStorage.getItem("ditto.pendingRedirect")).toBeNull()
    })

    it("signs in from an opened link, scrubs the code and creates the profile with the names typed at sign-up", async () => {
      mocks.searchParams = { redirect: "/settings" }
      mocks.getUser.mockResolvedValue({ err: new Error("not found") })
      rememberSentLink("new@example.com", {
        firstName: "New",
        lastName: "User",
      })
      signInFromLink("new@example.com")
      openLink()

      render(() => <Login />)

      expect(mocks.navigate).toHaveBeenCalledWith("/login", { replace: true })
      await waitFor(() =>
        expect(mocks.navigate).toHaveBeenCalledWith("/settings")
      )
      expect(mocks.signInWithEmailLink).toHaveBeenCalledWith(
        expect.anything(),
        "new@example.com",
        expect.stringContaining("oobCode=one-time-code")
      )
      expect(mocks.createUser).toHaveBeenCalledWith({
        userID: "link-user",
        email: "new@example.com",
        firstName: "New",
        lastName: "User",
      })
      expect(localStorage.getItem("ditto.emailLinkSignIn.v1")).toBeNull()
    })

    it("saves the typed first and last name when getUser returns a middleware-created blank profile", async () => {
      mocks.getUser.mockResolvedValue({
        ok: { email: "new@example.com", firstName: "", lastName: "" },
      })
      mocks.getAdditionalUserInfo.mockReturnValue({ isNewUser: true })
      queryClient.setQueryData(userQueryKey("link-user"), {
        email: "new@example.com",
        firstName: "",
        lastName: "",
      })
      rememberSentLink("new@example.com", {
        firstName: "Peyton",
        lastName: "Spencer",
      })
      signInFromLink("new@example.com")
      openLink()

      render(() => <Login />)

      await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith("/"))
      expect(mocks.createUser).toHaveBeenCalledWith({
        userID: "link-user",
        email: "new@example.com",
        firstName: "Peyton",
        lastName: "Spencer",
      })
      expect(queryClient.getQueryData(userQueryKey("link-user"))).toMatchObject(
        {
          firstName: "Peyton",
          lastName: "Spencer",
        }
      )
      expect(mocks.updateUserName).not.toHaveBeenCalled()
    })

    it("backfills a blank profile name when an existing Firebase account completes email-link signup", async () => {
      mocks.getUser.mockResolvedValue({
        ok: { email: "retry@example.com", firstName: "", lastName: "" },
      })
      mocks.getAdditionalUserInfo.mockReturnValue({ isNewUser: false })
      mocks.updateUserName.mockResolvedValue({
        ok: {
          email: "retry@example.com",
          firstName: "Peyton",
          lastName: "Spencer",
          username: "",
          handle: "",
        },
      })
      rememberSentLink("retry@example.com", {
        firstName: "Peyton",
        lastName: "Spencer",
      })
      signInFromLink("retry@example.com")
      openLink()

      render(() => <Login />)

      await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith("/"))
      expect(mocks.createUser).not.toHaveBeenCalled()
      expect(mocks.updateUserName).toHaveBeenCalledWith(
        {
          firstName: "Peyton",
          lastName: "Spencer",
          onlyIfEmpty: true,
        },
        { expectedUserID: "link-user" }
      )
      expect(queryClient.getQueryData(userQueryKey("link-user"))).toMatchObject(
        {
          firstName: "Peyton",
          lastName: "Spencer",
        }
      )
    })

    it("backfills a single missing name field while preserving the already-saved name", async () => {
      mocks.getUser.mockResolvedValue({
        ok: { email: "partial@example.com", firstName: "Alice", lastName: "" },
      })
      mocks.getAdditionalUserInfo.mockReturnValue({ isNewUser: false })
      mocks.updateUserName.mockResolvedValue({
        ok: {
          email: "partial@example.com",
          firstName: "Alice",
          lastName: "Spencer",
          username: "",
          handle: "",
        },
      })
      rememberSentLink("partial@example.com", {
        firstName: "Peyton",
        lastName: "Spencer",
      })
      signInFromLink("partial@example.com")
      openLink()

      render(() => <Login />)

      await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith("/"))
      expect(mocks.createUser).not.toHaveBeenCalled()
      expect(mocks.updateUserName).toHaveBeenCalledWith(
        {
          firstName: "Alice",
          lastName: "Spencer",
          onlyIfEmpty: true,
        },
        { expectedUserID: "link-user" }
      )
      expect(queryClient.getQueryData(userQueryKey("link-user"))).toMatchObject(
        {
          firstName: "Alice",
          lastName: "Spencer",
        }
      )
    })

    it("falls back to onlyIfEmpty name backfill when createUser fails on a middleware-created blank profile", async () => {
      const consoleError = vi
        .spyOn(console, "error")
        .mockImplementation(() => {})
      mocks.getUser.mockResolvedValue({
        ok: { email: "new@example.com", firstName: "", lastName: "" },
      })
      mocks.getAdditionalUserInfo.mockReturnValue({ isNewUser: true })
      mocks.createUser.mockResolvedValue({ err: "temporary error" })
      mocks.updateUserName.mockResolvedValue({
        ok: {
          email: "new@example.com",
          firstName: "Peyton",
          lastName: "Spencer",
          username: "",
          handle: "",
        },
      })
      queryClient.setQueryData(userQueryKey("link-user"), {
        email: "new@example.com",
        firstName: "",
        lastName: "",
      })
      rememberSentLink("new@example.com", {
        firstName: "Peyton",
        lastName: "Spencer",
      })
      signInFromLink("new@example.com")
      openLink()

      render(() => <Login />)

      try {
        await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith("/"))
        expect(mocks.createUser).toHaveBeenCalledOnce()
        expect(mocks.updateUserName).toHaveBeenCalledWith(
          {
            firstName: "Peyton",
            lastName: "Spencer",
            onlyIfEmpty: true,
          },
          { expectedUserID: "link-user" }
        )
        expect(
          queryClient.getQueryData(userQueryKey("link-user"))
        ).toMatchObject({
          firstName: "Peyton",
          lastName: "Spencer",
        })
      } finally {
        consoleError.mockRestore()
      }
    })

    it("backfills names for an email-less new account when displayName is available", async () => {
      mocks.getUser.mockResolvedValue({ err: "not found" })
      mocks.signInWithPopup.mockImplementation(() => {
        mocks.authUser = {
          uid: "emailless-new-1",
          email: "",
          displayName: "Peyton Spencer",
          emailVerified: false,
          providerData: [],
        }
        return Promise.resolve({ user: mocks.authUser })
      })
      mocks.updateUserName.mockResolvedValue({
        ok: {
          firstName: "Peyton",
          lastName: "Spencer",
          username: "",
          handle: "",
        },
      })

      render(() => <Login />)
      fireEvent.click(
        screen.getByRole("button", { name: "Continue with Google" })
      )
      flush()

      await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith("/"))
      expect(mocks.createUser).not.toHaveBeenCalled()
      expect(mocks.updateUserName).toHaveBeenCalledWith(
        {
          firstName: "Peyton",
          lastName: "Spencer",
          onlyIfEmpty: true,
        },
        { expectedUserID: "emailless-new-1" }
      )
      expect(
        queryClient.getQueryData(userQueryKey("emailless-new-1"))
      ).toMatchObject({
        firstName: "Peyton",
        lastName: "Spencer",
      })
    })

    it("keeps an existing saved name instead of overwriting it on email-link sign-in", async () => {
      mocks.getUser.mockResolvedValue({
        ok: {
          email: "existing@example.com",
          firstName: "Alice",
          lastName: "Wonder",
        },
      })
      mocks.getAdditionalUserInfo.mockReturnValue({ isNewUser: false })
      rememberSentLink("existing@example.com", {
        firstName: "Other",
        lastName: "Name",
      })
      signInFromLink("existing@example.com")
      openLink()

      render(() => <Login />)

      await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith("/"))
      expect(mocks.createUser).not.toHaveBeenCalled()
      expect(mocks.updateUserName).not.toHaveBeenCalled()
    })

    it("saves the profile for password signup even when verification email sending fails", async () => {
      const consoleError = vi
        .spyOn(console, "error")
        .mockImplementation(() => {})
      mocks.sendEmailVerification.mockRejectedValueOnce(
        new FirebaseError("auth/too-many-requests", "rate limited")
      )
      mocks.native = true
      mocks.pathname = "/signup"
      render(() => <Login />)

      fireEvent.click(
        screen.getByRole("button", { name: "Sign up with email" })
      )
      flush()
      fillInput("Email", "new@example.com")
      fillInput("Password", "secret123")
      fillInput("Confirm password", "secret123")
      fireEvent.click(screen.getByRole("button", { name: "Create account" }))
      flush()

      try {
        await waitFor(() =>
          expect(mocks.createUser).toHaveBeenCalledWith({
            userID: "new-user-1",
            email: "new@example.com",
            firstName: "",
            lastName: "",
          })
        )
      } finally {
        consoleError.mockRestore()
      }
    })

    it("asks for the address when the link was opened on another device", async () => {
      signInFromLink("traveler@example.com")
      openLink()

      render(() => <Login />)

      expect(
        await screen.findByRole("heading", { name: "Confirm your email" })
      ).toBeInTheDocument()
      expect(mocks.signInWithEmailLink).not.toHaveBeenCalled()

      fillInput("Email", "traveler@example.com")
      fireEvent.click(screen.getByRole("button", { name: "Continue" }))
      flush()

      await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith("/"))
      expect(mocks.signInWithEmailLink).toHaveBeenCalledWith(
        expect.anything(),
        "traveler@example.com",
        expect.stringContaining("mode=signIn")
      )
    })

    it("keeps a different signed-in account and signs the link in to a new slot", async () => {
      mocks.authUser = {
        uid: "someone-else",
        email: "other@example.com",
        emailVerified: true,
        providerData: [{ providerId: "google.com" }],
      }
      rememberSentLink("new@example.com")
      signInFromLink("new@example.com")
      openLink()

      render(() => <Login />)

      await waitFor(() => expect(mocks.signInWithEmailLink).toHaveBeenCalled())
      expect(mocks.addAccount).toHaveBeenCalledOnce()
      expect(mocks.addAccount.mock.invocationCallOrder[0]).toBeLessThan(
        mocks.signInWithEmailLink.mock.invocationCallOrder[0]
      )
      // The other account's session never carried the person off the link.
      expect(mocks.navigate.mock.calls[0]).toEqual([
        "/login",
        { replace: true },
      ])
    })

    it("returns to the previous account when the link fails in a new slot", async () => {
      const toastError = vi.spyOn(toast, "error")
      mocks.authUser = {
        uid: "someone-else",
        email: "other@example.com",
        emailVerified: true,
        providerData: [{ providerId: "google.com" }],
      }
      rememberSentLink("new@example.com")
      mocks.signInWithEmailLink.mockRejectedValue(
        new FirebaseError("auth/invalid-action-code", "used")
      )
      openLink()

      render(() => <Login />)

      await waitFor(() =>
        expect(mocks.switchAccount).toHaveBeenCalledWith("default")
      )
      expect(mocks.addAccount).toHaveBeenCalledOnce()
      expect(mocks.switchAccount.mock.invocationCallOrder[0]).toBeGreaterThan(
        mocks.signInWithEmailLink.mock.invocationCallOrder[0]
      )
      toastError.mockRestore()
    })

    it("does not report a failed sign-in when only the profile step fails", async () => {
      const toastError = vi.spyOn(toast, "error")
      const consoleError = vi
        .spyOn(console, "error")
        .mockImplementation(() => {})
      mocks.getUser.mockRejectedValue(new Error("profile service down"))
      rememberSentLink("new@example.com")
      signInFromLink("new@example.com")
      openLink()

      render(() => <Login />)

      // Signed in by the link, so the redirect still takes them into the app.
      await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith("/"))
      expect(mocks.signInWithEmailLink).toHaveBeenCalledOnce()
      expect(toastError).not.toHaveBeenCalled()
      expect(consoleError).toHaveBeenCalledWith(
        "Error finishing sign-in after an email link:",
        expect.any(Error)
      )
      toastError.mockRestore()
      consoleError.mockRestore()
    })

    it("re-authenticates the signed-in password account the link was sent to", async () => {
      const reload = vi.fn(async () => {})
      const getIdToken = vi.fn(async () => "token")
      mocks.authUser = Object.assign(
        {
          uid: "password-user",
          email: "pat@example.com",
          emailVerified: false,
          providerData: [{ providerId: "password" }],
        },
        { reload, getIdToken }
      )
      rememberSentLink("pat@example.com")
      openLink()

      render(() => <Login />)

      await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith("/"))
      expect(mocks.reauthenticateWithCredential).toHaveBeenCalledWith(
        mocks.authUser,
        expect.objectContaining({ kind: "emailLink", email: "pat@example.com" })
      )
      expect(mocks.signInWithEmailLink).not.toHaveBeenCalled()
      expect(mocks.addAccount).not.toHaveBeenCalled()
      expect(getIdToken).toHaveBeenCalledWith(true)
      expect(mocks.refreshUser).toHaveBeenCalledOnce()
      expect(mocks.sendEmailVerification).not.toHaveBeenCalled()
    })

    it("explains an expired link and returns to sign-in with the address filled in", async () => {
      const toastError = vi.spyOn(toast, "error")
      rememberSentLink("late@example.com")
      mocks.signInWithEmailLink.mockRejectedValue(
        new FirebaseError("auth/invalid-action-code", "used")
      )
      openLink()

      render(() => <Login />)

      expect(
        await screen.findByRole("heading", { name: "Sign in to Ditto" })
      ).toBeInTheDocument()
      expect(toastError).toHaveBeenCalledWith(
        "This sign-in link has expired or was already used. Send yourself a new one."
      )
      expect(screen.getByLabelText<HTMLInputElement>(/^Email$/i).value).toBe(
        "late@example.com"
      )
      toastError.mockRestore()
    })

    it("does not offer a sign-in link from the unverified-password notice", async () => {
      // Opening a link removes an unverified password (Firebase's
      // anti-takeover rule), so this notice keeps to verification, which
      // leaves the password the person chose in place.
      render(() => <Login />)

      fillInput("Email", "new@example.com")
      fillInput("Password", "secret123")
      fireEvent.click(screen.getByRole("button", { name: "Sign in" }))
      flush()
      const notice = (
        await screen.findByText("Please verify your email before signing in.")
      ).closest("div")!.parentElement!

      expect(
        within(notice).getByRole("button", {
          name: "Resend verification email",
        })
      ).toBeInTheDocument()
      expect(
        within(notice).queryByRole("button", {
          name: "Email me a sign-in link",
        })
      ).not.toBeInTheDocument()
    })

    it("explains a malformed address when sending, not the completion copy", async () => {
      const toastError = vi.spyOn(toast, "error")
      mocks.sendSignInLinkToEmail.mockRejectedValue(
        new FirebaseError("auth/invalid-email", "bad")
      )
      render(() => <Login />)

      fillInput("Email", "not-an-address@")
      fireEvent.click(
        screen.getByRole("button", { name: "Email me a sign-in link" })
      )
      flush()

      await waitFor(() =>
        expect(toastError).toHaveBeenCalledWith(
          "Please enter a valid email address."
        )
      )
      toastError.mockRestore()
    })

    it("offers email sign-in links in a desktop or Android Chromium PWA", async () => {
      mocks.platform.isPWA = true
      mocks.platform.isMac = true
      render(() => <Login />)

      expect(
        screen.getByRole("button", { name: "Email me a sign-in link" })
      ).toBeInTheDocument()

      fillInput("Email", "pwa@example.com")
      fireEvent.click(
        screen.getByRole("button", { name: "Email me a sign-in link" })
      )
      flush()

      expect(
        await screen.findByRole("heading", { name: "Check your email" })
      ).toBeInTheDocument()
      expect(mocks.sendSignInLinkToEmail).toHaveBeenCalledWith(
        expect.anything(),
        "pwa@example.com",
        expect.objectContaining({ handleCodeInApp: true })
      )
    })

    it("defaults to passwordless email signup and completes opened links in a Chromium PWA", async () => {
      mocks.platform.isPWA = true
      mocks.pathname = "/signup"
      const view = render(() => <Login />)

      fireEvent.click(
        screen.getByRole("button", { name: "Sign up with email" })
      )
      flush()

      expect(screen.queryByLabelText(/^Password$/i)).not.toBeInTheDocument()
      expect(
        screen.getByRole("button", { name: "Continue with email" })
      ).toBeInTheDocument()
      view.unmount()

      mocks.pathname = "/login"
      rememberSentLink("pwa@example.com")
      signInFromLink("pwa@example.com")
      openLink()

      render(() => <Login />)

      await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith("/"))
      expect(mocks.signInWithEmailLink).toHaveBeenCalledWith(
        expect.anything(),
        "pwa@example.com",
        expect.stringContaining("oobCode=one-time-code")
      )
    })

    it("keeps the password form in an iOS home-screen web app", () => {
      mocks.platform.isPWA = true
      mocks.platform.isIOS = true
      mocks.pathname = "/signup"
      render(() => <Login />)

      fireEvent.click(
        screen.getByRole("button", { name: "Sign up with email" })
      )
      flush()

      expect(screen.getByLabelText(/^Password$/i)).toBeInTheDocument()
      expect(
        screen.getByRole("button", { name: "Create account" })
      ).toBeInTheDocument()
      expect(
        screen.queryByRole("button", { name: "Use a password instead" })
      ).not.toBeInTheDocument()
    })

    it("uses passwordless sign-up without password fields in an installed mobile PWA", async () => {
      mocks.platform.isPWA = true
      mocks.platform.isMobile = true
      mocks.pathname = "/signup"
      render(() => <Login />)

      fireEvent.click(
        screen.getByRole("button", { name: "Sign up with email" })
      )
      flush()

      expect(screen.queryByLabelText(/^Password$/i)).not.toBeInTheDocument()
      expect(
        screen.queryByLabelText(/Confirm password/i)
      ).not.toBeInTheDocument()
      expect(
        screen.queryByRole("button", { name: "Use a password instead" })
      ).not.toBeInTheDocument()

      fillInput("Email", "mobile@example.com")
      fireEvent.click(
        screen.getByRole("button", { name: "Continue with email" })
      )
      flush()

      expect(
        await screen.findByRole("heading", { name: "Check your email" })
      ).toBeInTheDocument()
      expect(mocks.sendSignInLinkToEmail).toHaveBeenCalledOnce()
      expect(mocks.sendEmailVerification).not.toHaveBeenCalled()
      expect(mocks.createUserWithEmailAndPassword).not.toHaveBeenCalled()
    })

    it("completes an opened sign-in link in an installed mobile PWA without sending a second verification email", async () => {
      mocks.platform.isPWA = true
      mocks.platform.isMobile = true
      mocks.getUser.mockResolvedValue({ err: new Error("not found") })
      rememberSentLink("pwa@example.com", {
        firstName: "PWA",
        lastName: "User",
      })
      signInFromLink("pwa@example.com")
      openLink()

      render(() => <Login />)

      await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith("/"))
      expect(mocks.signInWithEmailLink).toHaveBeenCalledOnce()
      expect(mocks.sendEmailVerification).not.toHaveBeenCalled()
      expect(mocks.refreshUser).toHaveBeenCalledOnce()
    })

    it("removes password sign-in on production web and mobile PWA hosts", async () => {
      const originalLocation = window.location
      Object.defineProperty(window, "location", {
        value: {
          ...originalLocation,
          hostname: "app.heyditto.ai",
          origin: "https://app.heyditto.ai",
          href: "https://app.heyditto.ai/login",
          pathname: "/login",
          search: "",
        },
        writable: true,
        configurable: true,
      })
      try {
        mocks.platform.isPWA = true
        mocks.platform.isMobile = true
        render(() => <Login />)

        expect(screen.queryByLabelText(/^Password$/i)).not.toBeInTheDocument()
        expect(
          screen.queryByRole("button", { name: "Forgot your password?" })
        ).not.toBeInTheDocument()
        expect(
          screen.queryByRole("button", { name: /^Sign in$/i })
        ).not.toBeInTheDocument()

        fillInput("Email", "prod@example.com")
        fireEvent.click(
          screen.getByRole("button", { name: "Email me a sign-in link" })
        )
        flush()

        expect(
          await screen.findByRole("heading", { name: "Check your email" })
        ).toBeInTheDocument()
        expect(mocks.sendSignInLinkToEmail).toHaveBeenCalledWith(
          expect.anything(),
          "prod@example.com",
          expect.objectContaining({ handleCodeInApp: true })
        )
        expect(mocks.signInWithEmailAndPassword).not.toHaveBeenCalled()
        expect(mocks.sendEmailVerification).not.toHaveBeenCalled()
        expect(
          screen.queryByText(/Forgot your password/i)
        ).not.toBeInTheDocument()
      } finally {
        Object.defineProperty(window, "location", {
          value: originalLocation,
          writable: true,
          configurable: true,
        })
      }
    })

    it("keeps password sign-in in an iOS home-screen PWA where Mail opens links in Safari", () => {
      const originalLocation = window.location
      Object.defineProperty(window, "location", {
        value: {
          hostname: "app.heyditto.ai",
          origin: "https://app.heyditto.ai",
          href: "https://app.heyditto.ai/login",
          pathname: "/login",
          search: "",
        },
        writable: true,
        configurable: true,
      })
      try {
        mocks.platform.isPWA = true
        mocks.platform.isIOS = true
        mocks.platform.isMobile = true
        render(() => <Login />)

        expect(screen.getByLabelText(/^Password$/i)).toBeInTheDocument()
        expect(
          screen.getByRole("button", { name: /^Sign in$/i })
        ).toBeInTheDocument()
        expect(
          screen.queryByRole("button", { name: "Email me a sign-in link" })
        ).not.toBeInTheDocument()
      } finally {
        Object.defineProperty(window, "location", {
          value: originalLocation,
          writable: true,
          configurable: true,
        })
      }
    })

    it("does not offer a sign-in link in a macOS Safari installed web app", () => {
      mocks.platform.isPWA = true
      mocks.platform.isMac = true
      mocks.platform.isSafari = true
      render(() => <Login />)

      expect(
        screen.queryByRole("button", { name: "Email me a sign-in link" })
      ).not.toBeInTheDocument()
    })

    it("does not leave the form busy when an opened link cannot be processed", async () => {
      const toastError = vi.spyOn(toast, "error")
      const consoleError = vi
        .spyOn(console, "error")
        .mockImplementation(() => {})
      mocks.authStateReady.mockRejectedValue(new Error("storage unavailable"))
      rememberSentLink("new@example.com")
      openLink()

      render(() => <Login />)

      expect(
        await screen.findByRole("heading", { name: "Sign in to Ditto" })
      ).toBeInTheDocument()
      expect(screen.getByRole("button", { name: "Sign in" })).toBeEnabled()
      expect(toastError).toHaveBeenCalledWith(
        "We couldn't sign you in with that link. Please try again."
      )
      expect(mocks.signInWithEmailLink).not.toHaveBeenCalled()
      toastError.mockRestore()
      consoleError.mockRestore()
    })

    it("keeps the opened link available after a different-account error", async () => {
      const toastError = vi.spyOn(toast, "error")
      mocks.authUser = Object.assign(
        {
          uid: "password-user",
          email: "pat@example.com",
          emailVerified: true,
          providerData: [{ providerId: "password" }],
        },
        { reload: vi.fn(async () => {}), getIdToken: vi.fn(async () => "t") }
      )
      mocks.reauthenticateWithCredential.mockRejectedValue(
        new FirebaseError("auth/user-mismatch", "mismatch")
      )
      rememberSentLink("pat@example.com")
      openLink()

      render(() => <Login />)

      expect(
        await screen.findByRole("heading", { name: "Confirm your email" })
      ).toBeInTheDocument()
      expect(toastError).toHaveBeenCalledWith(
        "That link is for a different account. Sign out, then open it again."
      )
      toastError.mockRestore()
    })

    it("keeps the password form unchanged in native shells", () => {
      mocks.native = true
      mocks.pathname = "/signup"
      render(() => <Login />)

      fireEvent.click(
        screen.getByRole("button", { name: "Sign up with email" })
      )
      flush()

      expect(screen.getByLabelText(/^Password$/i)).toBeInTheDocument()
      expect(
        screen.getByRole("button", { name: "Create account" })
      ).toBeInTheDocument()
      expect(
        screen.queryByRole("button", { name: "Use a password instead" })
      ).not.toBeInTheDocument()
    })

    it("does not offer a sign-in link in native shells", () => {
      mocks.native = true
      render(() => <Login />)

      expect(
        screen.queryByRole("button", { name: "Email me a sign-in link" })
      ).not.toBeInTheDocument()
    })
  })

  describe("Sign in with Microsoft", () => {
    const conflict = () =>
      Object.assign(
        new FirebaseError(
          "auth/account-exists-with-different-credential",
          "conflict"
        ),
        { customData: { email: "person@example.com" } }
      )
    const signedInMicrosoftUser = () => {
      mocks.authUser = {
        uid: "ms-user-1",
        email: "person@outlook.com",
        emailVerified: true,
        providerData: [],
      }
      return Promise.resolve({ user: mocks.authUser })
    }
    const stubHandoffFetch = () => {
      const fetchMock = vi.fn(async () =>
        Response.json({ userID: "ms-user-1", customToken: "custom-ms" })
      )
      vi.stubGlobal("fetch", fetchMock)
      return fetchMock
    }
    // The ChatGPT button asks for its own availability on the same fetch.
    const handoffCall = (fetchMock: ReturnType<typeof stubHandoffFetch>) => {
      const calls = fetchMock.mock.calls as unknown as [string, RequestInit][]
      const handoffs = calls.filter(
        ([url]) => url === "https://api.test/api/v5/auth/provider-handoff"
      )
      expect(handoffs).toHaveLength(1)
      return handoffs[0]!
    }
    const microsoftButton = () =>
      screen.queryByRole("button", { name: "Continue with Microsoft" })

    beforeEach(() => {
      mocks.signInWithCustomToken
        .mockReset()
        .mockImplementation(() => signedInMicrosoftUser())
      mocks.signInWithMicrosoft.mockReset().mockResolvedValue({})
      mocks.nativeGetIdToken.mockReset().mockResolvedValue({ token: "ms-id" })
      mocks.nativeSignOut.mockReset().mockResolvedValue(undefined)
    })

    it("offers Microsoft sign-in without rollout configuration", () => {
      render(() => <Login />)
      expect(
        screen.getByRole("button", { name: "Continue with Google" })
      ).toBeInTheDocument()
      expect(microsoftButton()).toBeInTheDocument()
    })

    it("signs in on the web with a common-tenant Microsoft popup", async () => {
      mocks.signInWithPopup.mockImplementation(() => signedInMicrosoftUser())

      render(() => <Login />)
      fireEvent.click(microsoftButton()!)
      flush()

      await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith("/"))
      expect(mocks.signInWithPopup).toHaveBeenCalledTimes(1)
      const provider = mocks.signInWithPopup.mock.calls[0][1] as {
        providerId: string
        scopes: string[]
        customParameters: Record<string, string>
      }
      expect(provider.providerId).toBe("microsoft.com")
      expect(provider.scopes).toEqual(["openid", "email", "profile"])
      expect(provider.customParameters).toEqual({
        tenant: "common",
        prompt: "select_account",
      })
    })

    it("keeps the conflict in the page, verifies the existing account, then links on a separate click", async () => {
      mocks.signInWithPopup.mockRejectedValueOnce(conflict())
      mocks.signInWithEmailAndPassword.mockImplementation(async () => {
        mocks.authUser = {
          uid: "existing",
          email: "person@example.com",
          emailVerified: true,
          providerData: [],
        }
        return { user: mocks.authUser }
      })
      render(() => <Login />)
      fireEvent.click(microsoftButton()!)
      expect(
        await screen.findByRole("heading", { name: "Sign in and link" })
      ).toBeInTheDocument()
      expect(screen.getByText("person@example.com")).toBeInTheDocument()
      expect(screen.queryByText(/auth\/account-exists/)).not.toBeInTheDocument()
      fireEvent.click(
        screen.getByRole("button", { name: "Continue with email" })
      )
      flush()
      fillInput("Password", "test-password")
      fireEvent.click(
        screen.getByRole("button", { name: /^Sign in and link$/ })
      )
      expect(
        await screen.findByRole("button", { name: "Link Microsoft" })
      ).toBeInTheDocument()
      expect(mocks.linkWithPopup).not.toHaveBeenCalled()
      expect(mocks.navigate).not.toHaveBeenCalled()
      fireEvent.click(screen.getByRole("button", { name: "Link Microsoft" }))
      await waitFor(() => expect(mocks.linkWithPopup).toHaveBeenCalledOnce())
      await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith("/"))
    })

    it("shows only returned methods when Firebase provides them", async () => {
      mocks.signInWithPopup.mockRejectedValueOnce(conflict())
      mocks.fetchSignInMethodsForEmail.mockResolvedValue(["google.com"])
      render(() => <Login />)
      fireEvent.click(microsoftButton()!)
      await screen.findByRole("heading", { name: "Sign in and link" })
      await waitFor(() =>
        expect(
          screen.queryByRole("button", { name: "Continue with email" })
        ).not.toBeInTheDocument()
      )
      expect(
        screen.getByRole("button", { name: "Continue with Google" })
      ).toBeInTheDocument()
      expect(
        screen.queryByRole("button", { name: "Continue with GitHub" })
      ).not.toBeInTheDocument()
    })

    it("does not start a link recovery when the conflict has no email", async () => {
      mocks.signInWithPopup.mockRejectedValueOnce(
        new FirebaseError(
          "auth/account-exists-with-different-credential",
          "conflict"
        )
      )
      render(() => <Login />)
      fireEvent.click(microsoftButton()!)
      flush()
      await waitFor(() => expect(mocks.signInWithPopup).toHaveBeenCalledOnce())
      await waitFor(() => expect(microsoftButton()).toBeEnabled())
      expect(
        screen.queryByRole("heading", { name: "Sign in and link" })
      ).not.toBeInTheDocument()
      expect(mocks.fetchSignInMethodsForEmail).not.toHaveBeenCalled()
    })

    it("links an available pending credential after the existing account signs in", async () => {
      const credential = { providerId: "github.com" }
      mocks.credentialFromError.mockReturnValue(credential)
      mocks.signInWithPopup.mockRejectedValueOnce(conflict())
      mocks.signInWithEmailAndPassword.mockImplementation(async () => {
        mocks.authUser = {
          uid: "existing",
          email: "person@example.com",
          emailVerified: true,
          providerData: [],
        }
        return { user: mocks.authUser }
      })
      render(() => <Login />)
      fireEvent.click(
        screen.getByRole("button", { name: "Continue with GitHub" })
      )
      await screen.findByRole("heading", { name: "Sign in and link" })
      fireEvent.click(
        screen.getByRole("button", { name: "Continue with email" })
      )
      flush()
      fillInput("Password", "test-password")
      fireEvent.click(screen.getByRole("button", { name: "Sign in and link" }))
      await waitFor(() =>
        expect(mocks.linkWithCredential).toHaveBeenCalledWith(
          mocks.authUser,
          credential
        )
      )
      expect(mocks.linkWithPopup).not.toHaveBeenCalled()
      await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith("/"))
    })

    it("tries the Microsoft conflict credential before asking for another popup", async () => {
      const credential = { providerId: "microsoft.com" }
      mocks.credentialFromError.mockReturnValue(credential)
      mocks.signInWithPopup.mockRejectedValueOnce(conflict())
      mocks.signInWithEmailAndPassword.mockImplementation(async () => {
        mocks.authUser = {
          uid: "existing",
          email: "person@example.com",
          emailVerified: true,
          providerData: [],
        }
        return { user: mocks.authUser }
      })
      render(() => <Login />)
      fireEvent.click(microsoftButton()!)
      await screen.findByRole("heading", { name: "Sign in and link" })
      fireEvent.click(
        screen.getByRole("button", { name: "Continue with email" })
      )
      flush()
      fillInput("Password", "test-password")
      fireEvent.click(screen.getByRole("button", { name: "Sign in and link" }))
      await waitFor(() =>
        expect(mocks.linkWithCredential).toHaveBeenCalledWith(
          mocks.authUser,
          credential
        )
      )
      expect(mocks.linkWithPopup).not.toHaveBeenCalled()
    })

    it("offers a fresh popup if the Microsoft conflict credential cannot be linked", async () => {
      mocks.credentialFromError.mockReturnValue({ providerId: "microsoft.com" })
      mocks.signInWithPopup.mockRejectedValueOnce(conflict())
      mocks.linkWithCredential.mockRejectedValueOnce(
        new FirebaseError("auth/invalid-credential", "expired")
      )
      mocks.signInWithEmailAndPassword.mockImplementation(async () => {
        mocks.authUser = {
          uid: "existing",
          email: "person@example.com",
          emailVerified: true,
          providerData: [],
        }
        return { user: mocks.authUser }
      })
      render(() => <Login />)
      fireEvent.click(microsoftButton()!)
      await screen.findByRole("heading", { name: "Sign in and link" })
      fireEvent.click(
        screen.getByRole("button", { name: "Continue with email" })
      )
      flush()
      fillInput("Password", "test-password")
      fireEvent.click(screen.getByRole("button", { name: "Sign in and link" }))
      expect(
        await screen.findByRole("button", { name: "Link Microsoft" })
      ).toBeInTheDocument()
      expect(mocks.navigate).not.toHaveBeenCalled()
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Link Microsoft" })
        ).toBeEnabled()
      )
      fireEvent.click(screen.getByRole("button", { name: "Link Microsoft" }))
      await waitFor(() => expect(mocks.linkWithPopup).toHaveBeenCalledOnce())
    })

    it("lets the person continue without claiming the selected identity was linked when the provider is already linked", async () => {
      mocks.signInWithPopup.mockRejectedValueOnce(conflict())
      mocks.linkWithPopup.mockRejectedValueOnce(
        new FirebaseError("auth/provider-already-linked", "already linked")
      )
      mocks.signInWithEmailAndPassword.mockImplementation(async () => {
        mocks.authUser = {
          uid: "existing",
          email: "person@example.com",
          emailVerified: true,
          providerData: [],
        }
        return { user: mocks.authUser }
      })
      render(() => <Login />)
      fireEvent.click(microsoftButton()!)
      await screen.findByRole("heading", { name: "Sign in and link" })
      fireEvent.click(
        screen.getByRole("button", { name: "Continue with email" })
      )
      flush()
      fillInput("Password", "test-password")
      fireEvent.click(screen.getByRole("button", { name: "Sign in and link" }))
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Link Microsoft" })
        ).toBeEnabled()
      )
      fireEvent.click(screen.getByRole("button", { name: "Link Microsoft" }))
      await waitFor(() => expect(mocks.linkWithPopup).toHaveBeenCalledOnce())
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Continue without linking" })
        ).toBeEnabled()
      )
      expect(mocks.navigate).not.toHaveBeenCalled()
      fireEvent.click(
        screen.getByRole("button", { name: "Continue without linking" })
      )
      expect(mocks.navigate).toHaveBeenCalledWith("/")
    })

    it.each(["Apple", "Google", "GitHub", "X.com", "Microsoft"])(
      "offers account recovery after a %s conflict",
      async (provider) => {
        mocks.signInWithPopup.mockRejectedValueOnce(conflict())
        render(() => <Login />)
        fireEvent.click(
          screen.getByRole("button", { name: `Continue with ${provider}` })
        )
        expect(
          await screen.findByRole("heading", { name: "Sign in and link" })
        ).toBeInTheDocument()
        expect(screen.getByText("person@example.com")).toBeInTheDocument()
        expect(
          screen.getByRole("button", { name: "Continue with email" })
        ).toBeInTheDocument()
      }
    )

    it("keeps the link attempt when email sign-in returns a different account", async () => {
      mocks.signInWithPopup.mockRejectedValueOnce(conflict())
      mocks.signInWithEmailAndPassword.mockImplementation(async () => {
        mocks.authUser = {
          uid: "other",
          email: "other@example.com",
          emailVerified: true,
          providerData: [],
        }
        return { user: mocks.authUser }
      })
      render(() => <Login />)
      fireEvent.click(microsoftButton()!)
      await screen.findByRole("heading", { name: "Sign in and link" })
      fireEvent.click(
        screen.getByRole("button", { name: "Continue with email" })
      )
      flush()
      fillInput("Password", "test-password")
      fireEvent.click(
        screen.getByRole("button", { name: /^Sign in and link$/ })
      )
      await waitFor(() =>
        expect(mocks.signInWithEmailAndPassword).toHaveBeenCalled()
      )
      expect(await screen.findByRole("alert")).toHaveTextContent("didn't match")
      expect(mocks.navigate).not.toHaveBeenCalled()
      expect(
        screen.queryByRole("button", { name: "Link Microsoft" })
      ).not.toBeInTheDocument()
      expect(mocks.linkWithPopup).not.toHaveBeenCalled()
      mocks.signInWithEmailAndPassword.mockImplementation(async () => {
        mocks.authUser = {
          uid: "existing",
          email: "person@example.com",
          emailVerified: true,
          providerData: [],
        }
        return { user: mocks.authUser }
      })
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Sign in and link" })
        ).toBeEnabled()
      )
      fireEvent.click(screen.getByRole("button", { name: "Sign in and link" }))
      expect(
        await screen.findByRole("button", { name: "Link Microsoft" })
      ).toBeInTheDocument()
    })

    it("lets someone retry with the matching social account after picking a different account", async () => {
      mocks.signInWithPopup
        .mockRejectedValueOnce(conflict())
        .mockImplementationOnce(async () => {
          mocks.authUser = {
            uid: "other",
            email: "other@example.com",
            emailVerified: true,
            providerData: [],
          }
          return { user: mocks.authUser }
        })
        .mockImplementationOnce(async () => {
          mocks.authUser = {
            uid: "existing",
            email: "person@example.com",
            emailVerified: true,
            providerData: [],
          }
          return { user: mocks.authUser }
        })
      render(() => <Login />)
      fireEvent.click(microsoftButton()!)
      await screen.findByRole("heading", { name: "Sign in and link" })
      fireEvent.click(
        screen.getByRole("button", { name: "Continue with Google" })
      )
      expect(await screen.findByRole("alert")).toHaveTextContent("didn't match")
      expect(mocks.navigate).not.toHaveBeenCalled()
      expect(mocks.getUser).not.toHaveBeenCalled()
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Continue with Google" })
        ).toBeEnabled()
      )
      fireEvent.click(
        screen.getByRole("button", { name: "Continue with Google" })
      )
      expect(
        await screen.findByRole("button", { name: "Link Microsoft" })
      ).toBeInTheDocument()
      expect(mocks.googleCustomParameters).toHaveBeenCalledWith({
        prompt: "select_account",
      })
    })

    it("initializes a missing Ditto profile before completing social account linking", async () => {
      mocks.signInWithPopup
        .mockRejectedValueOnce(conflict())
        .mockImplementationOnce(async () => {
          mocks.authUser = {
            uid: "existing",
            email: "person@example.com",
            emailVerified: true,
            providerData: [],
          }
          return { user: mocks.authUser }
        })
      mocks.getUser.mockResolvedValueOnce({ err: "profile missing" })
      render(() => <Login />)
      fireEvent.click(microsoftButton()!)
      await screen.findByRole("heading", { name: "Sign in and link" })
      fireEvent.click(
        screen.getByRole("button", { name: "Continue with Google" })
      )
      await waitFor(() =>
        expect(mocks.createUser).toHaveBeenCalledWith(
          expect.objectContaining({
            userID: "existing",
            email: "person@example.com",
          })
        )
      )
      expect(
        await screen.findByRole("button", { name: "Link Microsoft" })
      ).toBeInTheDocument()
    })

    it("refuses to link if the active account changes before the link click", async () => {
      mocks.signInWithPopup.mockRejectedValueOnce(conflict())
      mocks.signInWithEmailAndPassword.mockImplementation(async () => {
        mocks.authUser = {
          uid: "existing",
          email: "person@example.com",
          emailVerified: true,
          providerData: [],
        }
        return { user: mocks.authUser }
      })
      render(() => <Login />)
      fireEvent.click(microsoftButton()!)
      await screen.findByRole("heading", { name: "Sign in and link" })
      fireEvent.click(
        screen.getByRole("button", { name: "Continue with email" })
      )
      flush()
      fillInput("Password", "test-password")
      fireEvent.click(
        screen.getByRole("button", { name: /^Sign in and link$/ })
      )
      await screen.findByRole("button", { name: "Link Microsoft" })
      mocks.authUser = {
        uid: "other",
        email: "other@example.com",
        emailVerified: true,
        providerData: [],
      }
      fireEvent.click(screen.getByRole("button", { name: "Link Microsoft" }))
      expect(mocks.linkWithPopup).not.toHaveBeenCalled()
      await waitFor(() =>
        expect(
          screen.queryByRole("button", { name: "Link Microsoft" })
        ).not.toBeInTheDocument()
      )
    })

    it("resumes the link offer after Google redirect sign-in", async () => {
      sessionStorage.setItem(
        "ditto:pending-provider-link",
        JSON.stringify({ email: "person@example.com", method: "microsoft" })
      )
      mocks.hasPendingGoogleRedirect = true
      mocks.completeGoogleRedirectSignIn.mockImplementation(async () => {
        mocks.authUser = {
          uid: "existing",
          email: "person@example.com",
          emailVerified: true,
          providerData: [],
        }
        return mocks.authUser
      })
      render(() => <Login />)
      expect(
        await screen.findByRole("button", { name: "Link Microsoft" })
      ).toBeInTheDocument()
      expect(mocks.linkWithPopup).not.toHaveBeenCalled()
      expect(sessionStorage.getItem("ditto:pending-provider-link")).toBeNull()
    })

    it("preserves only the link intent when mobile Google sign-in redirects", async () => {
      mocks.signInWithPopup.mockRejectedValueOnce(conflict())
      render(() => <Login />)
      fireEvent.click(microsoftButton()!)
      await screen.findByRole("heading", { name: "Sign in and link" })
      mocks.platform.isMobile = true
      fireEvent.click(
        screen.getByRole("button", { name: "Continue with Google" })
      )
      await waitFor(() =>
        expect(mocks.beginGoogleRedirectSignIn).toHaveBeenCalledOnce()
      )
      expect(
        JSON.parse(sessionStorage.getItem("ditto:pending-provider-link")!)
      ).toEqual({
        email: "person@example.com",
        method: "microsoft",
      })
    })

    it("resumes provider linking after an email-link round-trip across a process restart", async () => {
      const originalLocation = window.location
      const setProdLocation = (href: string) => {
        const url = new URL(href)
        Object.defineProperty(window, "location", {
          value: {
            hostname: url.hostname,
            origin: url.origin,
            href: url.href,
            pathname: url.pathname,
            search: url.search,
          },
          writable: true,
          configurable: true,
        })
      }

      setProdLocation("https://app.heyditto.ai/login")
      try {
        mocks.platform.isPWA = true
        mocks.platform.isMobile = true
        mocks.signInWithPopup.mockRejectedValueOnce(conflict())
        render(() => <Login />)

        fireEvent.click(microsoftButton()!)
        await screen.findByRole("heading", { name: "Sign in and link" })

        fireEvent.click(
          screen.getByRole("button", { name: "Continue with email" })
        )
        expect(
          await screen.findByRole("heading", { name: "Check your email" })
        ).toBeInTheDocument()

        const persisted = JSON.parse(
          localStorage.getItem("ditto.emailLinkSignIn.v1")!
        ) as Record<string, unknown>
        expect(persisted).toMatchObject({
          email: "person@example.com",
          linkMethod: "microsoft",
        })
        expect(persisted).not.toHaveProperty("credential")
        expect(persisted).not.toHaveProperty("accessToken")

        // Simulate a full PWA process restart before opening the email link.
        cleanup()
        mocks.navigate.mockReset()
        setProdLocation(
          "https://app.heyditto.ai/login?apiKey=key&oobCode=code&mode=signIn&lang=en"
        )
        mocks.signInWithEmailLink.mockImplementation(async () => {
          mocks.authUser = {
            uid: "existing",
            email: "person@example.com",
            emailVerified: true,
            providerData: [{ providerId: "password" }],
          }
          return { user: mocks.authUser }
        })

        render(() => <Login />)

        const linkButton = await screen.findByRole("button", {
          name: "Link Microsoft",
        })
        expect(linkButton).toBeInTheDocument()
        await waitFor(() => expect(linkButton).toBeEnabled())
        expect(localStorage.getItem("ditto.emailLinkSignIn.v1")).toBeNull()
        expect(mocks.navigate).not.toHaveBeenCalledWith("/")

        fireEvent.click(linkButton)
        await waitFor(() => expect(mocks.linkWithPopup).toHaveBeenCalledOnce())
        await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith("/"))
      } finally {
        Object.defineProperty(window, "location", {
          value: originalLocation,
          writable: true,
          configurable: true,
        })
      }
    })

    it("bridges a native Microsoft sign-in through a custom token", async () => {
      mocks.native = true
      const fetchMock = stubHandoffFetch()

      render(() => <Login />)
      fireEvent.click(microsoftButton()!)
      flush()

      await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith("/"))
      expect(mocks.signInWithMicrosoft).toHaveBeenCalledWith({
        skipNativeAuth: false,
        scopes: ["openid", "email", "profile"],
        customParameters: [
          { key: "tenant", value: "common" },
          { key: "prompt", value: "select_account" },
        ],
      })
      const [, init] = handoffCall(fetchMock)
      expect(init.method).toBe("POST")
      expect((init.headers as Record<string, string>).Authorization).toBe(
        "Bearer ms-id"
      )
      expect(mocks.signInWithCustomToken).toHaveBeenCalledWith(
        expect.anything(),
        "custom-ms"
      )
      expect(mocks.signInWithPopup).not.toHaveBeenCalled()
      // The native session only existed to produce the ID token.
      expect(mocks.nativeSignOut).toHaveBeenCalled()
    })

    it("stays hidden in a desktop shell that cannot sign in with Microsoft", () => {
      window.dittoDesktop = {
        auth: { browserSignIn: vi.fn(), cancelBrowserSignIn: vi.fn() },
      } as unknown as typeof window.dittoDesktop

      render(() => <Login />)
      expect(microsoftButton()).not.toBeInTheDocument()
    })

    it("signs in through the desktop browser handoff", async () => {
      const fetchMock = stubHandoffFetch()
      const browserSignIn = vi.fn(async () => ({
        ok: true,
        credential: JSON.stringify({
          providerId: "microsoft.com",
          firebaseIdToken: "browser-ms-id",
        }),
      }))
      window.dittoDesktop = {
        auth: {
          browserSignInProviders: ["google", "microsoft"],
          browserSignIn,
          cancelBrowserSignIn: vi.fn(),
        },
      } as unknown as typeof window.dittoDesktop

      render(() => <Login />)
      fireEvent.click(microsoftButton()!)
      flush()

      await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith("/"))
      expect(browserSignIn).toHaveBeenCalledWith(
        expect.objectContaining({ provider: "microsoft" })
      )
      const [, init] = handoffCall(fetchMock)
      expect((init.headers as Record<string, string>).Authorization).toBe(
        "Bearer browser-ms-id"
      )
      expect(mocks.signInWithCustomToken).toHaveBeenCalledWith(
        expect.anything(),
        "custom-ms"
      )
      expect(mocks.signInWithPopup).not.toHaveBeenCalled()
    })
  })

  describe("Desktop instant start", () => {
    const ADDRESS = "5FA9nQDVg267DEd8m1ZypXLBnvN7SFxYwV7ndqSYGiN9TTpu"
    const MESSAGE = `Sign in to Ditto (heyditto.ai) as ${ADDRESS} | purpose: sign-in | chain: bittensor:2f0555cc76fc2840 | nonce: AAAAAAAAAAAAAAAAAAAAAA | expires: 2026-11-22T20:05:00Z | no transaction, no fee`

    function desktopWallet(freshInstall: boolean) {
      const wallet = {
        status: vi.fn(async () => ({
          available: true,
          hasWallet: false,
          freshInstall,
        })),
        address: vi.fn(async () => ({ ok: true, value: ADDRESS })),
        signChallenge: vi.fn(async () => ({
          ok: true,
          value: `0x${"7c".repeat(64)}`,
        })),
      }
      window.dittoDesktop = {
        platform: "electron",
        bittensor: {
          btcliAvailable: vi.fn(async () => false),
          localWallet: wallet,
        },
      } as unknown as typeof window.dittoDesktop
      return wallet
    }

    beforeEach(() => {
      mocks.bittensorStatus.mockResolvedValue({
        enabled: true,
        instantStart: true,
        mobileEnabled: false,
      })
      mocks.createBittensorChallenge.mockResolvedValue({
        challengeId: "c-1",
        message: MESSAGE,
        expiresAt: "2026-11-22T20:05:00Z",
      })
      mocks.verifyBittensorChallenge.mockResolvedValue({
        userID: "wallet-user",
        customToken: "wallet-token",
        newAccount: true,
      })
      mocks.signInWithCustomToken.mockReset().mockImplementation(() => {
        mocks.authUser = {
          uid: "wallet-user",
          email: "",
          emailVerified: false,
          providerData: [],
        }
        return Promise.resolve({ user: mocks.authUser })
      })
    })

    const startNow = () =>
      screen.queryByRole("button", { name: "Start now, no sign-up" })

    it("leads the sign-in card on desktop and signs in with the wallet's session", async () => {
      desktopWallet(false)
      render(() => <Login />)

      const button = await waitFor(() => {
        const found = startNow()
        expect(found).toBeInTheDocument()
        return found!
      })
      // Above the existing-account form, which stays.
      const email = screen.getByLabelText("Email")
      expect(
        button.compareDocumentPosition(email) & Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy()
      expect(mocks.signInWithCustomToken).not.toHaveBeenCalled()

      fireEvent.click(button)
      flush()

      await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith("/"))
      expect(mocks.signInWithCustomToken).toHaveBeenCalledWith(
        expect.anything(),
        "wallet-token"
      )
      // A wallet-only account has no email for createUser.
      expect(mocks.createUser).not.toHaveBeenCalled()
    })

    it("starts by itself on a fresh desktop install", async () => {
      const wallet = desktopWallet(true)
      render(() => <Login />)
      await waitFor(() =>
        expect(mocks.signInWithCustomToken).toHaveBeenCalledWith(
          expect.anything(),
          "wallet-token"
        )
      )
      expect(wallet.address).toHaveBeenCalledTimes(1)
      await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith("/"))
    })

    it("changes nothing on the web, even when the backend offers it", async () => {
      render(() => <Login />)
      // Without the desktop bridge nothing is scheduled at all.
      await Promise.resolve()
      expect(startNow()).not.toBeInTheDocument()
      expect(mocks.bittensorStatus).not.toHaveBeenCalled()
      expect(screen.getByLabelText("Email")).toBeInTheDocument()
    })

    it("changes nothing on desktop while the flag is off", async () => {
      mocks.bittensorStatus.mockResolvedValue({
        enabled: true,
        instantStart: false,
        mobileEnabled: false,
      })
      const wallet = desktopWallet(true)
      render(() => <Login />)
      await waitFor(() => expect(wallet.status).toHaveBeenCalled())
      // Both probes are resolved mocks; the card decides a few microtasks on.
      await Promise.all([
        ...mocks.bittensorStatus.mock.results.map((result) => result.value),
        ...wallet.status.mock.results.map((result) => result.value),
      ])
      for (let tick = 0; tick < 10; tick += 1) await Promise.resolve()
      expect(startNow()).not.toBeInTheDocument()
      expect(wallet.address).not.toHaveBeenCalled()
      expect(mocks.signInWithCustomToken).not.toHaveBeenCalled()
    })

    function deferred<T>() {
      let resolve!: (value: T) => void
      const promise = new Promise<T>((r) => {
        resolve = r
      })
      return { promise, resolve }
    }

    const cancelButton = () =>
      screen.getByRole("button", {
        name: "Sign in to an existing account instead",
      })

    it("frees the form when password reset replaces a run in flight", async () => {
      const challenge = deferred<{
        challengeId: string
        message: string
        expiresAt: string
      }>()
      mocks.createBittensorChallenge.mockReturnValue(challenge.promise)
      const wallet = desktopWallet(true)
      render(() => <Login />)
      await waitFor(() => expect(cancelButton()).toBeInTheDocument())

      fireEvent.click(
        screen.getByRole("button", { name: "Forgot your password?" })
      )
      flush()
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Send reset link" })
        ).not.toBeDisabled()
      )
      expect(screen.getByLabelText("Email")).not.toBeDisabled()

      challenge.resolve({
        challengeId: "c-1",
        message: MESSAGE,
        expiresAt: "2026-11-22T20:05:00Z",
      })
      for (let tick = 0; tick < 10; tick += 1) await Promise.resolve()
      expect(wallet.signChallenge).not.toHaveBeenCalled()
      expect(mocks.signInWithCustomToken).not.toHaveBeenCalled()
    })

    it("signs the session out when cancelled while Firebase signs in", async () => {
      const signedIn = deferred<{ user: NonNullable<typeof mocks.authUser> }>()
      mocks.signInWithCustomToken.mockReset().mockReturnValue(signedIn.promise)
      desktopWallet(false)
      render(() => <Login />)
      const button = await waitFor(() => {
        const found = startNow()
        expect(found).toBeInTheDocument()
        return found!
      })
      fireEvent.click(button)
      flush()
      await waitFor(() =>
        expect(mocks.signInWithCustomToken).toHaveBeenCalled()
      )

      fireEvent.click(cancelButton())
      flush()
      mocks.authUser = {
        uid: "wallet-user",
        email: "",
        emailVerified: false,
        providerData: [],
      }
      signedIn.resolve({ user: mocks.authUser })

      await waitFor(() => expect(mocks.signOut).toHaveBeenCalledOnce())
      await waitFor(() => expect(startNow()).not.toBeDisabled())
      expect(mocks.getUser).not.toHaveBeenCalled()
      expect(mocks.navigate).not.toHaveBeenCalledWith("/")
      expect(screen.queryByRole("alert")).toBeNull()
    })

    it("signs the session out when cancelled while the account is looked up", async () => {
      const lookup = deferred<{ ok: object }>()
      mocks.getUser.mockReturnValue(lookup.promise)
      desktopWallet(false)
      render(() => <Login />)
      const button = await waitFor(() => {
        const found = startNow()
        expect(found).toBeInTheDocument()
        return found!
      })
      fireEvent.click(button)
      flush()
      await waitFor(() => expect(mocks.getUser).toHaveBeenCalled())

      fireEvent.click(cancelButton())
      flush()
      lookup.resolve({ ok: {} })

      await waitFor(() => expect(mocks.signOut).toHaveBeenCalledOnce())
      await waitFor(() => expect(startNow()).not.toBeDisabled())
      expect(mocks.navigate).not.toHaveBeenCalledWith("/")
    })
  })

  describe("Sign in with TAO browser extension detection", () => {
    beforeEach(async () => {
      const { resetBittensorSignInStatus } =
        await import("@/hooks/useBittensorSignIn")
      resetBittensorSignInStatus()
    })

    afterEach(() => {
      delete window.injectedWeb3
    })

    it("hides Sign in with TAO on the web when no Substrate wallet is installed", async () => {
      vi.useFakeTimers()
      try {
        mocks.bittensorStatus.mockResolvedValue({
          enabled: true,
          instantStart: false,
          mobileEnabled: false,
        })
        render(() => <Login />)
        await vi.advanceTimersByTimeAsync(3000)
        expect(screen.queryByTestId("bittensor-sign-in")).toBeNull()
      } finally {
        vi.useRealTimers()
      }
    })

    it("places Sign in with TAO first in the provider list when a Substrate wallet is detected", async () => {
      mocks.bittensorStatus.mockResolvedValue({
        enabled: true,
        instantStart: false,
        mobileEnabled: false,
      })
      window.injectedWeb3 = {
        taostats: {
          enable: vi.fn(async () => ({
            accounts: { get: vi.fn(async () => []) },
          })),
          version: "1.0.0",
        },
      } as unknown as NonNullable<Window["injectedWeb3"]>

      render(() => <Login />)
      const taoButton = await screen.findByTestId("bittensor-sign-in")
      const providerButtons = Array.from(
        taoButton.parentElement?.querySelectorAll("button") ?? []
      )
      expect(providerButtons[0]).toBe(taoButton)
      expect(taoButton).toHaveTextContent("Sign in with TAO")
    })
  })

  describe("Sign in with ChatGPT", () => {
    const chatGPTUser = {
      uid: "chatgpt-user",
      email: "person@example.com",
      displayName: "Pat Example",
      emailVerified: true,
      providerData: [],
    }
    const returnFromOpenAI = (query = "code=the-code&state=the-state") => {
      sessionStorage.setItem(
        "ditto:chatgpt-sign-in",
        JSON.stringify({ browserToken: "this-browser", at: Date.now() })
      )
      window.history.replaceState({}, "", `/auth/openai/callback?${query}`)
    }
    beforeEach(() => {
      mocks.signInWithCustomToken.mockReset().mockImplementation(() => {
        mocks.authUser = chatGPTUser
        return Promise.resolve({ user: chatGPTUser })
      })
    })
    afterEach(() => window.history.replaceState({}, "", "/"))

    it("offers the button only while the backend does, and never in a native app", async () => {
      const first = render(() => <Login />)
      await waitFor(() => expect(mocks.fetchChatGPTSignIn).toHaveBeenCalled())
      expect(screen.queryByTestId("sign-in-chatgpt")).toBeNull()
      first.unmount()

      mocks.fetchChatGPTSignIn.mockClear().mockResolvedValue({ clientId: "c" })
      const second = render(() => <Login />)
      expect(await screen.findByTestId("sign-in-chatgpt")).toBeEnabled()
      second.unmount()

      mocks.native = true
      mocks.fetchChatGPTSignIn.mockClear()
      render(() => <Login />)
      await Promise.resolve()
      expect(mocks.fetchChatGPTSignIn).not.toHaveBeenCalled()
    })

    it("finishes with this browser's token and signs in", async () => {
      returnFromOpenAI()
      mocks.finishChatGPTAuth.mockResolvedValue({
        status: "signed_in",
        customToken: "custom",
        userId: "chatgpt-user",
      })
      render(() => <Login />)
      await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith("/"))
      expect(mocks.navigate).toHaveBeenNthCalledWith(1, "/login", {
        replace: true,
      })
      expect(mocks.finishChatGPTAuth).toHaveBeenCalledExactlyOnceWith({
        code: "the-code",
        state: "the-state",
        browserToken: "this-browser",
      })
      expect(mocks.signInWithCustomToken).toHaveBeenCalledExactlyOnceWith(
        expect.anything(),
        "custom"
      )
      expect(mocks.confirmChatGPTLink).not.toHaveBeenCalled()
    })

    it("refuses a callback link someone else started", async () => {
      window.history.replaceState(
        {},
        "",
        "/auth/openai/callback?code=attacker&state=attacker"
      )
      const error = vi.spyOn(toast, "error")
      render(() => <Login />)
      await waitFor(() => expect(error).toHaveBeenCalled())
      expect(mocks.finishChatGPTAuth).not.toHaveBeenCalled()
      expect(mocks.signInWithCustomToken).not.toHaveBeenCalled()
      error.mockRestore()
    })

    it("gives the sign-in its own slot when another account is open", async () => {
      returnFromOpenAI()
      mocks.authUser = { ...chatGPTUser, uid: "someone-else" }
      mocks.finishChatGPTAuth.mockResolvedValue({
        status: "signed_in",
        customToken: "custom",
        userId: "chatgpt-user",
      })
      render(() => <Login />)
      await waitFor(() =>
        expect(mocks.signInWithCustomToken).toHaveBeenCalled()
      )
      expect(mocks.addAccount).toHaveBeenCalledOnce()
    })

    it("connects an existing account only after the person signs in to it", async () => {
      returnFromOpenAI()
      mocks.finishChatGPTAuth.mockResolvedValue({
        status: "merge_confirmation_required",
        mergeToken: "merge",
        maskedEmail: "p***@example.com",
      })
      render(() => <Login />)
      expect(
        await screen.findByTestId("chatgpt-link-notice")
      ).toHaveTextContent("p***@example.com")
      expect(mocks.signInWithCustomToken).not.toHaveBeenCalled()
      expect(mocks.confirmChatGPTLink).not.toHaveBeenCalled()

      mocks.signInWithPopup.mockImplementation(() => {
        mocks.authUser = chatGPTUser
        return Promise.resolve({ user: chatGPTUser })
      })
      fireEvent.click(screen.getByRole("button", { name: /google/i }))
      await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith("/"))
      expect(mocks.confirmChatGPTLink).toHaveBeenCalledExactlyOnceWith("merge")
      expect(sessionStorage.getItem("ditto:chatgpt-link")).toBeNull()
    })

    it("asks first when an account was already open", async () => {
      sessionStorage.setItem(
        "ditto:chatgpt-link",
        JSON.stringify({ mergeToken: "merge", at: Date.now() })
      )
      mocks.authUser = chatGPTUser
      render(() => <Login />)
      const connect = await screen.findByRole("button", {
        name: "Connect ChatGPT",
      })
      expect(mocks.confirmChatGPTLink).not.toHaveBeenCalled()
      expect(mocks.navigate).not.toHaveBeenCalled()
      fireEvent.click(connect)
      await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith("/"))
      expect(mocks.confirmChatGPTLink).toHaveBeenCalledExactlyOnceWith("merge")
    })

    it("still lets the person in when connecting fails", async () => {
      sessionStorage.setItem(
        "ditto:chatgpt-link",
        JSON.stringify({ mergeToken: "merge", at: Date.now() })
      )
      mocks.authUser = chatGPTUser
      mocks.confirmChatGPTLink.mockRejectedValue(new Error("expired"))
      render(() => <Login />)
      fireEvent.click(
        await screen.findByRole("button", { name: "Connect ChatGPT" })
      )
      await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith("/"))
    })

    it("drops the connection when the person declines", async () => {
      sessionStorage.setItem(
        "ditto:chatgpt-link",
        JSON.stringify({ mergeToken: "merge", at: Date.now() })
      )
      render(() => <Login />)
      fireEvent.click(
        await screen.findByRole("button", { name: "Don't connect" })
      )
      flush()
      expect(screen.queryByTestId("chatgpt-link-notice")).toBeNull()
      expect(sessionStorage.getItem("ditto:chatgpt-link")).toBeNull()
    })
  })
})
