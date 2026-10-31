import { renderHook } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import type { JSX } from "@solidjs/web"
import { createSignal } from "solid-js"
import { afterEach, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  file: vi.fn(),
  unfile: vi.fn(),
  graph: (() => "graph") as () => string,
}))
vi.mock("@/api/chatSections", async (original) => ({
  ...(await original<typeof import("@/api/chatSections")>()),
  createChatSection: mocks.create,
  fileAgentInSection: mocks.file,
  removeAgentFromSections: mocks.unfile,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "person" }) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => mocks.graph,
}))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: () => new Promise(() => {}),
}))
vi.mock("@/lib/errors", () => ({ notifyError: vi.fn() }))
import { useChatSections } from "./useChatSections"

afterEach(() => {
  mocks.graph = () => "graph"
  vi.clearAllMocks()
})

it("updates agent placement as soon as mutations succeed, without waiting for a refetch", async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const key = ["chat-sections", "graph", "person"]
  const oldSection = {
    id: "old",
    name: "Old",
    position: 0,
    threadIds: [],
    agentIds: ["agent"],
  }
  const newSection = {
    id: "new",
    name: "New section",
    position: 1,
    threadIds: [],
    agentIds: ["agent"],
  }
  client.setQueryData(key, {
    supportsAgentSections: true,
    sections: [oldSection],
  })
  const wrapper = (props: { children: JSX.Element }) => (
    <QueryClientProvider client={client}>{props.children}</QueryClientProvider>
  )
  const { result } = renderHook(() => useChatSections(), { wrapper })
  mocks.create.mockResolvedValue({ ok: newSection })
  await result.createForAgent("New section", "agent")
  const ids = () =>
    client
      .getQueryData<{ sections: (typeof newSection)[] }>(key)!
      .sections.map((s) => [s.id, s.agentIds])
  expect(ids()).toEqual([
    ["old", []],
    ["new", ["agent"]],
  ])
  mocks.file.mockResolvedValue({ ok: null })
  await result.fileAgent("old", "agent")
  expect(ids()).toEqual([
    ["old", ["agent"]],
    ["new", []],
  ])
  await result.fileAgent("missing", "agent")
  expect(ids()).toEqual([
    ["old", ["agent"]],
    ["new", []],
  ])
  mocks.unfile.mockResolvedValue({ ok: null })
  await result.unfileAgent("agent")
  expect(ids()).toEqual([
    ["old", []],
    ["new", []],
  ])
  mocks.file.mockResolvedValue({ err: new Error("move failed") })
  await result.fileAgent("old", "agent")
  expect(ids()).toEqual([
    ["old", []],
    ["new", []],
  ])
})

it("invalidates the original graph when an agent move finishes after switching graphs", async () => {
  const [graph, setGraph] = createSignal("graph")
  mocks.graph = graph
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const original = ["chat-sections", "graph", "person"]
  client.setQueryData(original, { supportsAgentSections: true, sections: [] })
  const invalidate = vi.spyOn(client, "invalidateQueries")
  const wrapper = (props: { children: JSX.Element }) => (
    <QueryClientProvider client={client}>{props.children}</QueryClientProvider>
  )
  const { result } = renderHook(() => useChatSections(), { wrapper })
  let finish!: (value: { ok: null }) => void
  mocks.file.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve
    })
  )
  const pending = result.fileAgent("work", "agent")
  setGraph("other")
  finish({ ok: null })
  await pending
  expect(invalidate).toHaveBeenCalledWith({ queryKey: original })
})
