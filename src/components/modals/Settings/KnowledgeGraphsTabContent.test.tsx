import { flush } from "solid-js"
/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

// Minimal query shapes: only the fields the component reads. Mutable module
// state, reset in beforeEach and configured per test before render.
type MockQuery<T> = {
  isPending: boolean
  isLoading: boolean
  isSuccess: boolean
  isError: boolean
  isRefetchError: boolean
  data: T | undefined
}

type SharingSettings = {
  publicSubscriptionsEnabled: boolean
  title: string
  description: string
}
type FriendShare = { friendUsername: string }

// vi.mock factories are hoisted above const initializers, so everything they
// touch at factory-execution time must come from vi.hoisted.
const {
  pendingQuery,
  successQuery,
  errorQuery,
  state,
  mockUpdateSettingsMutate,
  mockRevokeFriendShareMutate,
  mockShare,
  mockShowConfirmationDialog,
  mutationStub,
  mockSubscribe,
} = vi.hoisted(() => {
  const pendingQuery = <T,>(): MockQuery<T> => ({
    isPending: true,
    isLoading: true,
    isSuccess: false,
    isError: false,
    isRefetchError: false,
    data: undefined,
  })
  const successQuery = <T,>(data: T): MockQuery<T> => ({
    isPending: false,
    isLoading: false,
    isSuccess: true,
    isError: false,
    isRefetchError: false,
    data,
  })
  const errorQuery = <T,>(data?: T): MockQuery<T> => ({
    isPending: false,
    isLoading: false,
    isSuccess: false,
    isError: true,
    // v6: an error with cached data is a refetch error; without, a cold error.
    isRefetchError: data !== undefined,
    data,
  })
  return {
    pendingQuery,
    successQuery,
    errorQuery,
    state: {
      incoming: pendingQuery<unknown[]>(),
      retryIncoming: vi.fn(),
      settings: pendingQuery<SharingSettings>(),
      friendShares: pendingQuery<FriendShare[]>(),
      // Overrides on the one accessible Space, the caller's Personal Space.
      graph: {} as Record<string, unknown>,
      graphsPending: false,
      otherGraphs: [] as Record<string, unknown>[],
    },
    mockUpdateSettingsMutate: vi.fn(),
    mockRevokeFriendShareMutate: vi.fn(),
    mockShare: vi.fn(async () => {}),
    mockShowConfirmationDialog: vi.fn(),
    mutationStub: () => ({ mutate: vi.fn(), isPending: false }),
    mockSubscribe: vi.fn(),
  }
})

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

vi.mock("@/lib/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))

// The api module pulls in fetch/firebase; the component only needs the
// display-name helpers at runtime.
vi.mock("@/api/knowledgeGraphs", () => ({
  friendShareDisplayName: (s: { friendUsername: string }) =>
    `@${s.friendUsername}`,
  knowledgeGraphDisplayName: (g: { graphUsername: string }) =>
    `@${g.graphUsername}`,
  shareToMeDisplayName: (s: { graphUsername: string }) => `@${s.graphUsername}`,
  subscriberDisplayName: (s: { subscriberUsername: string }) =>
    `@${s.subscriberUsername}`,
}))

vi.mock("@/hooks/useKnowledgeGraphs", () => ({
  useKnowledgeGraphSharingSettings: () => state.settings,
  useKnowledgeGraphFriendShares: () => state.friendShares,
  useUpdateKnowledgeGraphSharingSettings: () => ({
    mutate: mockUpdateSettingsMutate,
    isPending: false,
  }),
  useRevokeKnowledgeGraphFriendShare: () => ({
    mutate: mockRevokeFriendShareMutate,
    isPending: false,
  }),
  useShareKnowledgeGraphWithFriend: () => ({
    mutate: mockShare,
    isPending: false,
  }),
  useDismissKnowledgeGraphShare: mutationStub,
  useKnowledgeGraphSharesToMe: () => ({
    ...state.incoming,
    refetch: state.retryIncoming,
  }),
  useKnowledgeGraphSubscribers: () => pendingQuery(),
  useKnowledgeGraphSubscriptions: () => pendingQuery(),
  useSubscribableGraphSearch: () => pendingQuery(),
  useSubscribeKnowledgeGraph: () => ({
    mutate: mockSubscribe,
    isPending: false,
  }),
  useUnsubscribeKnowledgeGraph: mutationStub,
}))

vi.mock("@/hooks/useAppStore", () => ({
  useGraphShares: () => pendingQuery(),
  useRenameGraphSlug: mutationStub,
  useRevokeGraphShare: mutationStub,
  useShareGraph: mutationStub,
  useSpacePrivacySettings: () => pendingQuery(),
  useUpdateSpacePrivacySettings: mutationStub,
}))

vi.mock("@/hooks/useCompanies", () => ({
  useCompanies: () => pendingQuery(),
  useSpaceMetrics: () => successQuery({ currentSubscribers: 0, series: [] }),
}))

vi.mock("@/hooks/useAccessibleKnowledgeGraphs", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/hooks/useAccessibleKnowledgeGraphs")
  >()),
  useAccessibleKnowledgeGraphs: () =>
    state.graphsPending
      ? pendingQuery()
      : successQuery({
          knowledgeGraphs: [
            {
              alias: "main",
              kgID: "user_memories_test-uid",
              mode: "personal",
              role: "owner",
              isMain: true,
              appID: "",
              canRead: true,
              canWrite: true,
              ...state.graph,
            },
            ...state.otherGraphs,
          ],
        }),
  useDeleteAccessibleKnowledgeGraph: mutationStub,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "test-uid" }) }),
}))

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
  useActiveGraphState: () => () => ({ status: "ready" }),
}))

vi.mock("@/hooks/activeGraphParam", () => ({
  activeGraphAlias: () => "main",
}))

vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({
    showConfirmationDialog: mockShowConfirmationDialog,
  }),
}))

vi.mock("@/components/GraphSwitcher", () => ({
  default: () => null,
}))

// Archive panels have their own tests (SpaceArchivePanels.test.tsx).
vi.mock("@/components/modals/Settings/SpaceArchivePanels", () => ({
  ArchiveSpaceCard: () => null,
  ArchivedSpacesPanel: () => null,
}))

vi.mock("@/components/modals/Settings/SpaceMCPServersPanel", () => ({
  SpaceMCPServersPanel: () => null,
}))

vi.mock("@/components/modals/Settings/GraphEncryptionPanel", () => ({
  GraphEncryptionPanel: () => <div>Encryption panel</div>,
}))

vi.mock("@/components/UsernameAutocomplete", () => ({
  UsernameAutocomplete: (props: {
    value: string
    "aria-label"?: string
    "aria-invalid"?: "true"
    "aria-describedby"?: string
    onInput: (value: string) => void
  }) => (
    <input
      value={props.value}
      aria-label={props["aria-label"]}
      aria-invalid={props["aria-invalid"]}
      aria-describedby={props["aria-describedby"]}
      onInput={(e) => props.onInput(e.currentTarget.value)}
    />
  ),
}))

import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
vi.mock("@/components/mobile/MobileEgressTunnel", () => ({
  default: () => null,
}))

vi.mock("@/components/spaceTemplates/SpaceTemplatesSection", () => ({
  SpaceTemplatesSection: () => <div>Templates</div>,
}))

import KnowledgeGraphsTabContent, {
  canEditVisibility,
  GraphIdentity,
  GraphSharingPanel,
} from "@/components/modals/Settings/KnowledgeGraphsTabContent"
import type { KnowledgeGraphSubscription } from "@/api/knowledgeGraphs"
import type { JSX } from "@solidjs/web"

const subscription = (
  over: Partial<KnowledgeGraphSubscription>
): KnowledgeGraphSubscription => ({
  id: 1,
  subscriberUserId: "test-uid",
  graphUserId: "owner-uid",
  graphUsername: "casefirm",
  graphFirstName: "",
  graphLastName: "",
  graphTitle: "Case file",
  graphDescription: "Closed matters",
  graphEnabled: true,
  createdAt: "",
  updatedAt: "",
  ...over,
})

it("mounts Space adoption on the personal Space when opening sharing settings", async () => {
  render(() => (
    <QueryClientProvider client={new QueryClient()}>
      <KnowledgeGraphsTabContent />
    </QueryClientProvider>
  ))
  expect(await screen.findByText("Space adoption")).toBeInTheDocument()
  const subscribe = screen.getByText("Subscribe to a Space")
  expect(subscribe.closest("details")).toBeNull()
  expect(
    subscribe.compareDocumentPosition(screen.getByText("Templates")) &
      Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy()
})

describe("Shared with you", () => {
  const mount = () =>
    render(() => (
      <QueryClientProvider client={new QueryClient()}>
        <KnowledgeGraphsTabContent />
      </QueryClientProvider>
    ))
  afterEach(() => {
    state.incoming = pendingQuery()
    state.retryIncoming.mockReset()
  })

  it("reports a failed invitation lookup and offers a deliberate retry", async () => {
    state.incoming = errorQuery()
    mount()
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not load shares."
    )
    const retry = screen.getByRole("button", { name: "Retry" })
    expect(fireEvent.keyDown(retry, { key: "Enter", repeat: true })).toBe(false)
    fireEvent.click(retry)
    expect(state.retryIncoming).toHaveBeenCalledOnce()
  })

  it("hides an empty invitation inbox", async () => {
    state.incoming = successQuery([])
    mount()
    await screen.findByText("Subscribe to a Space")
    expect(screen.queryByText("Shared with you")).toBeNull()
  })
})

describe("Search history", () => {
  const section = () =>
    screen.queryByRole("heading", { name: "Search history" })
  const mount = (view?: "sharing" | "encryption") =>
    render(() => (
      <QueryClientProvider client={new QueryClient()}>
        <KnowledgeGraphsTabContent view={view} />
      </QueryClientProvider>
    ))
  afterEach(() => {
    state.graph = {}
    state.graphsPending = false
    state.otherGraphs = []
  })

  it("can be cleared for the Personal Space", async () => {
    mount()
    await waitFor(() => expect(section()).toBeInTheDocument())
  })

  // Clearing only reaches the Personal Space, so offering it next to another
  // Space would promise something it does not do.
  it.each([
    ["an organization's main Space", { companyID: "org", mode: "company" }],
    ["a Space of my own", { isMain: false, appID: "mine" }],
    ["a Space shared with me", { isMain: false, mode: "subscription" }],
  ])("is not offered for %s", async (_, graph) => {
    state.graph = graph
    mount()
    // The rest of the page is there, so the section is left out, not late.
    expect(
      await screen.findAllByText(/^Space (adoption|sharing)$/)
    ).not.toHaveLength(0)
    expect(section()).not.toBeInTheDocument()
  })

  it("is not offered for a main Space an organization took over", async () => {
    state.otherGraphs = [
      {
        alias: "org",
        kgID: "user_memories_test-uid",
        mode: "company",
        role: "owner",
        isMain: true,
        appID: "",
        companyID: "org",
        canRead: true,
        canWrite: true,
      },
    ]
    mount()
    expect(
      await screen.findAllByText(/^Space (adoption|sharing)$/)
    ).not.toHaveLength(0)
    expect(section()).not.toBeInTheDocument()
  })

  it("is not offered while access is unknown or in the encryption view", async () => {
    state.graphsPending = true
    mount()
    expect(section()).not.toBeInTheDocument()
    cleanup()
    state.graphsPending = false
    mount("encryption")
    expect(await screen.findByText("Encryption panel")).toBeInTheDocument()
    expect(section()).not.toBeInTheDocument()
  })
})

describe("workflows that receive searches", () => {
  const note = /Workflows in this Space receive the text of searches/
  const mount = () =>
    render(() => (
      <QueryClientProvider client={new QueryClient()}>
        <KnowledgeGraphsTabContent />
      </QueryClientProvider>
    ))
  afterEach(() => {
    state.graph = {}
  })

  it("says so to a guest who cannot manage the Space", async () => {
    state.graph = {
      searchWorkflows: true,
      isMain: false,
      mode: "shared",
      role: "viewer",
      canWrite: false,
    }
    mount()
    expect(await screen.findByText(note)).toBeInTheDocument()
  })

  it("says nothing when no workflow receives searches", async () => {
    mount()
    expect(await screen.findByText("Space adoption")).toBeInTheDocument()
    expect(screen.queryByText(note)).not.toBeInTheDocument()
  })
})

describe("Subscribe to a Space", () => {
  const notFound = () =>
    Object.assign(new Error("not found"), { cause: { status: 404 } })
  const field = () => screen.findByLabelText("Space handle to subscribe to")
  const mount = () =>
    render(() => (
      <QueryClientProvider client={new QueryClient()}>
        <KnowledgeGraphsTabContent />
      </QueryClientProvider>
    ))
  const type = (input: HTMLElement, value: string) => {
    fireEvent.input(input, { target: { value } })
    flush()
  }
  const subscribe = () =>
    fireEvent.click(screen.getByRole("button", { name: "Subscribe" }))

  it("keeps an unknown handle's error on the field until it is edited", async () => {
    mockSubscribe.mockRejectedValue(notFound())
    mount()
    const input = await field()
    type(input, "@nobody")
    subscribe()

    const alert = await screen.findByText("No public Space with that handle.")
    expect(alert).toHaveAttribute("role", "alert")
    expect(input).toHaveAttribute("aria-invalid", "true")
    expect(input).toHaveAttribute("aria-describedby", alert.id)
    expect(input).toHaveValue("@nobody")

    type(input, "@nobod")
    await waitFor(() => expect(input).not.toHaveAttribute("aria-invalid"))
    expect(input).not.toHaveAttribute("aria-describedby")
    expect(alert).not.toBeInTheDocument()
  })

  it("does not flag a handle typed after the failed one was sent", async () => {
    let fail = (_error: Error) => {}
    const request = new Promise((_, reject) => {
      fail = reject
    })
    mockSubscribe.mockReturnValue(request)
    mount()
    const input = await field()
    type(input, "@nobody")
    subscribe()
    type(input, "@minos")
    expect(mockSubscribe).toHaveBeenCalledWith("nobody")
    fail(notFound())
    // Same chain as the component's, queued later, so its handler has run.
    await request.then(() => {}).catch(() => {})
    flush()

    expect(input).not.toHaveAttribute("aria-invalid")
    expect(
      screen.queryByText("No public Space with that handle.")
    ).not.toBeInTheDocument()
  })
})

describe("GraphIdentity", () => {
  it("says an archived Space was archived, not that sharing stopped", () => {
    render(() => (
      <GraphIdentity
        graph={subscription({ graphEnabled: false, graphArchived: true })}
      />
    ))

    expect(screen.getByText("Archived")).toBeInTheDocument()
    expect(
      screen.getByText(/Its owner archived this Space/)
    ).toBeInTheDocument()
    expect(screen.queryByText("No access")).not.toBeInTheDocument()
    expect(screen.queryByText(/stopped sharing/)).not.toBeInTheDocument()
    expect(screen.queryByText("Closed matters")).not.toBeInTheDocument()
  })

  it("keeps the stopped-sharing notice for a Space that is not archived", () => {
    render(() => (
      <GraphIdentity graph={subscription({ graphEnabled: false })} />
    ))

    expect(screen.getByText("No access")).toBeInTheDocument()
    expect(screen.getByText(/stopped sharing/)).toBeInTheDocument()
    expect(screen.queryByText("Archived")).not.toBeInTheDocument()
  })

  it("shows the description of an enabled subscription", () => {
    render(() => <GraphIdentity graph={subscription({})} />)

    expect(screen.getByText("Closed matters")).toBeInTheDocument()
    expect(screen.queryByText("Archived")).not.toBeInTheDocument()
    expect(screen.queryByText("No access")).not.toBeInTheDocument()
  })
})

const renderPanel = (kg = "") => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(() => (
    <QueryClientProvider client={queryClient}>
      <GraphSharingPanel kg={() => kg} />
    </QueryClientProvider>
  ))
}

describe("canEditVisibility", () => {
  it("blocks all writes until the sharing-settings read succeeds", () => {
    expect(
      canEditVisibility({
        kg: "",
        settingsReady: false,
        sharesReady: true,
      })
    ).toBe(false)
    expect(
      canEditVisibility({
        kg: "app-1",
        settingsReady: false,
        sharesReady: true,
      })
    ).toBe(false)
  })

  it("also requires friend shares for main memory (private flow revokes them)", () => {
    expect(
      canEditVisibility({
        kg: "",
        settingsReady: true,
        sharesReady: false,
      })
    ).toBe(false)
    expect(
      canEditVisibility({
        kg: "",
        settingsReady: true,
        sharesReady: true,
      })
    ).toBe(true)
  })

  it("does not gate groups on friend shares (groups never touch them)", () => {
    expect(
      canEditVisibility({
        kg: "app-1",
        settingsReady: true,
        sharesReady: false,
      })
    ).toBe(true)
  })
})

describe("GraphSharingPanel", () => {
  beforeEach(() => {
    state.settings = pendingQuery()
    state.friendShares = pendingQuery()
    mockUpdateSettingsMutate.mockClear()
    mockRevokeFriendShareMutate.mockClear()
    mockShowConfirmationDialog.mockClear()
  })

  it("disables visibility buttons and fires zero mutations while settings are pending", () => {
    state.friendShares = successQuery<FriendShare[]>([])

    renderPanel("")

    for (const name of ["Private", "Specific friends", "Public"]) {
      const radio = screen.getByRole("radio", { name })
      expect(radio).toBeDisabled()
      fireEvent.click(radio)
      flush()
    }

    expect(mockUpdateSettingsMutate).not.toHaveBeenCalled()
    expect(mockRevokeFriendShareMutate).not.toHaveBeenCalled()
  })

  it("fires zero mutations while the settings read is in error", () => {
    state.settings = errorQuery<SharingSettings>()
    state.friendShares = successQuery<FriendShare[]>([])

    renderPanel("")

    fireEvent.click(screen.getByRole("radio", { name: "Public" }))
    flush()

    expect(mockUpdateSettingsMutate).not.toHaveBeenCalled()
  })

  it("keeps retained settings usable after a background refetch error", () => {
    state.settings = errorQuery<SharingSettings>({
      publicSubscriptionsEnabled: false,
      title: "Retained title",
      description: "Retained description",
    })
    state.friendShares = errorQuery<FriendShare[]>([])

    renderPanel("")

    const publicRadio = screen.getByRole("radio", { name: "Public" })
    expect(publicRadio).not.toBeDisabled()
    fireEvent.click(publicRadio)
    flush()

    expect(mockUpdateSettingsMutate).toHaveBeenCalledWith({
      publicSubscriptionsEnabled: true,
      title: "Retained title",
      description: "Retained description",
    })
  })

  it("blocks the make-private flow (and any settings write) before friend shares load", () => {
    // Public workspace so "Private" is a real state change; shares still pending
    // means the revoke list is an empty pending-derived default.
    state.settings = successQuery<SharingSettings>({
      publicSubscriptionsEnabled: true,
      title: "Keep title",
      description: "Keep description",
    })
    state.friendShares = pendingQuery()

    renderPanel("")

    const privateRadio = screen.getByRole("radio", { name: "Private" })
    expect(privateRadio).toBeDisabled()
    fireEvent.click(privateRadio)
    flush()

    expect(mockUpdateSettingsMutate).not.toHaveBeenCalled()
    expect(mockRevokeFriendShareMutate).not.toHaveBeenCalled()
    expect(mockShowConfirmationDialog).not.toHaveBeenCalled()
  })

  it("echoes the loaded title/description when toggling public after settings succeed", () => {
    state.settings = successQuery<SharingSettings>({
      publicSubscriptionsEnabled: false,
      title: "Keep title",
      description: "Keep description",
    })
    state.friendShares = successQuery<FriendShare[]>([])

    renderPanel("")

    fireEvent.click(screen.getByRole("radio", { name: "Public" }))
    flush()

    expect(mockUpdateSettingsMutate).toHaveBeenCalledTimes(1)
    expect(mockUpdateSettingsMutate).toHaveBeenCalledWith({
      publicSubscriptionsEnabled: true,
      title: "Keep title",
      description: "Keep description",
    })
  })

  it("requires explicit consent for the entire Personal Space and named friend", async () => {
    state.settings = successQuery<SharingSettings>({
      publicSubscriptionsEnabled: false,
      title: "",
      description: "",
    })
    state.friendShares = successQuery<FriendShare[]>([])
    renderPanel()
    // Said before any choice, because going public asks nothing.
    const history =
      "This includes chat history saved from apps you've connected."
    expect(
      screen.getByText(history, { exact: false, selector: "p" })
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole("radio", { name: "Specific friends" }))
    flush()
    const input = screen.getByRole("textbox")
    fireEvent.input(input, { target: { value: "@maya" } })
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Review access" }))
    expect(mockShare).not.toHaveBeenCalled()
    const dialog = mockShowConfirmationDialog.mock.calls[0][0]
    expect(dialog.title).toContain("entire Personal Space")
    expect(dialog.content).toContain("@maya")
    expect(dialog.content).toContain("future")
    expect(dialog.content).toContain(history)
    expect(dialog.content).toContain("Revoke")
    fireEvent.input(input, { target: { value: "@other" } })
    flush()
    await dialog.onConfirm()
    expect(mockShare).not.toHaveBeenCalled()
    fireEvent.input(input, { target: { value: "@maya" } })
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Review access" }))
    await mockShowConfirmationDialog.mock.calls[1][0].onConfirm()
    expect(mockShare).toHaveBeenCalledWith("maya")
  })

  it("revokes each loaded friend share via the confirmed make-private flow", () => {
    state.settings = successQuery<SharingSettings>({
      publicSubscriptionsEnabled: true,
      title: "Keep title",
      description: "Keep description",
    })
    state.friendShares = successQuery<FriendShare[]>([
      { friendUsername: "amy" },
    ])

    renderPanel("")

    fireEvent.click(screen.getByRole("radio", { name: "Private" }))
    flush()

    expect(mockShowConfirmationDialog).toHaveBeenCalledTimes(1)
    const options = mockShowConfirmationDialog.mock.calls[0][0]
    options.onConfirm()

    expect(mockUpdateSettingsMutate).toHaveBeenCalledWith({
      publicSubscriptionsEnabled: false,
      title: "Keep title",
      description: "Keep description",
    })
    expect(mockRevokeFriendShareMutate).toHaveBeenCalledWith("amy")
  })

  it("lets a group toggle visibility once settings load, without waiting on friend shares", () => {
    state.settings = successQuery<SharingSettings>({
      publicSubscriptionsEnabled: false,
      title: "Group title",
      description: "Group description",
    })
    state.friendShares = pendingQuery()

    renderPanel("app-1")

    fireEvent.click(screen.getByRole("radio", { name: "Public" }))
    flush()

    expect(mockUpdateSettingsMutate).toHaveBeenCalledWith({
      publicSubscriptionsEnabled: true,
      title: "Group title",
      description: "Group description",
    })
  })
})
