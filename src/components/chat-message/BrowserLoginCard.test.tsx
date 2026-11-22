/// <reference lib="dom" />
import { flush } from "solid-js"
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  unlock: vi.fn(),
  report: vi.fn(),
  keyring: { configured: true },
  requestSettings: vi.fn(),
}))

vi.mock("@/api/secrets", () => ({ unlockSecrets: mocks.unlock }))
vi.mock("@/hooks/useSecrets", () => ({
  useInvalidateSecrets: () => () => {},
  useSecretsKeyring: () => ({ isSuccess: true, data: mocks.keyring }),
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

  it("ignores results that are not browser_login envelopes", () => {
    expect(parseBrowserLoginResult({ kind: "browser_action_proposal" })).toBe(
      null
    )
  })
})
