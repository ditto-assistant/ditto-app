/// <reference lib="dom" />
import { fireEvent, render, screen } from "@solidjs/testing-library"
import type { JSX } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { AppResponse } from "@/api/appStore"

// Minimal query shapes: only the fields the component reads. Mutable module
// state, reset in beforeEach and configured per test before render.
type MockQuery<T> = {
  isPending: boolean
  isLoading: boolean
  isSuccess: boolean
  isError: boolean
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
  mockShowConfirmationDialog,
  mutationStub,
} = vi.hoisted(() => {
  const pendingQuery = <T,>(): MockQuery<T> => ({
    isPending: true,
    isLoading: true,
    isSuccess: false,
    isError: false,
    data: undefined,
  })
  const successQuery = <T,>(data: T): MockQuery<T> => ({
    isPending: false,
    isLoading: false,
    isSuccess: true,
    isError: false,
    data,
  })
  const errorQuery = <T,>(data?: T): MockQuery<T> => ({
    isPending: false,
    isLoading: false,
    isSuccess: false,
    isError: true,
    data,
  })
  return {
    pendingQuery,
    successQuery,
    errorQuery,
    state: {
      settings: pendingQuery<SharingSettings>(),
      friendShares: pendingQuery<FriendShare[]>(),
    },
    mockUpdateSettingsMutate: vi.fn(),
    mockRevokeFriendShareMutate: vi.fn(),
    mockShowConfirmationDialog: vi.fn(),
    mutationStub: () => ({ mutate: vi.fn(), isPending: false }),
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

vi.mock("sonner-solid", () => ({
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
  useShareKnowledgeGraphWithFriend: mutationStub,
  useDismissKnowledgeGraphShare: mutationStub,
  useKnowledgeGraphSharesToMe: () => pendingQuery(),
  useKnowledgeGraphSubscribers: () => pendingQuery(),
  useKnowledgeGraphSubscriptions: () => pendingQuery(),
  useSubscribableGraphSearch: () => pendingQuery(),
  useSubscribeKnowledgeGraph: mutationStub,
  useUnsubscribeKnowledgeGraph: mutationStub,
}))

vi.mock("@/hooks/useAppStore", () => ({
  useGraphs: () => pendingQuery(),
  useCompanyGraphs: () => pendingQuery(),
  useGraphShares: () => pendingQuery(),
  useRenameGraphSlug: mutationStub,
  useRevokeGraphShare: mutationStub,
  useShareGraph: mutationStub,
}))

vi.mock("@/hooks/useCompanies", () => ({
  useCompanies: () => pendingQuery(),
}))

vi.mock("@/hooks/useAccessibleKnowledgeGraphs", () => ({
  useAccessibleKnowledgeGraphs: () => pendingQuery(),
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
  activeGraphAlias: () => "",
}))

vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({
    showConfirmationDialog: mockShowConfirmationDialog,
  }),
}))

vi.mock("@/components/GraphSwitcher", () => ({
  default: () => null,
}))

vi.mock("@/components/UsernameAutocomplete", () => ({
  UsernameAutocomplete: (props: { value: string }) => (
    <input value={props.value} />
  ),
}))

vi.mock("@/components/modals/Settings/DedicatedGraphsSection", () => ({
  default: () => null,
}))

import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import {
  canEditVisibility,
  GraphSharingPanel,
  retainedOwnedGraphs,
} from "@/components/modals/Settings/KnowledgeGraphsTabContent"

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

describe("retainedOwnedGraphs", () => {
  const graphs = [
    { appID: "a", archived: false },
    { appID: "b", archived: true },
  ] as AppResponse[]

  it("returns [] while pending without touching data", () => {
    expect(retainedOwnedGraphs({ isPending: true, data: undefined })).toEqual(
      []
    )
  })

  it("filters archived graphs on success", () => {
    expect(
      retainedOwnedGraphs({ isPending: false, data: { graphs } }).map(
        (g) => g.appID
      )
    ).toEqual(["a"])
  })

  it("keeps retained data when a background refetch fails (error status)", () => {
    // TanStack retains .data on a failed refetch; isPending stays false.
    expect(
      retainedOwnedGraphs({ isPending: false, data: { graphs } }).map(
        (g) => g.appID
      )
    ).toEqual(["a"])
  })

  it("returns [] on a cold error with no data", () => {
    expect(retainedOwnedGraphs({ isPending: false, data: undefined })).toEqual(
      []
    )
  })
})

describe("canEditVisibility", () => {
  it("blocks all writes until the sharing-settings read succeeds", () => {
    expect(
      canEditVisibility({
        kg: "",
        settingsSucceeded: false,
        sharesSucceeded: true,
      })
    ).toBe(false)
    expect(
      canEditVisibility({
        kg: "app-1",
        settingsSucceeded: false,
        sharesSucceeded: true,
      })
    ).toBe(false)
  })

  it("also requires friend shares for main memory (private flow revokes them)", () => {
    expect(
      canEditVisibility({
        kg: "",
        settingsSucceeded: true,
        sharesSucceeded: false,
      })
    ).toBe(false)
    expect(
      canEditVisibility({
        kg: "",
        settingsSucceeded: true,
        sharesSucceeded: true,
      })
    ).toBe(true)
  })

  it("does not gate groups on friend shares (groups never touch them)", () => {
    expect(
      canEditVisibility({
        kg: "app-1",
        settingsSucceeded: true,
        sharesSucceeded: false,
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
    }

    expect(mockUpdateSettingsMutate).not.toHaveBeenCalled()
    expect(mockRevokeFriendShareMutate).not.toHaveBeenCalled()
  })

  it("fires zero mutations while the settings read is in error", () => {
    state.settings = errorQuery<SharingSettings>()
    state.friendShares = successQuery<FriendShare[]>([])

    renderPanel("")

    fireEvent.click(screen.getByRole("radio", { name: "Public" }))

    expect(mockUpdateSettingsMutate).not.toHaveBeenCalled()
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

    expect(mockUpdateSettingsMutate).toHaveBeenCalledTimes(1)
    expect(mockUpdateSettingsMutate).toHaveBeenCalledWith({
      publicSubscriptionsEnabled: true,
      title: "Keep title",
      description: "Keep description",
    })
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

    expect(mockUpdateSettingsMutate).toHaveBeenCalledWith({
      publicSubscriptionsEnabled: true,
      title: "Group title",
      description: "Group description",
    })
  })
})
