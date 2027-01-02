import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "test-user" }) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
}))
vi.mock("@/lib/fetchDittoAPI", () => ({ fetchDittoAPIOrThrow: mocks.fetch }))
import type { ChatAgent } from "@/api/chatAgents"
import type { Session } from "@/api/sessions"
import {
  type Notification,
  replaceServerNotifications,
} from "@/components/notifications/notificationList"
import {
  chatAgentNames,
  publishChatAgentNames,
} from "@/components/notifications/notificationSenders"
import { DittoHTTPError } from "@/types/errors"
import { useNotificationAgentNames } from "./useNotificationAgentNames"

const reply = (sessionId: string, graphId = ""): Notification => ({
  id: `srv:${graphId}${sessionId}`,
  serverId: `${graphId}${sessionId}`,
  kind: "agent_job",
  serverKind: "turn_completed",
  title: "Ditto replied",
  body: "",
  timestamp: 1,
  thread: { graphId, sessionId },
})
const agent = (id: string, name: string, more = {}) =>
  ({ id, name, kind: "chat", mainThreadId: id, ...more }) as ChatAgent
const session = (id: string) => ({ id, agentId: id }) as Session

beforeEach(() => {
  mocks.fetch.mockReset().mockImplementation(async (url: () => string) => {
    if (!url().includes("status=deleted"))
      throw new DittoHTTPError(404, "Not found")
    return {
      agents: [
        agent("gone", "Old name", { status: "deleted" }),
        agent("telegram", "Bridge", { status: "deleted", kind: "connector" }),
      ],
    }
  })
})
afterEach(() => {
  cleanup()
  replaceServerNotifications([])
  publishChatAgentNames(new Map())
})

function setup(listOpen: boolean) {
  const [chats, setChats] = createSignal<string[]>(["live"])
  const [open, setOpen] = createSignal(listOpen)
  const Names = () => {
    useNotificationAgentNames(
      () => chats().map(session),
      () => chats().map((id) => agent(id, `Agent ${id}`)),
      open
    )
    return null
  }
  render(() => (
    <QueryClientProvider client={new QueryClient()}>
      <Names />
    </QueryClientProvider>
  ))
  return { setChats, setOpen }
}
const names = () => Object.fromEntries(chatAgentNames())

it("looks up deleted agents once the list is open, and leaves Ditto's own rows alone", async () => {
  replaceServerNotifications(
    ["gone", "lost", "telegram", "live", "main", "main:space"]
      .map((id) => reply(id))
      .concat(reply("elsewhere", "other-space"))
  )
  const { setOpen } = setup(false)
  await waitFor(() => expect(names()).toEqual({ live: "Agent live" }))
  expect(mocks.fetch).not.toHaveBeenCalled()

  setOpen(true)
  await waitFor(() =>
    expect(names()).toEqual({
      live: "Agent live",
      gone: "Old name",
      lost: "Unknown agent",
    })
  )
  // The deleted agents in one read, then only the chat still unnamed.
  expect(mocks.fetch).toHaveBeenCalledTimes(2)
})

it("keeps the name of an agent that is deleted while the app is open", async () => {
  replaceServerNotifications([reply("live")])
  const { setChats } = setup(true)
  await waitFor(() => expect(names()).toEqual({ live: "Agent live" }))
  setChats([])
  flush()
  expect(names()).toEqual({ live: "Agent live" })
  expect(mocks.fetch).not.toHaveBeenCalled()
})
