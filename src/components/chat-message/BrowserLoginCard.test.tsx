/// <reference lib="dom" />
import { flush } from "solid-js"
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  unlock: vi.fn(),
  forPage: vi.fn(),
  report: vi.fn(),
  keyring: { configured: true } as { configured: boolean } | undefined,
  keyringError: false,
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
vi.mock("./BrowserSessionCard", () => ({
  BrowserSessionCard: () => <div data-testid="live-view" />,
}))

import { BrowserLoginCard, parseBrowserLoginResult } from "./BrowserLoginCard"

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

  it.each(["Escape", "Cancel", "Dismiss"])(
    "returns focus to the save-login opener after %s",
    async (dismiss) => {
      renderCard({
        ...session,
        kind: "browser_login",
        status: "no_saved_login",
        host: "example.com",
      })
      const opener = screen.getByRole("button", {
        name: /save a login for example\.com/i,
      })
      Object.defineProperty(opener, "getBoundingClientRect", {
        value: () => ({
          width: 100,
          height: 40,
          top: 0,
          left: 0,
          right: 100,
          bottom: 40,
        }),
      })
      opener.focus()
      fireEvent.click(opener)
      const dialog = await screen.findByRole("dialog", {
        name: "Add a website login",
      })
      const username = screen.getByLabelText("Username")
      username.focus()
      fireEvent.input(username, { target: { value: "unsaved username" } })
      if (dismiss === "Escape") fireEvent.keyDown(dialog, { key: "Escape" })
      else fireEvent.click(screen.getByRole("button", { name: dismiss }))
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
      await waitFor(() => expect(document.activeElement).toBe(opener))
    }
  )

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
})
