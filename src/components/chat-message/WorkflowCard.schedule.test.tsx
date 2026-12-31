import { cleanup, render } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { flush, For, Loading } from "solid-js"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

// DITTO-5082: a scheduled run changes a card that is already on screen, and a
// long chat can hold many cards, so each reads the list only when it is due.

const server = vi.hoisted(() => ({
  automations: [] as Record<string, unknown>[],
  reads: 0,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({ ready: true, kgID: "", alias: "main" }),
}))
vi.mock("@/lib/fetchDittoAPI", async (importOriginal) => {
  const answer = (path: string) => {
    if (path.includes("/automations")) {
      server.reads++
      return { automations: server.automations }
    }
    return {
      recipes: [
        {
          id: "r1",
          userId: "u1",
          name: "Morning plan",
          enabled: true,
          status: "active",
          createdAt: "2026-12-30T12:00:00Z",
          updatedAt: "2026-12-30T12:00:00Z",
          steps: [],
          edges: [],
          inputSchema: [],
        },
      ],
    }
  }
  return {
    ...(await importOriginal<object>()),
    fetchDittoAPI: async (path: string) => ({ ok: answer(path) }),
    fetchDittoAPIOrThrow: async (path: string) => answer(path),
  }
})

import { WorkflowCard } from "./WorkflowCard"
import { WorkflowCardSchema } from "./workflowCardProtocol"

const START = Date.parse("2026-12-31T12:28:00Z")
const RUN_AT = "2026-12-31T12:29:00Z"

const once = {
  id: "a1",
  userId: "u1",
  name: "Morning plan",
  executionMode: "recipe",
  recipeId: "r1",
  triggerType: "once",
  runAt: RUN_AT,
  nextRunAt: RUN_AT as string | null,
  lastRunAt: null as string | null,
  enabled: true,
  status: "active",
  runCount: 0,
  runsReserved: 0,
  createdAt: "2026-12-30T12:00:00Z",
  updatedAt: "2026-12-30T12:00:00Z",
  allowedTools: [],
  autoApproveTools: [],
}
const claimed = {
  ...once,
  enabled: false,
  nextRunAt: null,
  runsReserved: 1,
  updatedAt: "2026-12-31T12:29:02Z",
}
const recorded = {
  ...claimed,
  runCount: 1,
  lastRunAt: "2026-12-31T12:29:20Z",
  updatedAt: "2026-12-31T12:29:20Z",
}

const card = WorkflowCardSchema.parse({
  kind: "workflow_card",
  recipeId: "r1",
  automationId: "a1",
  name: "Morning plan",
  kgId: "",
  schedule: "Dec 31, 12:29 PM",
  state: "active",
})

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(START)
  server.reads = 0
  server.automations = [once]
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

async function pass(ms: number) {
  await vi.advanceTimersByTimeAsync(ms)
  flush()
}

async function show(cards = 1) {
  const { container } = render(() => (
    <QueryClientProvider client={new QueryClient()}>
      <Loading>
        <For each={Array.from({ length: cards }, (_, i) => i)}>
          {() => <WorkflowCard card={card} />}
        </For>
      </Loading>
    </QueryClientProvider>
  ))
  await pass(100)
  expect(server.reads).toBe(1)
  return () => container.textContent ?? ""
}

it("changes to Finished after its one-time run, without a reload", async () => {
  const text = await show()
  expect(text()).toContain("Active")

  await pass(55_000)
  expect(server.reads).toBe(1)

  // The run has started: the server has turned the schedule off already.
  server.automations = [claimed]
  await pass(11_000)
  expect(server.reads).toBe(2)
  expect(text()).toContain("Active")
  // On its only run: not paused, and nothing left to pause.
  expect(text()).not.toContain("Pause")

  server.automations = [recorded]
  await pass(31_000)
  expect(server.reads).toBe(3)
  expect(text()).toContain("Finished")
  expect(text()).not.toContain("Pause")

  await pass(60 * 60_000)
  expect(server.reads).toBe(3)
})

it("doesn't stay on Active when the run is never recorded", async () => {
  server.automations = [claimed]
  vi.setSystemTime(Date.parse("2026-12-31T12:29:10Z"))
  const text = await show()
  expect(text()).toContain("Active")
  await pass(46 * 60_000)
  expect(text()).toContain("Paused")
  const { reads } = server
  expect(reads).toBeLessThan(25)
  await pass(24 * 60 * 60_000)
  expect(server.reads).toBe(reads)
})

it("reads once for many cards of the same workflow", async () => {
  await show(12)
  server.automations = [recorded]
  await pass(66_000)
  expect(server.reads).toBe(2)
  await pass(60 * 60_000)
  expect(server.reads).toBe(2)
})

it.each([
  ["paused before its time", { ...once, enabled: false, nextRunAt: null }],
  ["already finished", recorded],
])("never polls for a schedule that is %s", async (_name, automation) => {
  server.automations = [automation]
  await show()
  await pass(24 * 60 * 60_000)
  expect(server.reads).toBe(1)
})
