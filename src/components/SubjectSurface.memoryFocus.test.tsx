import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal, flush, Show } from "solid-js"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, expect, it, vi } from "vitest"
import { SubjectBrowser } from "./SubjectSurface"
import { dispatchMemoryUpdated } from "@/lib/memoryEvents"
import { activeSubjectData, setActiveSubject } from "@/hooks/useHomeScreen"

// An uncached memory open fetches first. While it loads, the card must keep
// keyboard focus: a `disabled` button drops focus to <body>, so the memory
// viewer captured no opener and Escape left focus on <body>.
const viewer = vi.hoisted(() => ({
  viewMemory: vi.fn(),
  loading: null as null | (() => boolean),
}))
const [loading, setLoading] = createSignal(false)
viewer.loading = loading

vi.mock("@/hooks/useMemoryViewer", () => ({
  useMemoryViewer: () => ({
    viewMemory: viewer.viewMemory,
    isLoading: () => viewer.loading?.() ?? false,
  }),
}))
vi.mock("@/api/getSubjectWithMemories", () => ({
  fetchSubjectWithMemories: async () => ({
    memories: [
      {
        pairId: "pair-1",
        title: "ask me about my hobbies",
        description: "",
        timestamp: "",
      },
      { pairId: "pair-2", title: "second", description: "", timestamp: "" },
    ],
    files: [],
  }),
}))
vi.mock("@/hooks/useTopSubjects", () => ({
  useTopSubjects: () => ({
    subjects: () => [],
    error: () => null,
    isPending: () => false,
    hasNextPage: () => false,
    isFetchingNextPage: () => false,
  }),
}))
vi.mock("@/hooks/useAtlasStatus", () => ({
  useAtlasStatus: () => ({
    status: () => null,
    pendingCount: () => 0,
    isLoading: () => false,
  }),
}))
vi.mock("@/components/MarkdownRenderer", () => ({
  default: (props: { children: string }) => <p>{props.children}</p>,
}))
vi.mock("@/hooks/useMediaQuery", () => ({
  useMediaQuery: () => () => true,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-1" }) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
}))
vi.mock("@/hooks/useAccessibleKnowledgeGraphs", () => ({
  useSelectedKgWritable: () => () => false,
}))
vi.mock("@/hooks/useArtifactViewer", () => ({
  useArtifactViewer: () => ({ viewArtifact: vi.fn() }),
}))
vi.mock("@/hooks/useSubjectPrivacy", () => ({
  useSubjectPrivacy: () => ({
    state: () => undefined,
    lockedCount: () => 0,
    hiddenCount: () => 0,
    hasUnlockMethod: () => false,
    acceptGrant: vi.fn(),
    lockNow: vi.fn(),
    refresh: vi.fn(),
  }),
}))

afterEach(() => {
  cleanup()
  setLoading(false)
  viewer.viewMemory.mockReset()
  setActiveSubject(null)
  flush()
})

it("keeps focus on a memory card while its memory loads", async () => {
  setActiveSubject({ id: "hobbies", name: "Hobbies" })
  flush()
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(() => (
    <QueryClientProvider client={client}>
      <Show when={activeSubjectData()}>
        <SubjectBrowser onBack={() => setActiveSubject(null)} />
      </Show>
    </QueryClientProvider>
  ))

  const card = await screen.findByRole("button", {
    name: "View memory: ask me about my hobbies",
  })
  card.focus()
  await fireEvent.click(card)
  expect(viewer.viewMemory).toHaveBeenCalledWith("pair-1")

  setLoading(true)
  flush()
  expect(card).not.toBeDisabled()
  expect(card).toHaveAttribute("aria-disabled", "true")
  expect(card).toHaveAttribute("aria-busy", "true")
  expect(card).toHaveFocus()

  // A second press while loading does not start another open.
  await fireEvent.click(card)
  expect(viewer.viewMemory).toHaveBeenCalledTimes(1)

  setLoading(false)
  flush()
  expect(card).not.toHaveAttribute("aria-disabled")
  expect(card).toHaveFocus()
  client.clear()
})

it("drops a deleted memory's row and moves focus on", async () => {
  setActiveSubject({ id: "hobbies", name: "Hobbies" })
  flush()
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(() => (
    <QueryClientProvider client={client}>
      <Show when={activeSubjectData()}>
        <SubjectBrowser onBack={() => setActiveSubject(null)} />
      </Show>
    </QueryClientProvider>
  ))
  const first = await screen.findByRole("button", {
    name: "View memory: ask me about my hobbies",
  })
  first.focus()

  dispatchMemoryUpdated({ memoryId: "pair-1", action: "deleted" })
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "View memory: second" })
    ).toHaveFocus()
  )
  expect(first).not.toBeInTheDocument()

  dispatchMemoryUpdated({ memoryId: "pair-2", action: "deleted" })
  await waitFor(() =>
    expect(screen.getByRole("heading", { name: "Hobbies" })).toHaveFocus()
  )
  client.clear()
})
