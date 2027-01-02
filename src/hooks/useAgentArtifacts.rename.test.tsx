import { cleanup, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { For } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import { queryData } from "@/lib/queryData"
import {
  useRecentArtifactsInfinite,
  useRenameAgentArtifact,
  useSmartNameAgentArtifact,
} from "./useAgentArtifacts"

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  rename: vi.fn(),
  smartName: vi.fn(),
  success: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-a" }) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
}))
vi.mock("@/lib/toast", () => ({
  toast: { success: mocks.success, error: vi.fn() },
}))
vi.mock("@/api/agentArtifacts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/agentArtifacts")>()),
  listRecentArtifactsPage: mocks.list,
  renameAgentArtifact: mocks.rename,
  smartNameAgentArtifact: mocks.smartName,
}))

const file = (title: string, revision: number) => ({
  id: "file-1",
  agentId: "main",
  path: `${title}.md`,
  title,
  revision,
})
const page = (title: string, revision: number) => ({
  items: [file(title, revision)],
  hasMore: false,
  nextCursor: "",
})

afterEach(() => {
  cleanup()
  vi.resetAllMocks()
})

// DITTO-5385: the list kept the old name until it had loaded again.
describe("renaming a file in the Library list", () => {
  it.each(["rename", "smartName"] as const)(
    "%s shows the new name before the list is read again",
    async (action) => {
      let finishReread!: (value: ReturnType<typeof page>) => void
      mocks.list.mockResolvedValueOnce(page("Old name", 1)).mockReturnValueOnce(
        new Promise((resolve) => {
          finishReread = resolve
        })
      )
      mocks[action].mockResolvedValue(file("New name", 2))

      let run!: () => Promise<unknown>
      const Files = () => {
        const list = useRecentArtifactsInfinite()
        const rename = useRenameAgentArtifact()
        const smartName = useSmartNameAgentArtifact()
        const target = { agentId: "main", artifactId: "file-1" }
        run = () =>
          action === "rename"
            ? rename.mutate({
                ...target,
                path: "New name.md",
                title: "New name",
                baseRevision: 1,
              })
            : smartName.mutate(target)
        return (
          <For each={queryData(list)?.pages.flatMap((each) => each.items)}>
            {(item) => <p>{item.title}</p>}
          </For>
        )
      }
      const client = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      })
      render(() => (
        <QueryClientProvider client={client}>
          <Files />
        </QueryClientProvider>
      ))
      await screen.findByText("Old name")

      await run()

      await waitFor(() => expect(screen.getByText("New name")).toBeTruthy())
      expect(mocks.success).toHaveBeenCalledOnce()

      // The list is still read again, and what it returns wins.
      await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(2))
      expect(screen.getByText("New name")).toBeTruthy()
      finishReread(page("Named elsewhere", 3))
      await screen.findByText("Named elsewhere")
    }
  )
})
