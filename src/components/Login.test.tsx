import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { Show } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import Login from "@/components/Login"

const mocks = vi.hoisted(() => ({
  authUser: null as {
    uid: string
    email: string
    emailVerified: boolean
    providerData: unknown[]
  } | null,
  navigate: vi.fn(),
  searchParams: {} as Record<string, string>,
  signOut: vi.fn(),
  createUserWithEmailAndPassword: vi.fn(),
  signInWithEmailAndPassword: vi.fn(),
  signInWithPopup: vi.fn(),
  sendEmailVerification: vi.fn(),
  createUser: vi.fn(),
  getUser: vi.fn(),
}))

vi.mock("@solidjs/router", () => ({
  useNavigate: () => mocks.navigate,
  useSearchParams: () => [mocks.searchParams],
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
  signInWithPopup: (...args: unknown[]) => mocks.signInWithPopup(...args),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => mocks.authUser,
    signOut: mocks.signOut,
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
  getUser: (...args: unknown[]) => mocks.getUser(...args),
}))

vi.mock("@/components/ui/TermsOfServiceDialog", () => ({
  default: (props: {
    open: boolean | (() => boolean)
    onOpenChange?: (open: boolean) => void
    onAccept?: () => void
  }) => {
    const isOpen = () =>
      typeof props.open === "function" ? props.open() : props.open

    // Show keeps the open/closed branch reactive (a bare ternary in a mock
    // factory is not reliably tracked), so setShowTOS(true) renders the gate.
    return (
      <Show when={isOpen()}>
        <div role="dialog" aria-label="Terms of Service">
          Terms of Service
          <button
            type="button"
            onClick={() => {
              // Mirror TermsOfServiceDialog.handleAccept: run onAccept, close.
              props.onAccept?.()
              props.onOpenChange?.(false)
            }}
          >
            Accept Terms
          </button>
        </div>
      </Show>
    )
  },
}))

function fillInput(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(new RegExp(`^${label}$`, "i")), {
    target: { value },
  })
}

describe("Login", () => {
  beforeEach(() => {
    mocks.authUser = null
    mocks.searchParams = {}
    mocks.navigate.mockReset()
    mocks.signOut.mockReset()
    mocks.createUserWithEmailAndPassword.mockReset()
    mocks.signInWithEmailAndPassword.mockReset()
    mocks.signInWithPopup.mockReset()
    mocks.sendEmailVerification.mockReset()
    mocks.createUser.mockReset()
    mocks.getUser.mockReset()
    mocks.getUser.mockResolvedValue({ ok: { userID: "existing-user-1" } })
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
  })

  afterEach(() => {
    cleanup()
  })

  it("shows a verification screen after email signup instead of opening terms", async () => {
    render(() => <Login />)

    fireEvent.click(screen.getByRole("button", { name: "Create one here" }))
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

    fireEvent.click(screen.getByRole("button", { name: "Create one here" }))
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

    fireEvent.click(screen.getByRole("button", { name: "Create one here" }))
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

  it("keeps a new social user on the TOS gate instead of navigating away", async () => {
    mocks.searchParams = { redirect: "/oauth/consent?client_id=cursor" }
    // Brand-new social user: getUser reports no existing record.
    mocks.getUser.mockResolvedValue({ err: "not found" })
    mocks.createUser.mockResolvedValue({ ok: { userID: "social-user-1" } })
    mocks.signInWithPopup.mockImplementation(() => {
      // Mirror Firebase: onAuthStateChanged flips authUser to the new social
      // user (non-password provider, email NOT verified) before the popup
      // promise resolves.
      mocks.authUser = {
        uid: "social-user-1",
        email: "social@example.com",
        emailVerified: false,
        providerData: [{ providerId: "google.com" }],
      }
      return Promise.resolve({ user: mocks.authUser })
    })

    render(() => <Login />)

    fireEvent.click(
      screen.getByRole("button", { name: "Continue with Google" })
    )

    // TOS gate must appear and the redirect effect must NOT have navigated.
    expect(
      await screen.findByRole("dialog", { name: "Terms of Service" })
    ).toBeInTheDocument()
    expect(mocks.navigate).not.toHaveBeenCalled()
  })

  it("navigates a new social user to the captured destination after accepting TOS", async () => {
    mocks.searchParams = { redirect: "/oauth/consent?client_id=cursor" }
    mocks.getUser.mockResolvedValue({ err: "not found" })
    mocks.createUser.mockResolvedValue({ ok: { userID: "social-user-1" } })
    mocks.signInWithPopup.mockImplementation(() => {
      mocks.authUser = {
        uid: "social-user-1",
        email: "social@example.com",
        emailVerified: false,
        providerData: [{ providerId: "google.com" }],
      }
      return Promise.resolve({ user: mocks.authUser })
    })

    render(() => <Login />)

    fireEvent.click(
      screen.getByRole("button", { name: "Continue with Google" })
    )

    await screen.findByRole("dialog", { name: "Terms of Service" })
    expect(mocks.navigate).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole("button", { name: "Accept Terms" }))

    expect(mocks.navigate).toHaveBeenCalledWith(
      "/oauth/consent?client_id=cursor"
    )
  })
})
