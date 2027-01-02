/// <reference lib="dom" />
import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, expect, it, vi } from "vitest"
import { onAgentsGone } from "@/lib/agentGoneEvents"
import { toast } from "@/lib/toast"
import { DittoBackendError } from "@/types/errors"
import {
  useMergeChatAgents,
  useMoveChatAgent,
  useUpdateChatAgent,
} from "./useChatAgents"

const mocks = vi.hoisted(() => ({ result: vi.fn() }))

vi.mock("@/api/chatAgents", async (original) => ({
  ...(await original<typeof import("@/api/chatAgents")>()),
  updateChatAgent: () => mocks.result(),
  moveChatAgent: () => mocks.result(),
  mergeChatAgents: () => mocks.result(),
}))

vi.mock("@/lib/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))

const agent = {
  id: "twin",
  kind: "chat",
  name: "Twin",
  mainThreadId: "twin",
  kgId: "",
  status: "active",
  pinned: false,
  threadCount: 1,
  lastActivityAt: null,
  metadata: {},
  connections: [],
}
const moved = { agent, moved: {} }

function renderWrites() {
  let writes!: {
    update: ReturnType<typeof useUpdateChatAgent>
    move: ReturnType<typeof useMoveChatAgent>
    merge: ReturnType<typeof useMergeChatAgents>
  }
  function Probe() {
    writes = {
      update: useUpdateChatAgent(),
      move: useMoveChatAgent(),
      merge: useMergeChatAgents(),
    }
    return null
  }
  render(() => (
    <QueryClientProvider client={new QueryClient()}>
      <Probe />
    </QueryClientProvider>
  ))
  return writes
}
type Writes = ReturnType<typeof renderWrites>

const gone = vi.fn()
let stop: (() => void) | undefined
afterEach(() => {
  stop?.()
  cleanup()
  vi.clearAllMocks()
})

const archive = (writes: Writes) =>
  writes.update.mutate({ agentId: "twin", input: { status: "archived" } })

it.each([
  ["archived", { ...agent, status: "archived" }, archive],
  [
    "moved",
    moved,
    (writes: Writes) =>
      writes.move.mutate({ agentId: "twin", input: { targetKg: "app_x" } }),
  ],
  [
    "merged",
    moved,
    (writes: Writes) =>
      writes.merge.mutate({
        targetAgentId: "kept",
        input: { sourceAgentIds: ["twin"] },
      }),
  ],
])("says an agent is gone once it is %s", async (_, ok, run) => {
  mocks.result.mockResolvedValue({ ok })
  stop = onAgentsGone(gone)
  void run(renderWrites())
  await waitFor(() => expect(gone).toHaveBeenCalledWith(["twin"]))
  expect(gone).toHaveBeenCalledOnce()
})

it("keeps quiet about a restored agent and a failed archive", async () => {
  stop = onAgentsGone(gone)
  const writes = renderWrites()
  mocks.result.mockResolvedValue({ ok: agent })
  await writes.update.mutate({ agentId: "twin", input: { status: "active" } })
  mocks.result.mockResolvedValue({ err: new Error("offline") })
  await expect(archive(writes)).rejects.toThrow("offline")
  expect(gone).not.toHaveBeenCalled()
})

it("says so when the agent was deleted somewhere else (DITTO-5442)", async () => {
  const writes = renderWrites()
  mocks.result.mockResolvedValue({
    err: new DittoBackendError({
      status: 410,
      code: "agent_deleted",
      message: "deleted",
    }),
  })
  await expect(archive(writes)).rejects.toThrow()
  expect(toast.error).toHaveBeenCalledExactlyOnceWith("This agent was deleted.")
})
