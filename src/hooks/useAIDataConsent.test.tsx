/// <reference lib="dom" />
import { cleanup, fireEvent, render, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createEffect, createSignal, Loading } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  AI_DATA_CONSENT_VERSION,
  aiDataConsentAcknowledgementKey,
} from "@/api/aiDataConsent"
import {
  AI_DATA_CONSENT_QUERY_KEY,
  AIDataConsentProvider,
  useAIDataConsent,
} from "./useAIDataConsent"

const mocks = vi.hoisted(() => ({
  user: () => ({ uid: "user-1" }),
  fetch: vi.fn(),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => mocks.user() }),
}))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: mocks.fetch,
}))
vi.mock("@/components/AIDataConsentDialog", () => ({ default: () => null }))

const accepted = {
  accepted: true,
  version: AI_DATA_CONSENT_VERSION,
  acceptedAt: "2026-09-25T00:00:00Z",
}
const acceptedResponse = {
  acknowledgements: [{ acknowledgementKey: aiDataConsentAcknowledgementKey() }],
}
const queryKey = (uid = "user-1") => [
  AI_DATA_CONSENT_QUERY_KEY,
  AI_DATA_CONSENT_VERSION,
  uid,
]
let client: QueryClient

beforeEach(() => {
  mocks.user = () => ({ uid: "user-1" })
  mocks.fetch.mockReset()
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
})
afterEach(() => {
  cleanup()
  client.clear()
})

function renderConsent(passiveStartup = false) {
  const fallback = vi.fn(() => <span>Loading shell</span>)
  const Shell = () => {
    const consent = useAIDataConsent()
    const [done, setDone] = createSignal(false)
    createEffect(
      () =>
        passiveStartup &&
        !consent.isLoading() &&
        !consent.hasAccepted() &&
        !consent.isPromptOpen(),
      (shouldPrompt) => {
        if (shouldPrompt)
          void consent.ensureAIDataConsent("post_tos", { passive: true })
      }
    )
    return (
      <div>
        <span data-testid="done">{String(done())}</span>
        <button
          onClick={async () => {
            await consent.ensureAIDataConsent("post_tos", { passive: true })
            setDone(true)
          }}
        >
          Check consent
        </button>
        <span data-testid="prompt">{String(consent.isPromptOpen())}</span>
        <span data-testid="accepted">{String(consent.hasAccepted())}</span>
        <span data-testid="loading">{String(consent.isLoading())}</span>
        <textarea aria-label="Composer" />
      </div>
    )
  }
  const view = render(() => (
    <QueryClientProvider client={client}>
      <AIDataConsentProvider>
        <Loading fallback={fallback()}>
          <Shell />
        </Loading>
      </AIDataConsentProvider>
    </QueryClientProvider>
  ))
  return { ...view, fallback }
}

describe("consent shell stability", () => {
  it("keeps focus when a stale cached consent refresh finishes after launch", async () => {
    client.setQueryData(queryKey(), accepted, { updatedAt: 1 })
    let resolveFetch!: (response: typeof acceptedResponse) => void
    mocks.fetch.mockImplementation(
      () => new Promise((resolve) => (resolveFetch = resolve))
    )
    const view = renderConsent()
    await waitFor(() => expect(mocks.fetch).toHaveBeenCalledOnce())
    expect(view.getByTestId("accepted").textContent).toBe("true")
    const textarea = view.getByRole("textbox")
    textarea.focus()
    view.fallback.mockClear()

    resolveFetch(acceptedResponse)

    await waitFor(() =>
      expect(client.getQueryState(queryKey())?.fetchStatus).toBe("idle")
    )
    expect(view.fallback).not.toHaveBeenCalled()
    expect(view.getByRole("textbox")).toBe(textarea)
    expect(document.activeElement).toBe(textarea)
    expect(view.getByTestId("accepted").textContent).toBe("true")
  })

  it("retains known acceptance when the status refresh fails", async () => {
    client.setQueryData(queryKey(), accepted, { updatedAt: 1 })
    mocks.fetch.mockRejectedValue(new Error("offline"))
    const view = renderConsent()
    await waitFor(
      () => expect(client.getQueryState(queryKey())?.fetchStatus).toBe("idle"),
      { timeout: 3000 }
    )
    expect(view.getByTestId("accepted").textContent).toBe("true")
    fireEvent.click(view.getByRole("button", { name: "Check consent" }))
    expect(view.getByTestId("prompt").textContent).toBe("false")
  })

  it("does not prompt or grant consent when the status cannot be checked", async () => {
    mocks.fetch.mockRejectedValue(new Error("offline"))
    const view = renderConsent()
    fireEvent.click(view.getByRole("button", { name: "Check consent" }))
    await waitFor(
      () => expect(client.getQueryState(queryKey())?.fetchStatus).toBe("idle"),
      { timeout: 3000 }
    )
    await waitFor(
      () => expect(view.getByTestId("done").textContent).toBe("true"),
      { timeout: 3000 }
    )
    expect(view.getByTestId("accepted").textContent).toBe("false")
    expect(view.getByTestId("prompt").textContent).toBe("false")
  })

  it("settles a failed passive startup check without repeatedly refetching", async () => {
    vi.useFakeTimers()
    try {
      mocks.fetch.mockRejectedValue(new Error("offline"))
      const view = renderConsent(true)
      await vi.advanceTimersByTimeAsync(60_000)
      expect(mocks.fetch.mock.calls.length).toBeGreaterThanOrEqual(4)
      expect(client.getQueryState(queryKey())?.fetchStatus).toBe("idle")
      const count = mocks.fetch.mock.calls.length
      await vi.advanceTimersByTimeAsync(60_000)
      expect(mocks.fetch).toHaveBeenCalledTimes(count)
      expect(view.getByTestId("prompt").textContent).toBe("false")
      expect(view.getByTestId("accepted").textContent).toBe("false")
    } finally {
      vi.useRealTimers()
    }
  })

  it("prompts for a successful response without consent", async () => {
    mocks.fetch.mockResolvedValue({ acknowledgements: [] })
    const view = renderConsent()
    fireEvent.click(view.getByRole("button", { name: "Check consent" }))
    await waitFor(() =>
      expect(view.getByTestId("prompt").textContent).toBe("true")
    )
    expect(view.getByTestId("accepted").textContent).toBe("false")
  })

  it("clears the previous account's consent while the new account is pending", async () => {
    const [user, setUser] = createSignal({ uid: "user-1" })
    mocks.user = user
    client.setQueryData(queryKey(), accepted)
    mocks.fetch.mockImplementation(() => new Promise(() => {}))
    const view = renderConsent()
    expect(view.getByTestId("accepted").textContent).toBe("true")
    setUser({ uid: "user-2" })
    await waitFor(() =>
      expect(view.getByTestId("accepted").textContent).toBe("false")
    )
    expect(view.getByTestId("loading").textContent).toBe("true")
  })
})
