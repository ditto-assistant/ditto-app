import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { flush, Show } from "solid-js"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, expect, it, vi } from "vitest"
import { SubjectBrowser } from "./SubjectSurface"
import { activeSubjectData, setActiveSubject } from "@/hooks/useHomeScreen"

// A subject opened only its first 25 memories, with nothing saying there were
// more (DITTO-4474).
const api = vi.hoisted(() => ({ fetch: vi.fn() }))

vi.mock("@/hooks/useMemoryViewer", () => ({
  useMemoryViewer: () => ({ viewMemory: vi.fn(), isLoading: () => false }),
}))
vi.mock("@/api/getSubjectWithMemories", () => ({
  fetchSubjectWithMemories: api.fetch,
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

const TOTAL = 35

/** The backend's paging: 25 at a time, with the total and the next offset. */
function page(offset: number, repeat = 0) {
  const end = Math.min(offset + 25, TOTAL)
  return {
    subject: { id: "web", subjectText: "Web", description: "" },
    memories: Array.from({ length: end - offset + repeat }, (_, i) => ({
      pairId: `pair-${offset - repeat + i}`,
      title: `Memory ${offset - repeat + i}`,
      description: "",
      preview: "",
      timestamp: "",
    })),
    files: [],
    memoryCount: TOTAL,
    nextOffset: end < TOTAL ? end : undefined,
  }
}

let client: QueryClient
function open() {
  setActiveSubject({ id: "web", name: "Web", pairCount: TOTAL })
  flush()
  client = new QueryClient({ defaultOptions: { queries: { retryDelay: 0 } } })
  render(() => (
    <QueryClientProvider client={client}>
      <Show when={activeSubjectData()}>
        <SubjectBrowser onBack={() => setActiveSubject(null)} />
      </Show>
    </QueryClientProvider>
  ))
}
const rows = () => screen.queryAllByRole("button", { name: /^View memory: / })
const heading = () => screen.getByTestId("subject-memories-heading")

afterEach(() => {
  cleanup()
  client.clear()
  api.fetch.mockReset()
  setActiveSubject(null)
  flush()
})

it("loads the rest of a subject and keeps keyboard focus in the list", async () => {
  // The second page repeats a row, as after a memory saved in between.
  api.fetch.mockImplementation(async (_id, _kg, offset = 0) =>
    page(offset, offset ? 1 : 0)
  )
  open()
  const more = await screen.findByRole("button", { name: "Load more memories" })
  expect(rows()).toHaveLength(25)
  expect(heading()).toHaveTextContent("Memories (25 of 35)")

  more.focus()
  await fireEvent.click(more)
  await waitFor(() => expect(rows()).toHaveLength(35))
  expect(api.fetch).toHaveBeenLastCalledWith("web", "", 25)
  expect(heading()).toHaveTextContent("Memories (35)")
  expect(
    screen.queryByRole("button", { name: "Load more memories" })
  ).toBeNull()
  await waitFor(() => expect(rows()[25]).toHaveFocus())
})

it("keeps the loaded memories when the next page fails, and retries", async () => {
  let broken = true
  api.fetch.mockImplementation(async (_id, _kg, offset = 0) => {
    if (offset && broken) throw new Error("offline")
    return page(offset)
  })
  open()
  await fireEvent.click(
    await screen.findByRole("button", { name: "Load more memories" })
  )
  const retry = await screen.findByRole("button", {
    name: "Retry loading memories",
  })
  expect(rows()).toHaveLength(25)

  broken = false
  await fireEvent.click(retry)
  await waitFor(() => expect(rows()).toHaveLength(35))
})

it("shows one page as complete when the backend does not page", async () => {
  api.fetch.mockResolvedValue({
    ...page(0),
    memoryCount: undefined,
    nextOffset: undefined,
  })
  open()
  await waitFor(() => expect(rows()).toHaveLength(25))
  expect(heading()).toHaveTextContent("Memories (25)")
  expect(
    screen.queryByRole("button", { name: "Load more memories" })
  ).toBeNull()
})
