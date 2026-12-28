/// <reference lib="dom" />
import { flush } from "solid-js"
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  unlock: vi.fn(),
  forPage: vi.fn(),
  report: vi.fn(),
  keyring: { configured: true } as
    | {
        configured: boolean
        hasPassphrase?: boolean
        wallet?: {
          mode: "wallet_challenge" | "ed25519_hkdf"
          address: string
          publicKey: string
          cryptoType: "sr25519" | "ed25519"
        }
      }
    | undefined,
  keyringError: false,
  keyringRefetch: vi.fn(),
  grants: [] as unknown[],
  requestSettings: vi.fn(),
}))

vi.mock("@/api/secrets", () => ({
  unlockSecrets: mocks.unlock,
  listBrowserLoginsForPage: mocks.forPage,
}))
vi.mock("@/hooks/useSecrets", () => ({
  useInvalidateSecrets: () => () => {},
  useSecretsKeyring: () => ({
    isSuccess: mocks.keyring !== undefined,
    isError: mocks.keyringError,
    data: mocks.keyring,
    refetch: mocks.keyringRefetch,
  }),
  useSecretGrants: () => ({ isSuccess: true, data: { grants: mocks.grants } }),
  usePutBrowserLogin: () => ({ isPending: false, mutate: vi.fn() }),
}))
vi.mock("@/lib/queryData", () => ({
  queryData: (q: { data: unknown }) => q.data,
}))
vi.mock("@/hooks/useHomeScreen", () => ({
  requestSettings: mocks.requestSettings,
}))
vi.mock("./cardOutcome", () => ({ useCardOutcome: () => mocks.report }))
vi.mock("@/lib/bittensorVault", async () => {
  const actual = await vi.importActual<typeof import("@/lib/bittensorVault")>(
    "@/lib/bittensorVault"
  )
  return {
    ...actual,
    connectMatchingBrowserWallet: vi.fn().mockResolvedValue({
      address: "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY",
      name: "Crucible",
      source: "crucible-wallet",
      cryptoType: "sr25519",
    }),
    signVaultUnlockWithBrowserWallet: vi.fn().mockResolvedValue({
      challengeId: "ch-browser-login-1",
      signature: `0x${"bb".repeat(64)}`,
    }),
  }
})
vi.mock("./BrowserSessionCard", () => ({
  BrowserSessionCard: () => <div data-testid="live-view" />,
}))

import { withoutUrlCanParse } from "@/test/withoutUrlCanParse"
import { BrowserLoginCard } from "./BrowserLoginCard"
import { parseBrowserLoginResult } from "./browserLoginCardProtocol"

const renderCard = (raw: Record<string, unknown>) => {
  const result = parseBrowserLoginResult(raw)
  if (!result) throw new Error("result did not parse")
  const client = new QueryClient()
  return render(() => (
    <QueryClientProvider client={client}>
      <BrowserLoginCard result={result} raw={raw} />
    </QueryClientProvider>
  ))
}

const session = {
  id: "user-browser",
  viewUrl: "/api/v5/browser/sessions/user-browser/view/",
  page: { title: "Sign in", url: "https://example.com/login" },
}

describe("BrowserLoginCard", () => {
  beforeEach(() => {
    mocks.unlock.mockReset()
    mocks.forPage.mockReset()
    mocks.forPage.mockResolvedValue({
      ok: { logins: [{ name: "EXAMPLE_LOGIN", scope: "work" }] },
    })
    mocks.grants = []
    mocks.keyringError = false
    mocks.report.mockReset()
    mocks.requestSettings.mockReset()
    mocks.keyring = { configured: true }
  })

  it("binds the site and limits access when unlocking the named login for this chat and resumes the agent", async () => {
    mocks.unlock.mockResolvedValue({ ok: { id: "g1" } })
    renderCard({
      ...session,
      kind: "browser_login_unlock",
      status: "unlock_required",
      host: "example.com",
      login: "EXAMPLE_LOGIN",
      scope: "work",
      sessionKind: "browser_site",
      sessionId: "example.com|" + "a".repeat(64),
    })
    fireEvent.input(screen.getByLabelText("Vault passphrase"), {
      target: { value: "pass phrase" },
    })
    flush()
    fireEvent.click(screen.getByRole("button", { name: /unlock/i }))
    await waitFor(() =>
      expect(mocks.report).toHaveBeenCalledWith(
        "approved",
        "Unlocked EXAMPLE_LOGIN"
      )
    )
    expect(mocks.forPage).toHaveBeenCalledWith("https://example.com")
    expect(mocks.unlock).toHaveBeenCalledWith({
      sessionKind: "browser_site",
      sessionId: "example.com|" + "a".repeat(64),
      passphrase: "pass phrase",
      scope: "work",
      ttlSeconds: 14400,
      names: ["EXAMPLE_LOGIN"],
    })
    expect(screen.getByTestId("live-view")).toBeTruthy()
  })

  it("rejects a grant for another site", async () => {
    mocks.unlock.mockResolvedValue({ ok: { id: "g1" } })
    renderCard({
      ...session,
      kind: "browser_login_unlock",
      status: "unlock_required",
      host: "example.com",
      login: "EXAMPLE_LOGIN",
      scope: "work",
      sessionKind: "browser_site",
      sessionId: "other.com|" + "a".repeat(64),
    })
    fireEvent.input(screen.getByLabelText("Vault passphrase"), {
      target: { value: "pass phrase" },
    })
    flush()
    fireEvent.click(screen.getByRole("button", { name: /unlock/i }))
    await Promise.resolve()
    expect(mocks.forPage).not.toHaveBeenCalled()
    expect(mocks.unlock).not.toHaveBeenCalled()
  })

  it("checks the site on a browser without URL.canParse", async () => {
    await withoutUrlCanParse(async () => {
      mocks.unlock.mockResolvedValue({ ok: { id: "g1" } })
      const show = (url: string) => {
        const card = renderCard({
          ...session,
          page: { title: "Sign in", url },
          kind: "browser_login_unlock",
          status: "unlock_required",
          host: "example.com",
          login: "EXAMPLE_LOGIN",
          scope: "work",
          sessionKind: "browser_site",
          sessionId: "example.com|" + "a".repeat(64),
        })
        fireEvent.input(screen.getByLabelText("Vault passphrase"), {
          target: { value: "pass phrase" },
        })
        flush()
        fireEvent.click(screen.getByRole("button", { name: /unlock/i }))
        return card
      }

      const refused = show("not a url")
      // The passphrase is cleared once the card has refused the address.
      await waitFor(() =>
        expect(screen.getByLabelText("Vault passphrase")).toHaveValue("")
      )
      expect(mocks.forPage).not.toHaveBeenCalled()
      expect(mocks.unlock).not.toHaveBeenCalled()
      refused.unmount()

      show("https://example.com/login")
      await waitFor(() =>
        expect(mocks.report).toHaveBeenCalledWith(
          "approved",
          "Unlocked EXAMPLE_LOGIN"
        )
      )
      expect(mocks.forPage).toHaveBeenCalledWith("https://example.com")
    })
  })

  it("unlocks only the named login for this chat and resumes the agent", async () => {
    mocks.unlock.mockResolvedValue({ ok: { id: "g1" } })
    renderCard({
      ...session,
      kind: "browser_login_unlock",
      status: "unlock_required",
      host: "example.com",
      login: "EXAMPLE_LOGIN",
      scope: "work",
      sessionKind: "chat_thread",
      sessionId: "thread-1",
    })
    fireEvent.input(screen.getByLabelText("Vault passphrase"), {
      target: { value: "pass phrase" },
    })
    flush()
    fireEvent.click(screen.getByRole("button", { name: /unlock/i }))
    await waitFor(() =>
      expect(mocks.report).toHaveBeenCalledWith(
        "approved",
        "Unlocked EXAMPLE_LOGIN"
      )
    )
    expect(mocks.unlock).toHaveBeenCalledWith({
      sessionKind: "chat_thread",
      sessionId: "thread-1",
      passphrase: "pass phrase",
      scope: "work",
      names: ["EXAMPLE_LOGIN"],
    })
    expect(screen.getByTestId("live-view")).toBeTruthy()
  })

  it("does not resume the agent when the unlock fails", async () => {
    mocks.unlock.mockResolvedValue({ err: new Error("wrong passphrase") })
    renderCard({
      ...session,
      kind: "browser_login_unlock",
      status: "unlock_required",
      host: "example.com",
      login: "EXAMPLE_LOGIN",
      scope: "work",
      sessionId: "thread-1",
    })
    fireEvent.input(screen.getByLabelText("Vault passphrase"), {
      target: { value: "nope" },
    })
    flush()
    fireEvent.click(screen.getByRole("button", { name: /unlock/i }))
    await waitFor(() => expect(mocks.unlock).toHaveBeenCalled())
    expect(mocks.report).not.toHaveBeenCalled()
  })

  it("offers to save a login for the host when none exists", () => {
    renderCard({
      ...session,
      kind: "browser_login",
      status: "no_saved_login",
      host: "example.com",
    })
    expect(
      screen.getByRole("button", { name: /save a login for example\.com/i })
    ).toBeTruthy()
    expect(screen.getByTestId("live-view")).toBeTruthy()
  })

  it("sends a user without a vault to set one up", () => {
    mocks.keyring = { configured: false }
    renderCard({
      ...session,
      kind: "browser_login",
      status: "no_saved_login",
      host: "example.com",
    })
    fireEvent.click(screen.getByRole("button", { name: /set up your vault/i }))
    expect(mocks.requestSettings).toHaveBeenCalledWith("secrets")
  })

  const unlockResult = {
    ...session,
    kind: "browser_login_unlock",
    status: "unlock_required",
    host: "example.com",
    login: "EXAMPLE_LOGIN",
    scope: "work",
    sessionKind: "chat_thread",
    sessionId: "thread-1",
  }

  it("never unlocks a login the vault does not offer for this page", async () => {
    mocks.forPage.mockResolvedValue({
      ok: { logins: [{ name: "OTHER_LOGIN", scope: "work" }] },
    })
    renderCard(unlockResult)
    fireEvent.input(screen.getByLabelText("Vault passphrase"), {
      target: { value: "pass phrase" },
    })
    flush()
    fireEvent.click(screen.getByRole("button", { name: /unlock/i }))
    await waitFor(() =>
      expect(mocks.forPage).toHaveBeenCalledWith("https://example.com/login")
    )
    // On a mismatch the card clears the passphrase and returns to idle.
    await waitFor(() =>
      expect(
        (screen.getByLabelText("Vault passphrase") as HTMLInputElement).value
      ).toBe("")
    )
    expect(mocks.unlock).not.toHaveBeenCalled()
    expect(mocks.report).not.toHaveBeenCalled()
  })

  it("shows a retry message instead of a dead form when fields are missing", () => {
    const { sessionId: _omit, ...withoutSession } = unlockResult
    renderCard(withoutSession)
    expect(screen.queryByLabelText("Vault passphrase")).toBeNull()
    expect(screen.getByText(/ask ditto to try again/i)).toBeTruthy()
  })

  it("reads an existing grant so a remounted card is already unlocked", () => {
    mocks.grants = [
      {
        id: "g1",
        sessionKind: "chat_thread",
        sessionId: "thread-1",
        scope: "work",
        grantedAt: "2026-11-22T00:00:00Z",
        expiresAt: "2999-01-01T00:00:00Z",
        names: ["EXAMPLE_LOGIN"],
        sealed: false,
      },
    ]
    renderCard(unlockResult)
    expect(screen.queryByLabelText("Vault passphrase")).toBeNull()
    expect(screen.getByText(/unlocked for this chat/i)).toBeTruthy()
  })

  it("asks again when the only grant is sealed", () => {
    mocks.grants = [
      {
        id: "g3",
        sessionKind: "chat_thread",
        sessionId: "thread-1",
        scope: "work",
        grantedAt: "2026-11-22T00:00:00Z",
        expiresAt: "2999-01-01T00:00:00Z",
        names: ["EXAMPLE_LOGIN"],
        sealed: true,
      },
    ]
    renderCard(unlockResult)
    expect(screen.getByLabelText("Vault passphrase")).toBeTruthy()
  })

  it("does not treat a grant for another scope as this login's unlock", () => {
    mocks.grants = [
      {
        id: "g2",
        sessionKind: "chat_thread",
        sessionId: "thread-1",
        scope: "personal",
        grantedAt: "2026-11-22T00:00:00Z",
        expiresAt: "2999-01-01T00:00:00Z",
        names: ["EXAMPLE_LOGIN"],
        sealed: false,
      },
    ]
    renderCard(unlockResult)
    expect(screen.getByLabelText("Vault passphrase")).toBeTruthy()
  })

  it("offers vault settings when the keyring cannot be read", () => {
    mocks.keyring = undefined
    mocks.keyringError = true
    renderCard({
      ...session,
      kind: "browser_login",
      status: "no_saved_login",
      host: "example.com",
    })
    fireEvent.click(
      screen.getByRole("button", { name: /open vault settings/i })
    )
    expect(mocks.requestSettings).toHaveBeenCalledWith("secrets")
  })

  it("offers no vault setup while the keyring is still loading", () => {
    mocks.keyring = undefined
    renderCard({
      ...session,
      kind: "browser_login",
      status: "no_saved_login",
      host: "example.com",
    })
    expect(
      screen.queryByRole("button", { name: /set up your vault/i })
    ).toBeNull()
  })

  it("does not point at a live view that is not there", () => {
    renderCard({ kind: "browser_login", status: "unavailable" })
    expect(screen.queryByText(/live view/i)).toBeNull()
    expect(screen.getByText(/regular chat/i)).toBeTruthy()
  })

  it("points at the live view when there is one", () => {
    renderCard({ ...session, kind: "browser_login", status: "unavailable" })
    expect(screen.getByText(/live view below/i)).toBeTruthy()
  })

  it("ignores results that are not browser_login envelopes", () => {
    expect(parseBrowserLoginResult({ kind: "browser_action_proposal" })).toBe(
      null
    )
  })

  it("supports computer_browser unlock payloads with top-level url fallback", async () => {
    mocks.unlock.mockResolvedValue({ ok: { id: "g2" } })
    renderCard({
      kind: "browser_login_unlock",
      status: "unlock_required",
      host: "example.com",
      url: "https://example.com/login",
      login: "EXAMPLE_LOGIN",
      scope: "work",
      sessionKind: "chat_thread",
      sessionId: "thread-2",
    })
    fireEvent.input(screen.getByLabelText("Vault passphrase"), {
      target: { value: "vault-pass" },
    })
    flush()
    fireEvent.click(screen.getByRole("button", { name: /unlock/i }))
    await waitFor(() =>
      expect(mocks.report).toHaveBeenCalledWith(
        "approved",
        "Unlocked EXAMPLE_LOGIN"
      )
    )
  })

  it("unlocks a saved login with TAO wallet proof on a wallet-only vault", async () => {
    mocks.keyring = {
      configured: true,
      hasPassphrase: false,
      wallet: {
        mode: "wallet_challenge",
        address: "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY",
        publicKey: `0x${"11".repeat(32)}`,
        cryptoType: "sr25519",
      },
    }
    mocks.unlock.mockResolvedValue({ ok: { id: "g-wallet" } })
    renderCard({
      ...session,
      kind: "browser_login_unlock",
      status: "unlock_required",
      host: "example.com",
      login: "EXAMPLE_LOGIN",
      scope: "work",
      sessionKind: "chat_thread",
      sessionId: "thread-wallet",
    })
    expect(screen.queryByLabelText("Vault passphrase")).toBeNull()
    fireEvent.click(screen.getByTestId("browser-login-wallet-sign"))
    await waitFor(() =>
      expect(mocks.report).toHaveBeenCalledWith(
        "approved",
        "Unlocked EXAMPLE_LOGIN"
      )
    )
    expect(mocks.unlock).toHaveBeenCalledWith({
      sessionKind: "chat_thread",
      sessionId: "thread-wallet",
      walletProof: {
        challengeId: "ch-browser-login-1",
        signature: `0x${"bb".repeat(64)}`,
      },
      scope: "work",
      names: ["EXAMPLE_LOGIN"],
    })
  })

  it("does not show the passphrase form while the keyring is still loading", () => {
    mocks.keyring = undefined
    mocks.keyringError = false
    renderCard(unlockResult)
    expect(screen.queryByLabelText("Vault passphrase")).toBeNull()
    expect(screen.queryByTestId("browser-login-wallet-sign")).toBeNull()
    expect(screen.getByText(/checking vault/i)).toBeTruthy()
  })

  it("offers a retry control instead of a passphrase form when the keyring query fails", () => {
    mocks.keyring = undefined
    mocks.keyringError = true
    mocks.keyringRefetch.mockClear()
    renderCard(unlockResult)
    expect(screen.queryByLabelText("Vault passphrase")).toBeNull()
    expect(screen.queryByTestId("browser-login-wallet-sign")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: /retry/i }))
    expect(mocks.keyringRefetch).toHaveBeenCalledTimes(1)
  })

  it("guides wallet-only users to set a passphrase instead of opening the passphrase-only login save form", () => {
    mocks.keyring = {
      configured: true,
      hasPassphrase: false,
      wallet: {
        mode: "wallet_challenge",
        address: "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY",
        publicKey: `0x${"11".repeat(32)}`,
        cryptoType: "sr25519",
      },
    }
    mocks.keyringError = false
    mocks.requestSettings.mockClear()
    renderCard({
      ...session,
      kind: "browser_login",
      status: "no_saved_login",
      host: "example.com",
    })
    expect(
      screen.queryByRole("button", { name: /save a login for/i })
    ).toBeNull()
    fireEvent.click(
      screen.getByRole("button", {
        name: /set a passphrase with your recovery kit/i,
      })
    )
    expect(mocks.requestSettings).toHaveBeenCalledWith("secrets")
  })
})
