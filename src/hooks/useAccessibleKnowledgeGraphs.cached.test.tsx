import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { render, waitFor } from "@solidjs/testing-library"
import { describe, expect, it, vi } from "vitest"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import { useCachedAccessibleKnowledgeGraphs } from "@/hooks/useAccessibleKnowledgeGraphs"

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))

const ACCESS_KEY = ["accessibleKnowledgeGraphs", "u1"]

const graph = (alias: string): AccessibleKnowledgeGraph => ({
  alias,
  kgID: `kg_${alias}`,
  isMain: alias === "main",
  isCompanyMain: false,
  appID: "",
  graphSlug: "",
  mode: "personal",
  role: "owner",
  canRead: true,
  canWrite: true,
  name: alias,
  owned: true,
})

// Rendered, so the list is read from a tracked scope: the screen only moves
// on if the reader re-runs when the cache entry changes.
function renderList(queryClient: QueryClient) {
  render(() => (
    <QueryClientProvider client={queryClient}>
      {(() => {
        const list = useCachedAccessibleKnowledgeGraphs()
        return (
          <output>
            {list()
              .map((g) => g.alias)
              .join(",")}
          </output>
        )
      })()}
    </QueryClientProvider>
  ))
  return () => document.querySelector("output")?.textContent
}

describe("useCachedAccessibleKnowledgeGraphs", () => {
  it("keeps the last list through a refetch and re-reads it when the new one lands", async () => {
    const queryClient = new QueryClient()
    queryClient.setQueryData(ACCESS_KEY, { knowledgeGraphs: [graph("main")] })
    const text = renderList(queryClient)
    expect(text()).toBe("main")

    let answer = () => {}
    const answered = new Promise<void>((resolve) => {
      answer = resolve
    })
    const refetch = queryClient.fetchQuery({
      queryKey: ACCESS_KEY,
      staleTime: 0,
      queryFn: async () => {
        await answered
        return { knowledgeGraphs: [graph("main"), graph("team/space")] }
      },
    })
    // In flight: the cached answer stays on screen.
    expect(queryClient.getQueryState(ACCESS_KEY)?.fetchStatus).toBe("fetching")
    expect(text()).toBe("main")

    answer()
    await refetch
    await waitFor(() => expect(text()).toBe("main,team/space"))
  })

  it("lists nothing before the first answer", () => {
    const text = renderList(new QueryClient())
    expect(text()).toBe("")
  })
})
