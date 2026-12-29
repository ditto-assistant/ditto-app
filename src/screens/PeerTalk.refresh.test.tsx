/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { flush } from "solid-js"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import PeerTalk from "./PeerTalk"

const mocks = vi.hoisted(() => ({
  fetch: vi.fn<(url: string) => Promise<unknown>>(),
}))
vi.mock("@/lib/fetchDittoAPI", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/fetchDittoAPI")>()),
  fetchDittoAPIOrThrow: (url: unknown) =>
    mocks.fetch(String(typeof url === "function" ? url("me") : url)),
}))
vi.mock("@solidjs/router", () => ({
  useParams: () => ({ handle: "@avery" }),
  useNavigate: () => vi.fn(),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "me" }) }),
}))
vi.mock("@/hooks/useUserAvatar", () => ({ useUserAvatar: () => () => null }))
vi.mock("@/hooks/useAgentPublish", () => ({ useAgentPublish: vi.fn() }))
vi.mock("@/components/chat-message/ChatMessage", () => ({
  default: () => null,
}))

const free = { fee_credits: 0, fee_usd: "", fee_label: "Free" }
const answer = (ownerAccount: boolean) => ({
  agent: {
    handle: "@avery",
    username: "avery",
    address: "agent_main",
    name: "Travel agent",
    description: "",
    shared_note: "",
    own: false,
    price: { ...free, via: "public" },
    turn_deposit: free,
    owner_account_answers: ownerAccount,
  },
})

let client: QueryClient
beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  )
  client = new QueryClient()
})
afterEach(() => {
  cleanup()
  client.clear()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const tick = async (ms: number) => {
  await vi.advanceTimersByTimeAsync(ms)
  flush()
}

it("takes typing during a slow refresh and shows what the refresh says", async () => {
  const refresh = Promise.withResolvers<unknown>()
  let asked = 0
  mocks.fetch.mockImplementation((url) => {
    if (url.includes("/messages")) return Promise.resolve({ messages: [] })
    asked += 1
    return asked === 1 ? Promise.resolve(answer(false)) : refresh.promise
  })
  render(() => (
    <QueryClientProvider client={client}>
      <PeerTalk />
    </QueryClientProvider>
  ))
  await tick(50)
  await tick(50)
  const send = () => screen.getByRole("button", { name: "Send message" })
  expect(send()).toBeDisabled()
  expect(screen.queryByTestId("owner-account-notice")).toBeNull()

  await tick(60_000)
  expect(asked).toBe(2)
  fireEvent.input(screen.getByPlaceholderText("Write a message"), {
    target: { value: "hello" },
  })
  flush()
  expect(send()).toBeEnabled()
  expect(screen.getByRole("heading", { name: "Travel agent" })).toBeTruthy()

  refresh.resolve(answer(true))
  await tick(50)
  expect(screen.getByTestId("owner-account-notice")).toBeTruthy()
  expect(send()).toBeEnabled()
})

it("shows the note for a saved answer from before the field", async () => {
  mocks.fetch.mockImplementation((url) =>
    url.includes("/messages")
      ? Promise.resolve({ messages: [] })
      : new Promise(() => {})
  )
  const { owner_account_answers: _, ...saved } = answer(true).agent
  client.setQueryData(["peer-talk", "avery", "agent_main", "agent", "me"], {
    agent: saved,
  })
  render(() => (
    <QueryClientProvider client={client}>
      <PeerTalk />
    </QueryClientProvider>
  ))
  await tick(50)
  expect(screen.getByTestId("owner-account-notice")).toBeTruthy()
})
