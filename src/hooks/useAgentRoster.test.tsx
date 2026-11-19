import { renderHook, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import type { JSX } from "@solidjs/web"
import { createSignal } from "solid-js"
import { afterEach, expect, it, vi } from "vitest"
import type { AgentRosterCard, AgentRosterUpdate } from "@/api/agentRosters"
import { CHAT_AGENTS_QUERY_KEY } from "@/hooks/useChatAgents"

const [uid, setUid] = createSignal<string | undefined>("u1")
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => (uid() ? { uid: uid() } : null) }),
}))
import { latestUpdatedCard, useAdoptRosterUpdate } from "./useAgentRoster"

afterEach(() => {
  vi.restoreAllMocks()
  setUid("u1")
})

const cardFor = (rosterId: string, revision: number): AgentRosterCard => ({
  kind: "agent_roster",
  version: 1,
  rosterId,
  title: "Your team",
  source: "chat",
  revision,
  agents: [
    {
      id: "aaaa0001",
      name: `Scout ${revision}`,
      role: "Finds things",
      description: "Finds things for you.",
      why: "You asked.",
      welcome: "Hi.",
      avatar: { body: 0, tint: 0, eyewear: 0, headwear: 0, extra: 0 },
    },
  ],
})
const update = (
  rosterId: string,
  revision: number,
  created: string[] = []
): AgentRosterUpdate => ({
  card: cardFor(rosterId, revision),
  changes: [],
  created,
  failed: [],
})
const rosterId = (n: number) => "ros_" + n.toString(16).padStart(32, "0")

function setup() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const invalidated = vi.spyOn(client, "invalidateQueries")
  const wrapper = (props: { children: JSX.Element }) => (
    <QueryClientProvider client={client}>{props.children}</QueryClientProvider>
  )
  const { result: adopt } = renderHook(() => useAdoptRosterUpdate(), {
    wrapper,
  })
  const rosterRefreshes = (id: string, account: string) =>
    invalidated.mock.calls.filter(
      ([filters]) =>
        JSON.stringify(filters?.queryKey) ===
        JSON.stringify(["agentRoster", id, account])
    ).length
  return { client, adopt, rosterRefreshes }
}

it("draws an update before the account is known and refreshes it once it is", async () => {
  setUid(undefined)
  const { adopt, rosterRefreshes } = setup()
  const id = rosterId(1)
  await adopt(update(id, 2, ["Scout"]))
  expect(latestUpdatedCard(id)?.revision).toBe(2)
  expect(rosterRefreshes(id, "u1")).toBe(0)
  setUid("u1")
  await waitFor(() => expect(rosterRefreshes(id, "u1")).toBe(1))
})

it("refreshes a replayed update once, and not at all for a revision the server state has", async () => {
  const { client, adopt, rosterRefreshes } = setup()
  const id = rosterId(2)
  await adopt(update(id, 2, ["Scout"]))
  await adopt(update(id, 2, ["Scout"]))
  expect(rosterRefreshes(id, "u1")).toBe(1)

  const known = rosterId(3)
  client.setQueryData(["agentRoster", known, "u1"], {
    rosterId: known,
    card: cardFor(known, 3),
    revision: 3,
  })
  await adopt(update(known, 2))
  expect(rosterRefreshes(known, "u1")).toBe(0)
  // An older revision never replaces the newest one seen.
  await adopt(update(id, 1))
  expect(latestUpdatedCard(id)?.revision).toBe(2)
})

it("knows a revision from the server state's own revision when it kept no card", async () => {
  const { client, adopt, rosterRefreshes } = setup()
  const id = rosterId(9)
  client.setQueryData(["agentRoster", id, "u1"], { rosterId: id, revision: 3 })
  await adopt(update(id, 3))
  expect(rosterRefreshes(id, "u1")).toBe(0)
  // A newer revision than the state has is still read again.
  await adopt(update(id, 4))
  expect(rosterRefreshes(id, "u1")).toBe(1)
})

it("keeps the newest card for recent rosters only", async () => {
  const { adopt } = setup()
  const ids = Array.from({ length: 40 }, (_, i) => rosterId(100 + i))
  for (const id of ids) await adopt(update(id, 2))
  const kept = ids.filter((id) => latestUpdatedCard(id))
  expect(latestUpdatedCard(ids[0])).toBeUndefined()
  expect(latestUpdatedCard(ids.at(-1)!)?.revision).toBe(2)
  expect(kept.length).toBeGreaterThan(0)
  expect(kept.length).toBeLessThan(ids.length)
})

it("retries a refresh whose refetch failed when the update is replayed", async () => {
  const { client, adopt, rosterRefreshes } = setup()
  const id = rosterId(4)
  const invalidate = vi.mocked(client.invalidateQueries)
  invalidate.mockRejectedValueOnce(new Error("refetch failed"))
  await adopt(update(id, 2))
  await waitFor(() => expect(rosterRefreshes(id, "u1")).toBe(1))
  // Let the failure settle, then replay: the refresh runs again and succeeds.
  await Promise.resolve()
  await adopt(update(id, 2))
  await waitFor(() => expect(rosterRefreshes(id, "u1")).toBe(2))
  // Refreshed now: another replay refetches nothing.
  await adopt(update(id, 2))
  await Promise.resolve()
  expect(rosterRefreshes(id, "u1")).toBe(2)
})

it("retries a refresh whose agent-list refetch failed when the update is replayed", async () => {
  const { client, adopt, rosterRefreshes } = setup()
  const id = rosterId(5)
  const callThrough = QueryClient.prototype.invalidateQueries.bind(client)
  let agentListFails = true
  vi.mocked(client.invalidateQueries).mockImplementation((filters, options) => {
    if (agentListFails && filters?.queryKey?.[0] === CHAT_AGENTS_QUERY_KEY) {
      agentListFails = false
      return Promise.reject(new Error("agent list refetch failed"))
    }
    return callThrough(filters, options)
  })
  // The roster refetch succeeds but the agent list does not.
  await adopt(update(id, 2, ["Scout"]))
  expect(agentListFails).toBe(false)
  expect(rosterRefreshes(id, "u1")).toBe(1)
  // Once the failed refresh is forgotten, replaying the update refreshes
  // again, this time in full. A replay before then refetches nothing.
  await waitFor(async () => {
    await adopt(update(id, 2, ["Scout"]))
    expect(rosterRefreshes(id, "u1")).toBe(2)
  })
  // Refreshed now: another replay refetches nothing.
  await adopt(update(id, 2, ["Scout"]))
  await Promise.resolve()
  expect(rosterRefreshes(id, "u1")).toBe(2)
})
