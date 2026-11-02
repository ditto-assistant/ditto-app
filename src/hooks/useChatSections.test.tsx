import { renderHook } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import type { JSX } from "@solidjs/web"
import { createSignal } from "solid-js"
import { afterEach, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  file: vi.fn(),
  unfile: vi.fn(),
  rename: vi.fn(),
  remove: vi.fn(),
  fileChat: vi.fn(),
  unfileChat: vi.fn(),
  notify: vi.fn(),
  graph: (() => "graph") as () => string,
}))
vi.mock("@/api/chatSections", async (original) => ({
  ...(await original<typeof import("@/api/chatSections")>()),
  createChatSection: mocks.create,
  fileAgentInSection: mocks.file,
  removeAgentFromSections: mocks.unfile,
  updateChatSection: mocks.rename,
  deleteChatSection: mocks.remove,
  fileChatInSection: mocks.fileChat,
  removeChatFromSections: mocks.unfileChat,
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
vi.mock("@/lib/errors", () => ({ notifyError: mocks.notify }))
vi.mock("@/i18n", async (original) => {
  const de = (await import("@/locales/de.json")).default as Record<
    string,
    string
  >
  return {
    ...(await original<typeof import("@/i18n")>()),
    useT: () => (key: string) => de[key] ?? key,
  }
})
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

it("localizes failed section operations and rolls back optimistic changes", async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const key = ["chat-sections", "graph", "person"]
  const initial = {
    supportsAgentSections: true,
    sections: [
      { id: "s", name: "Work", position: 0, threadIds: ["chat"], agentIds: [] },
    ],
  }
  client.setQueryData(key, initial)
  const wrapper = (props: { children: JSX.Element }) => (
    <QueryClientProvider client={client}>{props.children}</QueryClientProvider>
  )
  const { result } = renderHook(() => useChatSections(), { wrapper })
  const error = new Error("provider detail must not be used as the title")
  for (const fn of [
    mocks.create,
    mocks.rename,
    mocks.remove,
    mocks.fileChat,
    mocks.unfileChat,
  ])
    fn.mockResolvedValue({ err: error })
  const cases: [() => Promise<unknown>, string][] = [
    [() => result.create("New"), "Der Bereich konnte nicht erstellt werden"],
    [
      () => result.rename("s", "Changed"),
      "Der Bereich konnte nicht umbenannt werden",
    ],
    [() => result.remove("s"), "Der Bereich konnte nicht gelöscht werden"],
    [
      () => result.file("s", "other"),
      "Der Chat konnte nicht verschoben werden",
    ],
    [() => result.unfile("chat"), "Der Chat konnte nicht verschoben werden"],
  ]
  for (const [run, expected] of cases) {
    await run()
    expect(mocks.notify).toHaveBeenLastCalledWith(error, expect.any(Function), {
      operation: expected,
      where: "Chats › sections",
    })
    expect(client.getQueryData(key)).toEqual(initial)
  }
  expect(mocks.notify).toHaveBeenCalledTimes(cases.length)
})
