/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { Errored } from "solid-js"

import { describe, expect, it, vi } from "vitest"

// These tests drive GraphSharingPanel with REAL solid-query v6 queries. In v6
// a `.data` read on an errored query with no cached data throws to the nearest
// <Errored>, which plain-object query mocks cannot reproduce. A company Space
// answers GET /kg/friend-shares with 403 by design (team-owned graphs have no
// friend shares), so an unguarded read there replaced the whole Settings
// surface with "Something went wrong".

const { forbidden, mutation, pendingQuery } = vi.hoisted(() => ({
  forbidden: () =>
    Object.assign(new Error("no access to that workspace"), { status: 403 }),
  mutation: () => ({ mutate: vi.fn(), isPending: false }),
  pendingQuery: () => ({
    isPending: true,
    isLoading: true,
    isSuccess: false,
    isError: false,
    data: undefined,
  }),
}))

vi.mock("lucide-solid", () => {
  const Icon = (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  )
  return {
    Building2: Icon,
    Globe: Icon,
    Loader2: Icon,
    Lock: Icon,
    Network: Icon,
    Trash2: Icon,
    UserRoundMinus: Icon,
    UserRoundPlus: Icon,
    Users: Icon,
  }
})
const publicSummary = vi.hoisted(() => vi.fn())
vi.mock("@/lib/fetchDittoAPI", () => ({ fetchDittoAPIOrThrow: publicSummary }))
const copyLink = vi.hoisted(() => vi.fn().mockResolvedValue(true))
vi.mock("@/lib/clipboard", () => ({ copyTextToClipboard: copyLink }))
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn() } }))
vi.mock("@/api/knowledgeGraphs", () => ({
  friendShareDisplayName: (share: { friendUsername: string }) =>
    `@${share.friendUsername}`,
  knowledgeGraphDisplayName: () => "",
  shareToMeDisplayName: () => "",
  subscriberDisplayName: () => "",
}))
vi.mock("@/hooks/useKnowledgeGraphs", async () => {
  const { useQuery } = await import("@tanstack/solid-query")
  return {
    useKnowledgeGraphSharingSettings: () =>
      useQuery(() => ({
        queryKey: ["sharing-settings"],
        queryFn: async () => ({
          publicSubscriptionsEnabled: false,
          title: "",
          description: "",
        }),
        retry: false,
      })),
    useKnowledgeGraphFriendShares: () =>
      useQuery(() => ({
        queryKey: ["friend-shares"],
        queryFn: async (): Promise<never[]> => {
          throw forbidden()
        },
        retry: false,
      })),
    useUpdateKnowledgeGraphSharingSettings: mutation,
    useRevokeKnowledgeGraphFriendShare: mutation,
    useShareKnowledgeGraphWithFriend: mutation,
    useDismissKnowledgeGraphShare: mutation,
    useKnowledgeGraphSharesToMe: pendingQuery,
    useKnowledgeGraphSubscribers: pendingQuery,
    useKnowledgeGraphSubscriptions: pendingQuery,
    useSubscribableGraphSearch: pendingQuery,
    useSubscribeKnowledgeGraph: mutation,
    useUnsubscribeKnowledgeGraph: mutation,
  }
})
vi.mock("@/hooks/useAppStore", () => ({
  useGraphShares: pendingQuery,
  useRenameGraphSlug: mutation,
  useRevokeGraphShare: mutation,
  useShareGraph: mutation,
}))
vi.mock("@/hooks/useAccessibleKnowledgeGraphs", () => ({
  useAccessibleKnowledgeGraphs: pendingQuery,
  useDeleteAccessibleKnowledgeGraph: mutation,
  findKnowledgeGraphByAlias: () => undefined,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-a" }) }),
}))
vi.mock("@/hooks/activeGraphParam", () => ({ activeGraphAlias: () => "" }))
vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({ showConfirmationDialog: vi.fn() }),
}))
vi.mock("@/components/GraphSwitcher", () => ({ default: () => null }))
vi.mock("@/components/UsernameAutocomplete", () => ({
  UsernameAutocomplete: () => <input />,
}))

import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { GraphSharingPanel } from "./KnowledgeGraphsTabContent"
import type { JSX } from "@solidjs/web"

function renderWithBoundary(kg: string) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(() => (
    <QueryClientProvider client={client}>
      <Errored fallback={() => <p>boundary tripped</p>}>
        <GraphSharingPanel kg={() => kg} handle="studio/episodes" />
      </Errored>
    </QueryClientProvider>
  ))
  return client
}

async function waitForSettled(client: QueryClient) {
  await waitFor(() => {
    expect(client.getQueryState(["friend-shares"])?.status).toBe("error")
    expect(client.getQueryState(["sharing-settings"])?.status).toBe("success")
  })
  // Let the panel's computations observe the settled queries.
  await new Promise((resolve) => setTimeout(resolve, 0))
}

describe("GraphSharingPanel with a refused friend-shares read", () => {
  it("keeps a company Space's sharing panel on screen when friend shares answer 403", async () => {
    const client = renderWithBoundary("company-space-app")
    await waitForSettled(client)

    expect(screen.queryByText("boundary tripped")).not.toBeInTheDocument()
    expect(screen.getByText("General access")).toBeInTheDocument()
    expect(screen.queryByText("Copy subscription link")).toBeNull()
    publicSummary.mockRejectedValueOnce(new Error("unavailable"))
    client.setQueryData(["sharing-settings"], {
      publicSubscriptionsEnabled: true,
      title: "",
      description: "",
    })
    const key = ["public-space", "studio/episodes"]
    await waitFor(() => expect(client.getQueryState(key)?.status).toBe("error"))
    expect(screen.queryByText("Copy subscription link")).toBeNull()
    publicSummary.mockResolvedValue({ title: "Episodes", description: "" })
    await client.refetchQueries({ queryKey: key })
    fireEvent.click(await screen.findByText("Copy subscription link"))
    expect(copyLink).toHaveBeenCalledWith(
      window.location.origin + "/?subscribe=@studio/episodes"
    )
    // Group visibility only needs the settings read, so it stays editable.
    expect(screen.getByRole("radio", { name: "Public" })).not.toBeDisabled()
  })

  it("keeps main-memory sharing on screen and blocks writes when friend shares fail", async () => {
    const client = renderWithBoundary("")
    await waitForSettled(client)

    expect(screen.queryByText("boundary tripped")).not.toBeInTheDocument()
    expect(screen.getByText("Space sharing")).toBeInTheDocument()
    // Without the shares list the make-private flow cannot know what to
    // revoke, so visibility writes stay disabled rather than guessing.
    expect(screen.getByRole("radio", { name: "Private" })).toBeDisabled()
  })
})
