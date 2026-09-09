/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { SignInSecuritySection } from "./SignInSecuritySection"

type ReauthInput =
  | { kind: "password"; password: string }
  | { kind: "oauth"; providerID: string }
type ResolveReauth = () => Promise<ReauthInput>

const mocks = vi.hoisted(() => ({
  authUser: null as Record<string, unknown> | null,
  changeEmail: vi.fn(async (email: string, _resolveReauth: ResolveReauth) => ({
    pendingEmail: email.trim().toLowerCase(),
  })),
  changePassword: vi.fn(
    async (_password: string, _resolveReauth: ResolveReauth) => {}
  ),
  createPassword: vi.fn(
    async (_password: string, _resolveReauth: ResolveReauth) => ({
      needsEmailVerification: false,
    })
  ),
  sendPasswordResetToSelf: vi.fn(async () => ({ email: "old@example.com" })),
  toastSuccess: vi.fn(),
  toastInfo: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => mocks.authUser,
  }),
}))

vi.mock("sonner-solid", () => ({
  toast: { success: mocks.toastSuccess, info: mocks.toastInfo, error: vi.fn() },
}))

vi.mock("@/lib/authCredentials", async (importOriginal) => {
  // Keep describeProviders / mapCredentialError / providerLabel real so the
  // rendered branches and copy come from the same logic production uses.
  const actual = await importOriginal<typeof import("@/lib/authCredentials")>()
  return {
    ...actual,
    changeEmail: mocks.changeEmail,
    changePassword: mocks.changePassword,
    createPassword: mocks.createPassword,
    sendPasswordResetToSelf: mocks.sendPasswordResetToSelf,
  }
})

function signedInAs(options: {
  email?: string | null
  providers?: string[]
  emailVerified?: boolean
}) {
  mocks.authUser = {
    uid: "uid-1",
    email: options.email === undefined ? "old@example.com" : options.email,
    emailVerified: options.emailVerified ?? true,
    providerData: (options.providers ?? ["password"]).map((providerId) => ({
      providerId,
    })),
  }
}

const renderSection = (fallbackEmail?: string) =>
  render(() => (
    <SignInSecuritySection
      fallbackEmail={fallbackEmail ? () => fallbackEmail : undefined}
    />
  ))

const typeInto = (element: Element, value: string) =>
  fireEvent.input(element, { target: { value } })

beforeEach(() => {
  vi.clearAllMocks()
  mocks.changeEmail.mockImplementation(async (email: string) => ({
    pendingEmail: email.trim().toLowerCase(),
  }))
  mocks.createPassword.mockImplementation(async () => ({
    needsEmailVerification: false,
  }))
})

afterEach(cleanup)

describe("SignInSecuritySection", () => {
  it("offers email and password changes to a password account", () => {
    signedInAs({ providers: ["password"] })
    renderSection()

    expect(
      screen.getByRole("button", { name: "Change email" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Change password" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Set a password" })
    ).not.toBeInTheDocument()
    expect(
      screen
        .getAllByText("Password")
        .some((el) => el.matches('[data-slot="badge"]'))
    ).toBe(true)
  })

  it("renders nothing until the signed-in user is known", () => {
    // Without a user, describeProviders reports no providers and no email, which
    // is the much shorter "add an email address first" branch. Rendering that
    // first and then swapping in the real content changes this card's height on
    // the Settings scroll surface, which is exactly what the simulator
    // stability harness treats as lost state.
    mocks.authUser = null
    const { container } = renderSection()

    expect(container.textContent).toBe("")
    expect(
      screen.queryByRole("button", { name: "Change email" })
    ).not.toBeInTheDocument()
  })

  it("offers a first password to an OAuth-only account", () => {
    signedInAs({ providers: ["google.com"] })
    renderSection()

    expect(
      screen.getByRole("button", { name: "Set a password" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Change password" })
    ).not.toBeInTheDocument()
    expect(screen.getByText("Google")).toBeInTheDocument()
  })

  it("blocks setting a password when the account has no email address", () => {
    // X/Twitter and private-email GitHub accounts commonly have no address, and
    // a password credential cannot be built without one.
    signedInAs({ providers: ["twitter.com"], email: null })
    renderSection()

    expect(
      screen.queryByRole("button", { name: "Set a password" })
    ).not.toBeInTheDocument()
    expect(
      screen.getByText(/Add an email address to this account first/)
    ).toBeInTheDocument()
  })

  it("falls back to the profile email for display only", () => {
    signedInAs({ providers: ["twitter.com"], email: null })
    renderSection("profile@example.com")

    expect(screen.getByText("profile@example.com")).toBeInTheDocument()
    // The credential still needs a Firebase address, so this stays blocked.
    expect(
      screen.queryByRole("button", { name: "Set a password" })
    ).not.toBeInTheDocument()
  })

  it("sends a confirmation link and explains that nothing changed yet", async () => {
    signedInAs({ providers: ["password"] })
    renderSection()

    fireEvent.click(screen.getByRole("button", { name: "Change email" }))
    typeInto(screen.getByLabelText("New email address"), "New@Example.com")
    typeInto(screen.getByLabelText("Current password"), "current-pw")
    fireEvent.submit(
      screen.getByRole("button", { name: "Send confirmation link" })
    )

    await waitFor(() => {
      expect(mocks.changeEmail).toHaveBeenCalledOnce()
    })
    expect(mocks.changeEmail.mock.calls[0]?.[0]).toBe("New@Example.com")
    expect(
      await screen.findByText(
        /Your email changes only after you open that link/
      )
    ).toBeInTheDocument()
    expect(mocks.toastSuccess).toHaveBeenCalledOnce()
  })

  it("passes the typed current password to the reauth step", async () => {
    signedInAs({ providers: ["password"] })
    let captured: ReauthInput | undefined
    mocks.changeEmail.mockImplementation(async (email, resolveReauth) => {
      captured = await resolveReauth()
      return { pendingEmail: email }
    })
    renderSection()

    fireEvent.click(screen.getByRole("button", { name: "Change email" }))
    typeInto(screen.getByLabelText("New email address"), "new@example.com")
    typeInto(screen.getByLabelText("Current password"), "current-pw")
    fireEvent.submit(
      screen.getByRole("button", { name: "Send confirmation link" })
    )

    await waitFor(() => {
      expect(captured).toEqual({ kind: "password", password: "current-pw" })
    })
  })

  it("rejects a password shorter than the minimum without calling Firebase", async () => {
    signedInAs({ providers: ["password"] })
    renderSection()

    fireEvent.click(screen.getByRole("button", { name: "Change password" }))
    typeInto(screen.getByLabelText("New password"), "short")
    typeInto(screen.getByLabelText("Confirm new password"), "short")
    fireEvent.submit(screen.getByRole("button", { name: "Update password" }))

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Please use at least 6 characters."
    )
    expect(mocks.changePassword).not.toHaveBeenCalled()
  })

  it("rejects a mismatched confirmation without calling Firebase", async () => {
    signedInAs({ providers: ["password"] })
    renderSection()

    fireEvent.click(screen.getByRole("button", { name: "Change password" }))
    typeInto(screen.getByLabelText("New password"), "long-enough")
    typeInto(screen.getByLabelText("Confirm new password"), "different-one")
    fireEvent.submit(screen.getByRole("button", { name: "Update password" }))

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Those passwords don't match."
    )
    expect(mocks.changePassword).not.toHaveBeenCalled()
  })

  it("updates the password and reports it", async () => {
    signedInAs({ providers: ["password"] })
    renderSection()

    fireEvent.click(screen.getByRole("button", { name: "Change password" }))
    typeInto(screen.getByLabelText("Current password"), "current-pw")
    typeInto(screen.getByLabelText("New password"), "new-password")
    typeInto(screen.getByLabelText("Confirm new password"), "new-password")
    fireEvent.submit(screen.getByRole("button", { name: "Update password" }))

    await waitFor(() => {
      expect(mocks.changePassword).toHaveBeenCalledOnce()
    })
    expect(mocks.changePassword.mock.calls[0]?.[0]).toBe("new-password")
    expect(mocks.toastSuccess).toHaveBeenCalledOnce()
  })

  it("warns that other sessions are signed out", () => {
    signedInAs({ providers: ["password"] })
    renderSection()

    expect(
      screen.getByText(/signs you out of other devices and browser sessions/)
    ).toBeInTheDocument()
  })

  it("offers a reset email as a fallback when changing a password", async () => {
    signedInAs({ providers: ["password"] })
    renderSection()

    fireEvent.click(screen.getByRole("button", { name: "Change password" }))
    fireEvent.click(
      screen.getByRole("button", { name: "Email me a reset link instead" })
    )

    await waitFor(() => {
      expect(mocks.sendPasswordResetToSelf).toHaveBeenCalledOnce()
    })
    expect(mocks.toastSuccess).toHaveBeenCalledOnce()
  })

  it("shows the account address the new password will sign in with", () => {
    signedInAs({ providers: ["google.com"] })
    renderSection()

    fireEvent.click(screen.getByRole("button", { name: "Set a password" }))

    // No email input here: the credential must use the account's own address.
    expect(screen.queryByLabelText("New email address")).not.toBeInTheDocument()
    expect(screen.getByText(/You'll sign in with/)).toHaveTextContent(
      "old@example.com"
    )
  })

  it("prompts an OAuth user to confirm with their provider, then continues", async () => {
    signedInAs({ providers: ["google.com"] })
    let captured: ReauthInput | undefined
    mocks.createPassword.mockImplementation(async (_pw, resolveReauth) => {
      captured = await resolveReauth()
      return { needsEmailVerification: false }
    })
    renderSection()

    fireEvent.click(screen.getByRole("button", { name: "Set a password" }))
    typeInto(screen.getByLabelText("New password"), "new-password")
    typeInto(screen.getByLabelText("Confirm new password"), "new-password")
    fireEvent.submit(screen.getByRole("button", { name: "Set password" }))

    const confirm = await screen.findByRole("button", {
      name: "Continue with Google",
    })
    fireEvent.click(confirm)

    await waitFor(() => {
      expect(captured).toEqual({ kind: "oauth", providerID: "google.com" })
    })
  })

  it("stays silent when the provider confirmation is cancelled", async () => {
    signedInAs({ providers: ["google.com"] })
    mocks.createPassword.mockImplementation(async (_pw, resolveReauth) => {
      await resolveReauth()
      return { needsEmailVerification: false }
    })
    renderSection()

    fireEvent.click(screen.getByRole("button", { name: "Set a password" }))
    typeInto(screen.getByLabelText("New password"), "new-password")
    typeInto(screen.getByLabelText("Confirm new password"), "new-password")
    fireEvent.submit(screen.getByRole("button", { name: "Set password" }))

    await screen.findByRole("button", { name: "Continue with Google" })
    fireEvent.click(screen.getByRole("button", { name: "Not now" }))

    await waitFor(() => {
      expect(
        screen.queryByRole("button", { name: "Continue with Google" })
      ).not.toBeInTheDocument()
    })
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    expect(mocks.toastSuccess).not.toHaveBeenCalled()
  })

  it("surfaces a mapped Firebase error inline", async () => {
    signedInAs({ providers: ["password"] })
    mocks.changeEmail.mockRejectedValue(
      Object.assign(new Error("taken"), { code: "auth/email-already-in-use" })
    )
    renderSection()

    fireEvent.click(screen.getByRole("button", { name: "Change email" }))
    typeInto(screen.getByLabelText("New email address"), "taken@example.com")
    typeInto(screen.getByLabelText("Current password"), "current-pw")
    fireEvent.submit(
      screen.getByRole("button", { name: "Send confirmation link" })
    )

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "That email is already used by another Ditto account."
    )
  })

  it("tells the user when linking left the address unverified", async () => {
    signedInAs({ providers: ["google.com"] })
    mocks.createPassword.mockResolvedValue({ needsEmailVerification: true })
    renderSection()

    fireEvent.click(screen.getByRole("button", { name: "Set a password" }))
    typeInto(screen.getByLabelText("New password"), "new-password")
    typeInto(screen.getByLabelText("Confirm new password"), "new-password")
    fireEvent.submit(screen.getByRole("button", { name: "Set password" }))

    await waitFor(() => {
      expect(mocks.toastInfo).toHaveBeenCalledOnce()
    })
  })
})
