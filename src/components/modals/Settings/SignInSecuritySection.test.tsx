import { flush } from "solid-js"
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
  | { kind: "bittensor" }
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
  sendEmailSignInLinkToSelf: vi.fn(async () => ({ email: "old@example.com" })),
  linkSignInProvider: vi.fn(
    async (_providerID: string, _resolveReauth: ResolveReauth) => ({
      email: null as string | null,
    })
  ),
  refreshUser: vi.fn(),
  toastSuccess: vi.fn(),
  toastInfo: vi.fn(),
  unlinkSignInProvider: vi.fn(),
}))

vi.mock("@/lib/firebase", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/firebase")>()),
  getActiveAccountID: () => "default",
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => mocks.authUser,
    refreshUser: mocks.refreshUser,
  }),
}))

vi.mock("@/lib/toast", () => ({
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
    linkSignInProvider: mocks.linkSignInProvider,
    sendEmailSignInLinkToSelf: mocks.sendEmailSignInLinkToSelf,
    sendPasswordResetToSelf: mocks.sendPasswordResetToSelf,
    unlinkSignInProvider: mocks.unlinkSignInProvider,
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

const typeInto = (element: Element, value: string) => {
  fireEvent.input(element, { target: { value } })
  flush()
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.changeEmail.mockImplementation(async (email: string) => ({
    pendingEmail: email.trim().toLowerCase(),
  }))
  mocks.createPassword.mockImplementation(async () => ({
    needsEmailVerification: false,
  }))
  mocks.unlinkSignInProvider
    .mockReset()
    .mockImplementation(async (providerID: string) => {
      if (mocks.authUser) {
        mocks.authUser.providerData = (
          mocks.authUser.providerData as { providerId: string }[]
        ).filter((provider) => provider.providerId !== providerID)
      }
    })
})

afterEach(cleanup)

describe("SignInSecuritySection", () => {
  it("confirms before removing a provider and refreshes the displayed list", async () => {
    signedInAs({ providers: ["google.com", "microsoft.com"] })
    renderSection()
    fireEvent.click(
      screen.getByRole("button", { name: "Remove Microsoft sign-in" })
    )
    flush()
    expect(mocks.unlinkSignInProvider).not.toHaveBeenCalled()
    fireEvent.click(
      screen.getByRole("button", { name: "Remove sign-in method" })
    )
    await waitFor(() =>
      expect(mocks.unlinkSignInProvider).toHaveBeenCalledWith("microsoft.com", {
        providerID: "microsoft.com",
        uid: "uid-1",
        accountID: "default",
      })
    )
    await waitFor(() =>
      expect(screen.queryByText("Microsoft")).not.toBeInTheDocument()
    )
    expect(
      screen.getByRole("button", { name: "Remove Google sign-in" })
    ).toBeDisabled()
  })

  it("does not allow the only linked method to be removed", () => {
    signedInAs({ providers: ["google.com"] })
    renderSection()
    expect(
      screen.getByRole("button", { name: "Remove Google sign-in" })
    ).toBeDisabled()
  })

  it("explains disabled removal when another method is unavailable in this desktop shell", () => {
    signedInAs({ providers: ["google.com", "microsoft.com"] })
    window.dittoDesktop = {
      auth: { browserSignIn: vi.fn(), browserSignInProviders: ["google"] },
    } as unknown as typeof window.dittoDesktop
    try {
      renderSection()
      expect(
        screen.getByRole("button", { name: "Remove Google sign-in" })
      ).toBeDisabled()
      expect(
        screen.getByRole("button", { name: "Remove Microsoft sign-in" })
      ).toBeEnabled()
      expect(
        screen.getByText(/Some sign-in methods can only be removed/)
      ).toBeInTheDocument()
    } finally {
      delete window.dittoDesktop
    }
  })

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
    flush()
    typeInto(screen.getByLabelText("New email address"), "New@Example.com")
    typeInto(
      screen.getByLabelText("Current password", { exact: true }),
      "current-pw"
    )
    fireEvent.submit(
      screen.getByRole("button", { name: "Send confirmation link" })
    )
    flush()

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
    flush()
    typeInto(screen.getByLabelText("New email address"), "new@example.com")
    typeInto(
      screen.getByLabelText("Current password", { exact: true }),
      "current-pw"
    )
    fireEvent.submit(
      screen.getByRole("button", { name: "Send confirmation link" })
    )
    flush()

    await waitFor(() => {
      expect(captured).toEqual({ kind: "password", password: "current-pw" })
    })
  })

  it("rejects a password shorter than the minimum without calling Firebase", async () => {
    signedInAs({ providers: ["password"] })
    renderSection()

    fireEvent.click(screen.getByRole("button", { name: "Change password" }))
    flush()
    typeInto(screen.getByLabelText("New password", { exact: true }), "short")
    typeInto(
      screen.getByLabelText("Confirm new password", { exact: true }),
      "short"
    )
    fireEvent.submit(screen.getByRole("button", { name: "Update password" }))
    flush()

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Please use at least 6 characters."
    )
    expect(mocks.changePassword).not.toHaveBeenCalled()
  })

  it("rejects a mismatched confirmation without calling Firebase", async () => {
    signedInAs({ providers: ["password"] })
    renderSection()

    fireEvent.click(screen.getByRole("button", { name: "Change password" }))
    flush()
    typeInto(
      screen.getByLabelText("New password", { exact: true }),
      "long-enough"
    )
    typeInto(
      screen.getByLabelText("Confirm new password", { exact: true }),
      "different-one"
    )
    fireEvent.submit(screen.getByRole("button", { name: "Update password" }))
    flush()

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Those passwords don't match."
    )
    expect(mocks.changePassword).not.toHaveBeenCalled()
  })

  it("updates the password and reports it", async () => {
    signedInAs({ providers: ["password"] })
    renderSection()

    fireEvent.click(screen.getByRole("button", { name: "Change password" }))
    flush()
    typeInto(
      screen.getByLabelText("Current password", { exact: true }),
      "current-pw"
    )
    typeInto(
      screen.getByLabelText("New password", { exact: true }),
      "new-password"
    )
    typeInto(
      screen.getByLabelText("Confirm new password", { exact: true }),
      "new-password"
    )
    fireEvent.submit(screen.getByRole("button", { name: "Update password" }))
    flush()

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
    flush()
    fireEvent.click(
      screen.getByRole("button", { name: "Email me a reset link instead" })
    )
    flush()

    await waitFor(() => {
      expect(mocks.sendPasswordResetToSelf).toHaveBeenCalledOnce()
    })
    expect(mocks.toastSuccess).toHaveBeenCalledOnce()
  })

  it("shows the account address the new password will sign in with", () => {
    signedInAs({ providers: ["google.com"] })
    renderSection()

    fireEvent.click(screen.getByRole("button", { name: "Set a password" }))
    flush()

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
    flush()
    typeInto(
      screen.getByLabelText("New password", { exact: true }),
      "new-password"
    )
    typeInto(
      screen.getByLabelText("Confirm new password", { exact: true }),
      "new-password"
    )
    fireEvent.submit(screen.getByRole("button", { name: "Set password" }))
    flush()

    const confirm = await screen.findByRole("button", {
      name: "Continue with Google",
    })
    fireEvent.click(confirm)
    flush()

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
    flush()
    typeInto(
      screen.getByLabelText("New password", { exact: true }),
      "new-password"
    )
    typeInto(
      screen.getByLabelText("Confirm new password", { exact: true }),
      "new-password"
    )
    fireEvent.submit(screen.getByRole("button", { name: "Set password" }))
    flush()

    await screen.findByRole("button", { name: "Continue with Google" })
    fireEvent.click(screen.getByRole("button", { name: "Not now" }))
    flush()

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
    flush()
    typeInto(screen.getByLabelText("New email address"), "taken@example.com")
    typeInto(
      screen.getByLabelText("Current password", { exact: true }),
      "current-pw"
    )
    fireEvent.submit(
      screen.getByRole("button", { name: "Send confirmation link" })
    )
    flush()

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "That email is already used by another Ditto account."
    )
  })

  it("reflects the new provider in the card once a password is set", async () => {
    // Firebase mutates the SAME User instance on link and only notifies its
    // auth listeners when the uid changes, so nothing re-emits. The card must
    // still stop offering "Set a password" — otherwise a second attempt fails
    // with provider-already-linked and points at a button that is not there.
    signedInAs({ providers: ["google.com"] })
    mocks.createPassword.mockImplementation(async () => {
      const user = mocks.authUser as { providerData: { providerId: string }[] }
      user.providerData = [
        { providerId: "google.com" },
        { providerId: "password" },
      ]
      return { needsEmailVerification: false }
    })
    renderSection()

    fireEvent.click(screen.getByRole("button", { name: "Set a password" }))
    flush()
    typeInto(
      screen.getByLabelText("New password", { exact: true }),
      "new-password"
    )
    typeInto(
      screen.getByLabelText("Confirm new password", { exact: true }),
      "new-password"
    )
    fireEvent.submit(screen.getByRole("button", { name: "Set password" }))
    flush()

    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "Change password" })
      ).toBeInTheDocument()
    })
    expect(
      screen.queryByRole("button", { name: "Set a password" })
    ).not.toBeInTheDocument()
    expect(
      screen
        .getAllByText("Password")
        .some((el) => el.matches('[data-slot="badge"]'))
    ).toBe(true)
  })

  it("reports that it cannot confirm an unrecognised sign-in method", async () => {
    // No password and no provider we can drive (a generic OIDC tenant,
    // phone). This used to reject with the cancellation sentinel, which run()
    // swallows — the button stopped spinning and nothing happened.
    signedInAs({ providers: ["oidc.example-tenant"] })
    mocks.createPassword.mockImplementation(async (_pw, resolveReauth) => {
      await resolveReauth()
      return { needsEmailVerification: false }
    })
    renderSection()

    fireEvent.click(screen.getByRole("button", { name: "Set a password" }))
    flush()
    typeInto(
      screen.getByLabelText("New password", { exact: true }),
      "new-password"
    )
    typeInto(
      screen.getByLabelText("Confirm new password", { exact: true }),
      "new-password"
    )
    fireEvent.submit(screen.getByRole("button", { name: "Set password" }))
    flush()

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /can't confirm your identity/i
    )
  })

  it("tells the user when linking left the address unverified", async () => {
    signedInAs({ providers: ["google.com"] })
    mocks.createPassword.mockResolvedValue({ needsEmailVerification: true })
    renderSection()

    fireEvent.click(screen.getByRole("button", { name: "Set a password" }))
    flush()
    typeInto(
      screen.getByLabelText("New password", { exact: true }),
      "new-password"
    )
    typeInto(
      screen.getByLabelText("Confirm new password", { exact: true }),
      "new-password"
    )
    fireEvent.submit(screen.getByRole("button", { name: "Set password" }))
    flush()

    await waitFor(() => {
      expect(mocks.toastInfo).toHaveBeenCalledOnce()
    })
  })

  it("shows Bittensor wallet badge, Add email copy, and wallet reauth for wallet-only accounts", async () => {
    signedInAs({ providers: [], email: null })
    let captured: ReauthInput | undefined
    mocks.changeEmail.mockImplementation(async (email, resolveReauth) => {
      captured = await resolveReauth()
      return { pendingEmail: email.trim().toLowerCase() }
    })
    renderSection()

    expect(screen.getByText("Bittensor wallet")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Add email" }))
    flush()
    typeInto(screen.getByLabelText("Email address"), "wallet@example.com")
    fireEvent.submit(
      screen.getByRole("button", { name: "Send confirmation link" })
    )
    flush()

    const confirm = await screen.findByRole("button", {
      name: "Continue with Bittensor wallet",
    })
    fireEvent.click(confirm)
    flush()

    await waitFor(() => {
      expect(captured).toEqual({ kind: "bittensor" })
    })
    expect(
      await screen.findByText(/Your email is added once you open that link/)
    ).toBeInTheDocument()
  })

  it("lets a wallet-only account link a social sign-in method even without an email", async () => {
    signedInAs({ providers: [], email: null })
    mocks.linkSignInProvider.mockImplementation(async (providerID: string) => {
      const user = mocks.authUser as { providerData: { providerId: string }[] }
      user.providerData = [...user.providerData, { providerId: providerID }]
      return { email: null }
    })
    renderSection()

    fireEvent.click(screen.getByRole("button", { name: "Add Google" }))
    flush()

    await waitFor(() => {
      expect(mocks.linkSignInProvider).toHaveBeenCalledWith(
        "google.com",
        expect.any(Function)
      )
      expect(mocks.refreshUser).toHaveBeenCalledOnce()
      expect(mocks.toastSuccess).toHaveBeenCalledOnce()
    })
  })

  it("lets an account with an email send itself a passwordless sign-in link", async () => {
    signedInAs({ providers: [], email: "wallet@example.com" })
    mocks.sendEmailSignInLinkToSelf.mockResolvedValue({
      email: "wallet@example.com",
    })
    renderSection()

    fireEvent.click(screen.getByRole("button", { name: "Email sign-in link" }))
    flush()

    await waitFor(() => {
      expect(mocks.sendEmailSignInLinkToSelf).toHaveBeenCalledOnce()
    })
    expect(mocks.toastSuccess).toHaveBeenCalledOnce()
  })
})
