/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Friendship } from "@/api/friends"
import FriendsTabContent from "./FriendsTabContent"

const mocks = vi.hoisted(() => ({
  friendsQuery: {
    data: [] as unknown[],
    isLoading: false,
    isPending: false,
    isError: false,
  },
  requestsQuery: {
    data: [] as unknown[],
    isLoading: false,
    isPending: false,
    isError: false,
  },
  searchQuery: {
    data: [] as unknown[],
    isLoading: false,
    isPending: false,
    isError: false,
  },
  memorySharingQuery: {
    data: [] as unknown[],
    isLoading: false,
    isPending: false,
    isError: false,
  },
  sendMutation: { mutate: vi.fn(), isPending: false },
  acceptMutation: { mutate: vi.fn(), isPending: false },
  removeMutation: { mutate: vi.fn(), isPending: false },
  requestMemoryShareMutation: { mutate: vi.fn(), isPending: false },
  approveMemoryShareMutation: { mutate: vi.fn(), isPending: false },
  declineMemoryShareMutation: { mutate: vi.fn(), isPending: false },
  revokeMemoryShareMutation: { mutate: vi.fn(), isPending: false },
  updateMemoryShareScopeMutation: { mutate: vi.fn(), isPending: false },
  showConfirmationDialog: vi.fn(),
}))

vi.mock("@/hooks/useFriends", () => ({
  useFriends: () => mocks.friendsQuery,
  useFriendRequests: () => mocks.requestsQuery,
  useUserSearch: () => mocks.searchQuery,
  useSendFriendRequest: () => mocks.sendMutation,
  useAcceptFriendRequest: () => mocks.acceptMutation,
  useRemoveFriend: () => mocks.removeMutation,
}))

vi.mock("@/hooks/useMemorySharing", () => ({
  useMemorySharingList: () => mocks.memorySharingQuery,
  useRequestMemoryShare: () => mocks.requestMemoryShareMutation,
  useApproveMemoryShare: () => mocks.approveMemoryShareMutation,
  useDeclineMemoryShare: () => mocks.declineMemoryShareMutation,
  useRevokeMemoryShare: () => mocks.revokeMemoryShareMutation,
  useUpdateMemoryShareScope: () => mocks.updateMemoryShareScopeMutation,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "me" }),
  }),
}))

vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({
    showConfirmationDialog: mocks.showConfirmationDialog,
    hideConfirmationDialog: vi.fn(),
  }),
}))

function makeFriendship(overrides: Partial<Friendship> = {}): Friendship {
  return {
    id: 1,
    status: "accepted",
    direction: "outgoing",
    requester: {
      uid: "me",
      username: "mayarivera",
      firstName: "Maya",
      lastName: "Rivera",
    },
    recipient: {
      uid: "friend-1",
      username: "jordanlee",
      firstName: "Jordan",
      lastName: "Lee",
    },
    friend: {
      uid: "friend-1",
      username: "jordanlee",
      firstName: "Jordan",
      lastName: "Lee",
    },
    friendEmail: null,
    createdAt: "2026-06-01T10:00:00Z",
    updatedAt: "2026-06-01T10:00:00Z",
    ...overrides,
  }
}

describe("FriendsTabContent", () => {
  beforeEach(() => {
    mocks.friendsQuery.data = []
    mocks.friendsQuery.isLoading = false
    mocks.friendsQuery.isPending = false
    mocks.friendsQuery.isError = false
    mocks.requestsQuery.data = []
    mocks.searchQuery.data = []
    mocks.memorySharingQuery.data = []
    mocks.sendMutation.mutate.mockReset()
    mocks.acceptMutation.mutate.mockReset()
    mocks.removeMutation.mutate.mockReset()
    mocks.requestMemoryShareMutation.mutate.mockReset()
    mocks.approveMemoryShareMutation.mutate.mockReset()
    mocks.declineMemoryShareMutation.mutate.mockReset()
    mocks.revokeMemoryShareMutation.mutate.mockReset()
    mocks.updateMemoryShareScopeMutation.mutate.mockReset()
    mocks.showConfirmationDialog.mockReset()
  })

  afterEach(() => {
    cleanup()
  })

  it("renders the add-friend search and the empty friends state", () => {
    render(() => <FriendsTabContent />)

    expect(screen.getByRole("combobox")).toBeInTheDocument()
    expect(
      screen.getByText(
        "No friends yet. Search for someone above to send a request."
      )
    ).toBeInTheDocument()
    expect(screen.queryByText("Requests")).toBeNull()
  })

  it("renders accepted friends with a remove confirmation", () => {
    mocks.friendsQuery.data = [makeFriendship()]

    render(() => <FriendsTabContent />)

    expect(screen.getByText("Jordan Lee")).toBeInTheDocument()
    expect(screen.getByText("@jordanlee")).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Remove" }))
    expect(mocks.showConfirmationDialog).toHaveBeenCalledOnce()
    expect(mocks.showConfirmationDialog.mock.calls[0][0]).toMatchObject({
      title: "Remove friend",
      variant: "destructive",
    })
  })

  it("renders incoming requests with accept and decline actions", () => {
    mocks.requestsQuery.data = [
      makeFriendship({
        id: 5,
        status: "pending",
        direction: "incoming",
        requester: {
          uid: "friend-2",
          username: "sampatel",
          firstName: "Sam",
          lastName: "Patel",
        },
        friend: {
          uid: "friend-2",
          username: "sampatel",
          firstName: "Sam",
          lastName: "Patel",
        },
      }),
    ]

    render(() => <FriendsTabContent />)

    expect(screen.getByText("Requests")).toBeInTheDocument()
    expect(screen.getByText("Sam Patel")).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Accept" }))
    expect(mocks.acceptMutation.mutate).toHaveBeenCalledWith(5)

    fireEvent.click(screen.getByRole("button", { name: "Decline" }))
    expect(mocks.removeMutation.mutate).toHaveBeenCalledWith({
      friendshipId: 5,
      successMessage: "Friend request declined",
    })
  })

  it("renders outgoing requests with a cancel action", () => {
    mocks.requestsQuery.data = [
      makeFriendship({ id: 9, status: "pending", direction: "outgoing" }),
    ]

    render(() => <FriendsTabContent />)

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    expect(mocks.removeMutation.mutate).toHaveBeenCalledWith({
      friendshipId: 9,
      successMessage: "Friend request canceled",
    })
  })

  it("shows search results in the listbox and sends a request on selection", async () => {
    mocks.searchQuery.data = [
      {
        uid: "friend-3",
        username: "rivertan",
        firstName: "River",
        lastName: "Tan",
      },
    ]

    render(() => <FriendsTabContent />)

    const input = screen.getByRole("combobox")
    fireEvent.focus(input)
    fireEvent.input(input, { target: { value: "river" } })

    const option = await screen.findByRole("option")
    expect(option).toHaveTextContent("@rivertan")
    expect(option).toHaveTextContent("River Tan")

    fireEvent.click(option)
    expect(mocks.sendMutation.mutate).toHaveBeenCalledWith({
      username: "rivertan",
    })
  })

  it("offers an email invite when the input is an email with no results", async () => {
    render(() => <FriendsTabContent />)

    const input = screen.getByRole("combobox")
    fireEvent.focus(input)
    fireEvent.input(input, { target: { value: "new.friend@example.com" } })

    const option = await screen.findByRole("option")
    expect(option).toHaveTextContent("Invite new.friend@example.com")

    fireEvent.click(option)
    expect(mocks.sendMutation.mutate).toHaveBeenCalledWith({
      email: "new.friend@example.com",
    })
  })
})
