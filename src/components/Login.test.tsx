import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import Login from "@/components/Login"

const mocks = vi.hoisted(() => ({
  pathname: "/login",
  searchParams: {} as Record<string, string>,
  authUser: null as {
    uid: string
    email: string
    emailVerified: boolean
    providerData: unknown[]
  } | null,
  navigate: vi.fn(),
  setSearchParams: vi.fn(),
  signOut: vi.fn(),
  createUserWithEmailAndPassword: vi.fn(),
  signInWithEmailAndPassword: vi.fn(),
  sendEmailVerification: vi.fn(),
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
    static credentialFromError() {
      return null
    }
  },
  GoogleAuthProvider: class {
    static credential() {
      return {}
    }
    static credentialFromError() {
      return null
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
  linkWithCredential: vi.fn(),
  sendEmailVerification: (...args: unknown[]) =>
    mocks.sendEmailVerification(...args),
  sendPasswordResetEmail: vi.fn(),
  signInWithCredential: vi.fn(),
  signInWithEmailAndPassword: (...args: unknown[]) =>
    mocks.signInWithEmailAndPassword(...args),
  signInWithPopup: vi.fn(),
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

vi.mock("@/lib/firebase", () => ({
  auth: {
    get currentUser() {
      return mocks.authUser
    },
  },
}))

vi.mock("@/api/createUser", () => ({
  createUser: (...args: unknown[]) => mocks.createUser(...args),
}))

vi.mock("@/api/getUser", () => ({
  getUser: vi.fn(),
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
}

describe("Login", () => {
  beforeEach(() => {
    mocks.pathname = "/login"
    mocks.authUser = null
    mocks.navigate.mockReset()
    mocks.signOut.mockReset()
    mocks.createUserWithEmailAndPassword.mockReset()
    mocks.signInWithEmailAndPassword.mockReset()
    mocks.sendEmailVerification.mockReset()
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
    // Login stashes ?redirect= in localStorage (pendingRedirect); drop it so
    // the funnel test cannot leak its destination into later cases.
    localStorage.clear()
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
    await Promise.resolve()
    expect(mocks.switchAccount).toHaveBeenCalledWith("work")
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

    const form = passwordInput.closest("form")
    expect(form).not.toBeNull()
    fireEvent.submit(form!)

    expect(mocks.signInWithEmailAndPassword).toHaveBeenCalledWith(
      expect.anything(),
      "keyboard@example.com",
      "keyboard-secret"
    )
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
    fireEvent.click(showPasswordButton)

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

    expect(mocks.navigate).toHaveBeenCalledWith("/signup")
    expect(
      screen.getByRole("button", { name: "Sign up with email" })
    ).toBeInTheDocument()
  })

  it("shows a verification screen after email signup instead of opening terms", async () => {
    render(() => <Login />)

    fireEvent.click(screen.getByRole("button", { name: "Create an account" }))
    fireEvent.click(screen.getByRole("button", { name: "Sign up with email" }))
    fillInput("First Name", "New")
    fillInput("Last Name", "User")
    fillInput("Email", "new@example.com")
    fillInput("Password", "secret123")
    fillInput("Confirm password", "secret123")

    fireEvent.click(screen.getByRole("button", { name: "Create account" }))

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

  it("signs out the unverified signup session when returning to login", async () => {
    render(() => <Login />)

    fireEvent.click(screen.getByRole("button", { name: "Create an account" }))
    fireEvent.click(screen.getByRole("button", { name: "Sign up with email" }))
    fillInput("First Name", "New")
    fillInput("Last Name", "User")
    fillInput("Email", "new@example.com")
    fillInput("Password", "secret123")
    fillInput("Confirm password", "secret123")

    fireEvent.click(screen.getByRole("button", { name: "Create account" }))

    await screen.findByRole("heading", { name: "Account created" })
    fireEvent.click(screen.getByRole("button", { name: "Back to login" }))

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
    fireEvent.click(screen.getByRole("button", { name: "Sign up with email" }))
    fillInput("First Name", "New")
    fillInput("Last Name", "User")
    fillInput("Email", "new@example.com")
    fillInput("Password", "secret123")
    fillInput("Confirm password", "secret123")

    fireEvent.click(screen.getByRole("button", { name: "Create account" }))

    await screen.findByRole("heading", { name: "Account created" })
    fireEvent.click(screen.getByRole("button", { name: "Back to login" }))

    await screen.findByRole("heading", { name: "Sign in to Ditto" })
    fillInput("Password", "secret123")
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }))

    expect(
      await screen.findByText("Please verify your email before signing in.")
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Try again in a minute" })
    ).toBeDisabled()
    expect(mocks.sendEmailVerification).toHaveBeenCalledOnce()
  })
})
