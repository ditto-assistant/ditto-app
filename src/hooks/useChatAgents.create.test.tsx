import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, expect, it, vi } from "vitest"
import {
  beginSharedAgentsLoading,
  finishSharedAgentsLoading,
  forgetOwnThreads,
  isSharedOwnerPending,
} from "@/api/agentShares"
import { useCreateChatAgent } from "./useChatAgents"

const mocks = vi.hoisted(() => ({ create: vi.fn() }))
vi.mock("@/api/chatAgents", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/chatAgents")>()),
  createChatAgent: mocks.create,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "me" }) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
}))

afterEach(() => {
  cleanup()
  finishSharedAgentsLoading()
  forgetOwnThreads()
})

it("counts a new agent's chat as this account's own at once", async () => {
  beginSharedAgentsLoading()
  mocks.create.mockResolvedValue({
    ok: { id: "agent-1", mainThreadId: "thread-1", kgId: "", name: "Helper" },
  })
  let create!: ReturnType<typeof useCreateChatAgent>
  const Probe = () => {
    create = useCreateChatAgent()
    return null
  }
  render(() => (
    <QueryClientProvider client={new QueryClient()}>
      <Probe />
    </QueryClientProvider>
  ))
  expect(isSharedOwnerPending("thread-1")).toBe(true)
  create.mutate({ name: "Helper" })
  await waitFor(() => expect(isSharedOwnerPending("thread-1")).toBe(false))
})
