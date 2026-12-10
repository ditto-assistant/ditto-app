/// <reference lib="dom" />
import { flush } from "solid-js"
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"

// FB-128: "save my Paramount+ login" puts this card in chat, set up for the
// site. The values typed into it go to PUT /api/v5/secrets/logins and nowhere
// else; the agent hears only the vault name the login was saved under.
const mocks = vi.hoisted(() => ({
  putLogin: vi.fn(),
  report: vi.fn(),
  requestSettings: vi.fn(),
  track: vi.fn(),
  keyring: {
    configured: true,
    hasPassphrase: true,
    wallet: null,
  } as Record<string, unknown>,
  keyringPending: false,
  outcomeOptions: undefined as { repeatable?: boolean } | undefined,
  loginsReady: true,
  logins: [] as Array<{
    name: string
    scope?: string
    domains: string[]
  }>,
}))

vi.mock("@/hooks/useSecrets", () => ({
  usePutBrowserLogin: () => ({ mutate: mocks.putLogin, isPending: false }),
  useBrowserLogins: () => ({
    get data() {
      return mocks.loginsReady ? { logins: mocks.logins } : undefined
    },
    get isPending() {
      return !mocks.loginsReady
    },
    get isSuccess() {
      return mocks.loginsReady
    },
    isRefetchError: false,
  }),
  useSecretsKeyring: () => ({
    get data() {
      return mocks.keyring
    },
    get isPending() {
      return mocks.keyringPending
    },
    get isSuccess() {
      return !mocks.keyringPending
    },
    isError: false,
    refetch: vi.fn(),
  }),
}))
vi.mock("@/hooks/useHomeScreen", () => ({
  requestSettings: mocks.requestSettings,
}))
vi.mock("@/lib/analytics", () => ({ track: mocks.track }))
vi.mock("./cardOutcome", () => ({
  useCardOutcome: (options?: { repeatable?: boolean }) => {
    mocks.outcomeOptions = options
    return mocks.report
  },
}))

import {
  LoginSecretCard,
  LoginSecretCardSchema,
  type LoginSecretCardValue,
} from "./LoginSecretCard"

const card = (
  overrides: Partial<Record<string, unknown>> = {}
): LoginSecretCardValue =>
  LoginSecretCardSchema.parse({
    kind: "login_secret_card",
    service: "Paramount+",
    host: "paramountplus.com",
    totp: true,
    binding: "bind-1",
    ...overrides,
  })

// Synthetic test values only; nothing here is a real credential.
const USERNAME = "sentinel-user@example.test"
const PASSWORD = "sentinel-password-7f3a9c"
const TOTP = "JBSW Y3DP EHPK 3PXP"
const PASSPHRASE = "sentinel vault passphrase"

const fill = (fields: Record<string, string>) => {
  for (const [label, value] of Object.entries(fields)) {
    fireEvent.input(screen.getByLabelText(label), { target: { value } })
    flush()
  }
}
const save = () => {
  fireEvent.click(screen.getByRole("button", { name: "Save login" }))
  flush()
}

describe("LoginSecretCard", () => {
  beforeEach(() => {
    mocks.putLogin.mockReset().mockResolvedValue({})
    mocks.report.mockReset()
    mocks.requestSettings.mockReset()
    mocks.keyring = { configured: true, hasPassphrase: true, wallet: null }
    mocks.keyringPending = false
    mocks.logins = []
    mocks.loginsReady = true
  })

  it("is set up for the site: fixed website, service as the name, 2FA field open", () => {
    render(() => <LoginSecretCard card={card()} />)
    expect(screen.getByText("Save your Paramount+ login")).toBeTruthy()
    // The website is fixed text, not a field the person could retarget.
    expect(screen.queryByLabelText("Website")).toBeNull()
    expect(screen.getByTestId("add-login-locked-site").textContent).toBe(
      "paramountplus.com"
    )
    expect(
      screen.getByText("Only used on paramountplus.com, www.paramountplus.com")
    ).toBeTruthy()
    expect(
      (screen.getByLabelText("Name (optional)") as HTMLInputElement).value
    ).toBe("Paramount+")
    expect(screen.getByLabelText("Two-factor setup key")).toBeTruthy()
    // Nothing secret is prefilled: those fields are the person's to type.
    expect(
      (screen.getByLabelText("Username or email") as HTMLInputElement).value
    ).toBe("")
    expect((screen.getByLabelText("Password") as HTMLInputElement).value).toBe(
      ""
    )
    expect(mocks.report).not.toHaveBeenCalled()
  })

  it("keeps the 2FA field folded away when the site does not use codes", () => {
    render(() => <LoginSecretCard card={card({ totp: false })} />)
    expect(screen.queryByLabelText("Two-factor setup key")).toBeNull()
  })

  it("saves to the vault and tells the agent only the login's name and site", async () => {
    render(() => <LoginSecretCard card={card()} />)
    fill({
      "Username or email": USERNAME,
      Password: PASSWORD,
      "Two-factor setup key": TOTP,
      "Vault passphrase": PASSPHRASE,
    })
    save()
    await waitFor(() => {
      flush()
      expect(screen.getByRole("status").textContent).toContain(
        "PARAMOUNTPLUS_COM_LOGIN"
      )
    })
    // The values went to the vault call, and only there.
    expect(mocks.putLogin).toHaveBeenCalledWith({
      passphrase: PASSPHRASE,
      name: "PARAMOUNTPLUS_COM_LOGIN",
      username: USERNAME,
      password: PASSWORD,
      totpSeed: "JBSWY3DPEHPK3PXP",
      domains: ["paramountplus.com", "www.paramountplus.com"],
      description: "Paramount+",
    })
    expect(mocks.report).toHaveBeenCalledTimes(1)
    expect(mocks.report).toHaveBeenCalledWith("saved", undefined, {
      host: "paramountplus.com",
      login: "PARAMOUNTPLUS_COM_LOGIN",
      binding: "bind-1",
    })
    const reported = JSON.stringify(mocks.report.mock.calls)
    for (const secret of [USERNAME, PASSWORD, "JBSWY3DP", PASSPHRASE]) {
      expect(reported).not.toContain(secret)
    }
    // The form is gone; nothing typed stays on screen.
    expect(screen.queryByLabelText("Password")).toBeNull()
    expect(document.body.textContent).not.toContain(USERNAME)
  })

  it("gives a second account its own name instead of overwriting the first", async () => {
    mocks.logins = [
      { name: "PARAMOUNTPLUS_COM_LOGIN", domains: ["paramountplus.com"] },
    ]
    render(() => <LoginSecretCard card={card()} />)
    expect(
      screen.getByText(/you already have a login for this site/i)
    ).toBeTruthy()
    fill({
      "Username or email": USERNAME,
      Password: PASSWORD,
      "Vault passphrase": PASSPHRASE,
    })
    save()
    await waitFor(() => expect(mocks.report).toHaveBeenCalledTimes(1))
    expect(mocks.putLogin.mock.calls[0][0].name).toBe(
      "PARAMOUNTPLUS_COM_LOGIN_2"
    )
    expect(mocks.report.mock.calls[0][2].login).toBe(
      "PARAMOUNTPLUS_COM_LOGIN_2"
    )
  })

  it("reports every account saved from the card, not only the first", async () => {
    render(() => <LoginSecretCard card={card()} />)
    // A card that latched after its first report would drop the second.
    expect(mocks.outcomeOptions?.repeatable).toBe(true)
    fill({
      "Username or email": USERNAME,
      Password: PASSWORD,
      "Vault passphrase": PASSPHRASE,
    })
    save()
    await waitFor(() => expect(mocks.report).toHaveBeenCalledTimes(1))
    // The logins list has NOT caught up with the first save (a refetch still
    // in flight): the card must not derive the first account's name again,
    // which would overwrite it.
    expect(mocks.logins).toEqual([])
    fireEvent.click(
      screen.getByRole("button", { name: "Save another account" })
    )
    flush()
    fill({
      "Username or email": "second-" + USERNAME,
      Password: PASSWORD + "-2",
      "Vault passphrase": PASSPHRASE,
    })
    save()
    await waitFor(() => expect(mocks.report).toHaveBeenCalledTimes(2))
    expect(mocks.report.mock.calls.map((call) => call[2].login)).toEqual([
      "PARAMOUNTPLUS_COM_LOGIN",
      "PARAMOUNTPLUS_COM_LOGIN_2",
    ])
    expect(mocks.putLogin.mock.calls.map((call) => call[0].name)).toEqual([
      "PARAMOUNTPLUS_COM_LOGIN",
      "PARAMOUNTPLUS_COM_LOGIN_2",
    ])
    const reported = JSON.stringify(mocks.report.mock.calls)
    for (const secret of [USERNAME, PASSWORD, PASSPHRASE]) {
      expect(reported).not.toContain(secret)
    }
  })

  it("refuses to save before the saved logins have loaded, so it cannot reuse a taken name", () => {
    // Until the list loads, a name derived from the site could be one already
    // in the vault, and saving under it would overwrite that login.
    mocks.loginsReady = false
    render(() => <LoginSecretCard card={card()} />)
    fill({
      "Username or email": USERNAME,
      Password: PASSWORD,
      "Vault passphrase": PASSPHRASE,
    })
    save()
    flush()
    expect(mocks.putLogin).not.toHaveBeenCalled()
    expect(mocks.report).not.toHaveBeenCalled()
    expect(screen.getByTestId("add-login-error").textContent).toContain(
      "Couldn't check your saved logins yet"
    )
  })

  it("reports nothing and keeps the person's input when the save fails", async () => {
    mocks.putLogin.mockRejectedValue(new Error("vault said no"))
    render(() => <LoginSecretCard card={card()} />)
    fill({
      "Username or email": USERNAME,
      Password: PASSWORD,
      "Vault passphrase": PASSPHRASE,
    })
    save()
    await waitFor(() => {
      flush()
      expect(screen.getByTestId("add-login-error")).toBeTruthy()
    })
    expect(mocks.report).not.toHaveBeenCalled()
    expect(
      (screen.getByLabelText("Username or email") as HTMLInputElement).value
    ).toBe(USERNAME)
    // The passphrase is cleared after a failed attempt.
    expect(
      (screen.getByLabelText("Vault passphrase") as HTMLInputElement).value
    ).toBe("")
  })

  it("sends a person without a vault to set one up instead of drawing the form", () => {
    mocks.keyring = { configured: false }
    render(() => <LoginSecretCard card={card()} />)
    expect(screen.queryByLabelText("Password")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: /set up your vault/i }))
    expect(mocks.requestSettings).toHaveBeenCalledWith("secrets")
  })

  it("rejects untrusted metadata the backend would never send", () => {
    for (const bad of [
      { service: "<b>Bank</b>" },
      { service: "" },
      { host: "evil.example/login" },
      { host: "localhost" },
      { host: "xn--" },
      { binding: "" },
    ]) {
      expect(
        LoginSecretCardSchema.safeParse({
          kind: "login_secret_card",
          service: "Paramount+",
          host: "paramountplus.com",
          binding: "b",
          ...bad,
        }).success
      ).toBe(false)
    }
  })
})
