import { renderHook } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import type { JSX } from "@solidjs/web"
import { afterEach, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  file: vi.fn(),
  unfile: vi.fn(),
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
  useActiveGraphKgID: () => () => "graph",
}))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: () => new Promise(() => {}),
}))
vi.mock("@/lib/errors", () => ({ notifyError: vi.fn() }))
import { useChatSections } from "./useChatSections"

afterEach(() => vi.clearAllMocks())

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
