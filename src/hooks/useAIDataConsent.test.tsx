/// <reference lib="dom" />
import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, Suspense } from "solid-js"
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

function renderConsent() {
  const fallback = vi.fn(() => <span>Loading shell</span>)
  const Shell = () => {
    const consent = useAIDataConsent()
    return (
      <div>
        <span data-testid="accepted">{String(consent.hasAccepted())}</span>
        <span data-testid="loading">{String(consent.isLoading())}</span>
        <textarea aria-label="Composer" />
      </div>
    )
  }
  const view = render(() => (
    <QueryClientProvider client={client}>
      <AIDataConsentProvider>
        <Suspense fallback={fallback()}>
          <Shell />
        </Suspense>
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

  it.each(["empty", "error"])(
    "adopts authoritative %s consent instead of retaining acceptance",
    async (outcome) => {
      client.setQueryData(queryKey(), accepted, { updatedAt: 1 })
      let finish!: () => void
      mocks.fetch.mockImplementation(
        () =>
          new Promise((resolve, reject) => {
            finish = () =>
              outcome === "empty"
                ? resolve({ acknowledgements: [] })
                : reject(new Error("offline"))
          })
      )
      const view = renderConsent()
      await waitFor(() => expect(mocks.fetch).toHaveBeenCalledOnce())
      expect(view.getByTestId("accepted").textContent).toBe("true")
      finish()
      await waitFor(() =>
        expect(view.getByTestId("accepted").textContent).toBe("false")
      )
      expect(view.getByTestId("loading").textContent).toBe("false")
    }
  )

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
