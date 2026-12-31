import { flush } from "solid-js"
/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { createStore } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Friendship } from "@/api/friends"
import FriendsTabContent from "./FriendsTabContent"

const mocks = vi.hoisted(() => ({
  friendsQuery: {
    data: [] as unknown[],
    isLoading: false,
    isPending: false,
    isSuccess: true,
    isRefetchError: false,
    isError: false,
  },
  requestsQuery: {
    data: [] as unknown[],
    isLoading: false,
    isPending: false,
    isSuccess: true,
    isRefetchError: false,
    isError: false,
  },
  searchQuery: {
    data: [] as unknown[],
    isLoading: false,
    isPending: false,
    isSuccess: true,
    isRefetchError: false,
    isError: false,
  },
  sendMutation: { mutate: vi.fn(), isPending: false },
  acceptMutation: { mutate: vi.fn(), isPending: false },
  removeMutation: { mutate: vi.fn(), isPending: false },
  showConfirmationDialog: vi.fn(),
  authUser: { uid: "me" } as { uid: string } | null,
}))

let friendsQueryOverride: typeof mocks.friendsQuery | undefined
let requestsQueryOverride: typeof mocks.requestsQuery | undefined
let authUserAccessor = () => mocks.authUser

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => authUserAccessor() }),
}))

vi.mock("@/hooks/useFriends", () => ({
  useFriends: () => friendsQueryOverride ?? mocks.friendsQuery,
  useFriendRequests: () => requestsQueryOverride ?? mocks.requestsQuery,
  useUserSearch: () => mocks.searchQuery,
  useSendFriendRequest: () => mocks.sendMutation,
  useAcceptFriendRequest: () => mocks.acceptMutation,
  useRemoveFriend: () => mocks.removeMutation,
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
    mocks.sendMutation.mutate.mockReset()
    mocks.acceptMutation.mutate.mockReset()
    mocks.removeMutation.mutate.mockReset()
    mocks.showConfirmationDialog.mockReset()
    mocks.authUser = { uid: "me" }
    friendsQueryOverride = undefined
    requestsQueryOverride = undefined
    authUserAccessor = () => mocks.authUser
  })

  afterEach(() => {
    cleanup()
  })

  it("renders the add-friend search and the empty friends state", () => {
    render(() => <FriendsTabContent />)

    expect(screen.getByRole("combobox")).toBeInTheDocument()
    expect(screen.getByText("No friends yet")).toBeInTheDocument()
    expect(
      screen.getByText("Search for someone above to send a request.")
    ).toBeInTheDocument()
    expect(screen.queryByText("Requests")).toBeNull()
  })

  it("renders accepted friends with a remove confirmation", () => {
    mocks.friendsQuery.data = [makeFriendship()]

    render(() => <FriendsTabContent />)

    expect(screen.getByText("Jordan Lee")).toBeInTheDocument()
    expect(screen.getByText("@jordanlee")).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Remove" }))
    flush()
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
    flush()
    expect(mocks.acceptMutation.mutate).toHaveBeenCalledWith(5)

    fireEvent.click(screen.getByRole("button", { name: "Decline" }))
    flush()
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
    flush()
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
    flush()
    fireEvent.input(input, { target: { value: "river" } })
    flush()

    const option = await screen.findByRole("option")
    expect(option).toHaveTextContent("@rivertan")
    expect(option).toHaveTextContent("River Tan")

    fireEvent.click(option)
    flush()
    expect(mocks.sendMutation.mutate).toHaveBeenCalledWith({
      username: "rivertan",
    })
  })

  it("does not send to the previous match while a new search is pending", async () => {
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
    await fireEvent.input(input, { target: { value: "river" } })
    expect(await screen.findByRole("option")).toBeVisible()
    await fireEvent.input(input, { target: { value: "sam" } })
    await fireEvent.keyDown(input, { key: "Enter" })
    expect(mocks.sendMutation.mutate).not.toHaveBeenCalled()
    expect(screen.queryByRole("option")).toBeNull()
  })

  it("offers an email invite when the input is an email with no results", async () => {
    render(() => <FriendsTabContent />)

    const input = screen.getByRole("combobox")
    fireEvent.focus(input)
    flush()
    fireEvent.input(input, { target: { value: "new.friend@example.com" } })
    flush()

    const option = await screen.findByRole("option")
    expect(option).toHaveTextContent("Invite new.friend@example.com")

    fireEvent.click(option)
    flush()
    expect(mocks.sendMutation.mutate).toHaveBeenCalledWith({
      email: "new.friend@example.com",
    })
  })

  it("retains same-ID rows through updates but clears them on auth scope change", async () => {
    const [authUser, setAuthUser] = createSignal<{ uid: string } | null>({
      uid: "user-a",
    })
    authUserAccessor = authUser
    const [query, setQuery] = createStore({
      data: [makeFriendship()],
      isLoading: false,
      isPending: false,
      isSuccess: true,
      isRefetchError: false,
      isError: false,
      error: undefined as unknown,
    })
    friendsQueryOverride = query
    render(() => <FriendsTabContent />)

    const row = screen.getByText("Jordan Lee").closest("li")
    expect(row).not.toBeNull()
    setQuery((state) => {
      state.data[0].friend!.firstName = "Jordan Updated"
    })
    flush()
    await waitFor(() =>
      expect(screen.getByText("Jordan Updated Lee")).toBeInTheDocument()
    )
    expect(screen.getByText("Jordan Updated Lee").closest("li")).toBe(row)

    setAuthUser({ uid: "user-b" })
    flush()
    await waitFor(() =>
      expect(screen.queryByText("Jordan Updated Lee")).toBeNull()
    )
  })

  it("clears retained rows when the current scope loses authorization", async () => {
    const [query, setQuery] = createStore({
      data: [makeFriendship()],
      isLoading: false,
      isPending: false,
      isSuccess: true,
      isRefetchError: false,
      isError: false,
      error: undefined as unknown,
    })
    friendsQueryOverride = query
    render(() => <FriendsTabContent />)
    expect(screen.getByText("Jordan Lee")).toBeInTheDocument()

    setQuery((state) => {
      state.isError = true
    })
    flush()
    setQuery((state) => {
      state.error = new Error("HTTP 403")
    })
    flush()
    await waitFor(() => expect(screen.queryByText("Jordan Lee")).toBeNull())
  })

  it("clears both private collections when either endpoint loses authorization", async () => {
    const [friends, setFriends] = createStore({
      data: [makeFriendship()],
      isLoading: false,
      isPending: false,
      isSuccess: true,
      isRefetchError: false,
      isError: false,
      error: undefined as unknown,
    })
    const [requests] = createStore({
      data: [{ ...makeFriendship(), id: "request-1", direction: "incoming" }],
      isLoading: false,
      isPending: false,
      isSuccess: true,
      isRefetchError: false,
      isError: false,
      error: undefined as unknown,
    })
    friendsQueryOverride = friends
    requestsQueryOverride = requests
    render(() => <FriendsTabContent />)

    expect(screen.getAllByText("Jordan Lee")).toHaveLength(2)
    expect(
      screen.getByLabelText("Incoming friend requests")
    ).toBeInTheDocument()

    setFriends((state) => {
      state.isError = true
    })
    flush()
    setFriends((state) => {
      state.error = new Error("HTTP 401")
    })
    flush()

    await waitFor(() => {
      expect(screen.queryAllByText("Jordan Lee")).toHaveLength(0)
      expect(screen.queryByLabelText("Incoming friend requests")).toBeNull()
    })
  })
})
