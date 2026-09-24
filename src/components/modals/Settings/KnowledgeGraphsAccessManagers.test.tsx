/// <reference lib="dom" />
import { render, screen, waitFor } from "@solidjs/testing-library"
import { createStore } from "solid-js/store"
import type { JSX } from "solid-js"
import { describe, expect, it, vi } from "vitest"

let sharesOverride: (() => Record<string, unknown>) | undefined
let companiesOverride: (() => Record<string, unknown>) | undefined
let graphsOverride: (() => Record<string, unknown>) | undefined

const { pendingQuery, mutation } = vi.hoisted(() => ({
  pendingQuery: () => ({
    isPending: true,
    isLoading: true,
    isSuccess: false,
    isError: false,
    data: undefined,
  }),
  mutation: () => ({ mutate: vi.fn(), isPending: false }),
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
vi.mock("sonner-solid", () => ({ toast: { success: vi.fn() } }))
vi.mock("@/api/knowledgeGraphs", () => ({
  friendShareDisplayName: (share: { friendUsername: string }) =>
    `@${share.friendUsername}`,
  knowledgeGraphDisplayName: () => "",
  shareToMeDisplayName: () => "",
  subscriberDisplayName: () => "",
}))
vi.mock("@/hooks/useKnowledgeGraphs", () => ({
  useKnowledgeGraphSharingSettings: () => ({
    isPending: false,
    isSuccess: true,
    isError: false,
    data: { publicSubscriptionsEnabled: false, title: "", description: "" },
  }),
  useKnowledgeGraphFriendShares: pendingQuery,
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
}))
vi.mock("@/hooks/useAppStore", () => ({
  useGraphs: pendingQuery,
  useGraphShares: () => sharesOverride?.() ?? pendingQuery(),
  useRenameGraphSlug: mutation,
  useRevokeGraphShare: mutation,
  useShareGraph: mutation,
}))
vi.mock("@/hooks/useCompanies", () => ({
  useCompanies: () => companiesOverride?.() ?? pendingQuery(),
}))
vi.mock("@/hooks/useAccessibleKnowledgeGraphs", () => ({
  useAccessibleKnowledgeGraphs: () => graphsOverride?.() ?? pendingQuery(),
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
vi.mock("@/components/modals/Settings/DedicatedGraphsSection", () => ({
  default: () => null,
}))

import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { GraphSharingPanel } from "./KnowledgeGraphsTabContent"

describe("selected graph access managers", () => {
  it("retains keyed rows through pending and reordered successful refetches", async () => {
    const [shares, setShares] = createStore({
      isPending: false,
      isLoading: false,
      isSuccess: true,
      isError: false,
      error: undefined as unknown,
      data: {
        shares: [
          {
            id: "guest-a",
            subjectType: "user",
            subjectId: "user-b",
            subjectUsername: "guest-a",
            role: "viewer",
          },
          {
            id: "company-a",
            subjectType: "company",
            subjectId: "company-a",
            role: "viewer",
          },
          {
            id: "graph-a",
            subjectType: "graph",
            subjectId: "kg-a",
            role: "viewer",
          },
        ],
      },
    })
    const [companies, setCompanies] = createStore({
      isPending: false,
      isLoading: false,
      isSuccess: true,
      isError: false,
      error: undefined as unknown,
      data: {
        companies: [
          { id: "company-a", kind: "company", name: "Alpha", slug: "alpha" },
        ],
      },
    })
    const [graphs, setGraphs] = createStore({
      isPending: false,
      isLoading: false,
      isSuccess: true,
      isError: false,
      error: undefined as unknown,
      data: {
        knowledgeGraphs: [
          {
            alias: "source",
            kgID: "kg-a",
            appID: "source-app",
            name: "Source",
            isMain: false,
            canWrite: true,
          },
        ],
      },
    })
    sharesOverride = () => shares
    companiesOverride = () => companies
    graphsOverride = () => graphs
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(() => (
      <QueryClientProvider client={client}>
        <GraphSharingPanel kg={() => "target-app"} ownerCompanyId={() => ""} />
      </QueryClientProvider>
    ))

    const guestRow = screen.getAllByText("@guest-a")[0].closest("li")!
    const companyRow = screen.getByText("Alpha").closest("li")!
    const groupRow = screen.getByText("Source").closest("li")!
    const groupSelect = screen.getByRole("combobox", {
      name: "Access for Source",
    })
    groupSelect.focus({ preventScroll: true })

    setShares("isPending", true)
    setCompanies("isPending", true)
    setGraphs("isPending", true)
    await waitFor(() => {
      expect(screen.getAllByText("@guest-a")[0].closest("li")).toBe(guestRow)
      expect(screen.getByText("Alpha").closest("li")).toBe(companyRow)
      expect(screen.getByText("Source").closest("li")).toBe(groupRow)
      expect(document.activeElement).toBe(groupSelect)
    })

    setShares("isPending", false)
    setCompanies("isPending", false)
    setGraphs("isPending", false)
    setShares("data", {
      shares: [
        {
          id: "guest-new",
          subjectType: "user",
          subjectId: "user-c",
          subjectUsername: "guest-new",
          role: "viewer",
        },
        {
          id: "guest-a",
          subjectType: "user",
          subjectId: "user-b",
          subjectUsername: "guest-a",
          role: "editor",
        },
        {
          id: "company-a",
          subjectType: "company",
          subjectId: "company-a",
          role: "editor",
        },
        {
          id: "graph-a",
          subjectType: "graph",
          subjectId: "kg-a",
          role: "editor",
        },
      ],
    })
    setCompanies("data", {
      companies: [
        { id: "company-new", kind: "company", name: "Beta", slug: "beta" },
        { id: "company-a", kind: "company", name: "Alpha", slug: "alpha" },
      ],
    })
    setGraphs("data", {
      knowledgeGraphs: [
        {
          alias: "new-source",
          kgID: "kg-new",
          appID: "new-source-app",
          name: "New source",
          isMain: false,
          canWrite: true,
        },
        {
          alias: "source",
          kgID: "kg-a",
          appID: "source-app",
          name: "Source",
          isMain: false,
          canWrite: true,
        },
      ],
    })
    await waitFor(() => {
      expect(screen.getAllByText("@guest-a")[0].closest("li")).toBe(guestRow)
      expect(screen.getByText("Alpha").closest("li")).toBe(companyRow)
      expect(screen.getByText("Source").closest("li")).toBe(groupRow)
      expect(document.activeElement).toBe(groupSelect)
    })
  })
})
