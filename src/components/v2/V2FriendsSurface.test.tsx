import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import V2FriendsSurface, { V2FriendsSidebarDirectory } from "./V2FriendsSurface"

const mocks = vi.hoisted(() => ({
  selectedFriendshipId: null as number | null,
  isDesktop: false,
  friendsView: "contacts" as "contacts" | "explore",
  friendsSearchQuery: "",
  openFriend: vi.fn(),
  openFriends: vi.fn(),
  openSearch: vi.fn(),
  clearFriendSelection: vi.fn(),
  openSettings: vi.fn(),
  setFriendsSearchQuery: vi.fn(),
  friendRequests: [] as unknown[],
  acceptMutate: vi.fn(),
  removeMutate: vi.fn(),
  removeMutateAsync: vi.fn(),
  sendRequestMutateAsync: vi.fn(),
  userSearchResults: [] as unknown[],
}))

const friendship = {
  id: 7,
  status: "accepted",
  direction: "outgoing",
  requester: {
    uid: "me",
    username: "alan",
    firstName: "Alan",
    lastName: "Gothard",
  },
  friend: {
    uid: "maya",
    username: "maya",
    firstName: "Maya",
    lastName: "Rivera",
  },
  createdAt: "2026-07-20T12:00:00Z",
  updatedAt: "2026-07-20T12:00:00Z",
}

vi.mock("@/hooks/useMediaQuery", () => ({
  useMediaQuery: () => () => mocks.isDesktop,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({
      uid: "me",
      displayName: "Alan Gothard",
      email: "alan@example.com",
    }),
  }),
}))

vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    friendsView: () => mocks.friendsView,
    friendsSearchQuery: () => mocks.friendsSearchQuery,
    selectedFriendshipId: () => mocks.selectedFriendshipId,
    openFriend: mocks.openFriend,
    openFriends: mocks.openFriends,
    openSearch: mocks.openSearch,
    clearFriendSelection: mocks.clearFriendSelection,
    openSettings: mocks.openSettings,
    setFriendsSearchQuery: mocks.setFriendsSearchQuery,
  }),
}))

vi.mock("@/hooks/useFriends", () => ({
  useFriends: () => ({
    data: [friendship],
    isError: false,
    isLoading: false,
    isPending: false,
  }),
  useFriendRequests: () => ({
    data: mocks.friendRequests,
    isError: false,
    isLoading: false,
    isPending: false,
  }),
  useAcceptFriendRequest: () => ({ mutate: mocks.acceptMutate }),
  useRemoveFriend: () => ({
    isPending: false,
    mutate: mocks.removeMutate,
    mutateAsync: mocks.removeMutateAsync,
  }),
  useSendFriendRequest: () => ({
    isPending: false,
    mutateAsync: mocks.sendRequestMutateAsync,
  }),
  useUserSearch: () => ({
    data: mocks.userSearchResults,
    isError: false,
    isLoading: false,
    isPending: false,
  }),
}))

describe("V2FriendsSurface", () => {
  afterEach(() => {
    mocks.selectedFriendshipId = null
    mocks.isDesktop = false
    mocks.friendsView = "contacts"
    mocks.friendsSearchQuery = ""
    mocks.friendRequests = []
    mocks.userSearchResults = []
    mocks.sendRequestMutateAsync.mockResolvedValue(undefined)
    vi.clearAllMocks()
  })

  it("keeps discovery inside the Friends surface", async () => {
    const { container } = render(() => <V2FriendsSurface />)

    expect(screen.getByRole("heading", { name: "My Card" })).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: /Alan Gothard/ })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("tablist", { name: "Friends views" })
    ).toBeInTheDocument()
    expect(
      container
        .querySelector(".v2-friends-header")
        ?.querySelector('[role="tablist"]')
    ).not.toBeNull()
    expect(container.querySelector(".v2-friends-header-title")).toBeNull()
    expect(
      screen
        .getByRole("button", { name: "Add friend" })
        .querySelector('[data-v2-icon="plus"]')
    ).not.toBeNull()
    expect(screen.getByRole("tab", { name: "Friends" })).toHaveAttribute(
      "aria-selected",
      "true"
    )
    expect(screen.getByRole("tab", { name: "For You" })).toBeInTheDocument()
    const sortButton = screen.getByRole("button", { name: "Sort descending" })
    expect(
      sortButton.querySelector('[data-v2-icon="friends-sort-ascending"]')
    ).toHaveAttribute("data-v2-provided-icon", "friends-sort-a-to-z")

    await fireEvent.click(sortButton)
    expect(screen.getByRole("button", { name: "Sort ascending" })).toBe(
      sortButton
    )
    expect(
      sortButton.querySelector('[data-v2-icon="friends-sort-descending"]')
    ).toHaveAttribute("data-v2-provided-icon", "friends-sort-z-to-a")

    await fireEvent.click(screen.getByRole("tab", { name: "For You" }))
    expect(mocks.openFriends).toHaveBeenCalledWith("explore")

    await fireEvent.click(
      screen.getByRole("button", { name: "Open Alan Gothard profile" })
    )
    expect(mocks.openSettings).toHaveBeenCalledWith("general")

    await fireEvent.click(screen.getByRole("button", { name: /Maya Rivera/ }))
    expect(mocks.openFriend).toHaveBeenCalledWith(7)
  })

  it("keeps friend discovery in the Friends sidebar header", async () => {
    render(() => <V2FriendsSidebarDirectory />)

    expect(screen.getByText("People you know")).toBeInTheDocument()
    await fireEvent.click(screen.getByRole("button", { name: "Find friends" }))
    expect(mocks.openFriends).toHaveBeenCalledWith("explore")
    expect(mocks.openSearch).not.toHaveBeenCalled()
  })

  it("does not offer to add the signed-in user", () => {
    mocks.friendsView = "explore"
    mocks.friendsSearchQuery = "river"
    mocks.userSearchResults = [
      {
        uid: "me",
        username: "alan",
        firstName: "Alan",
        lastName: "Gothard",
      },
      {
        uid: "river",
        username: "rivertan",
        firstName: "River",
        lastName: "Tan",
      },
    ]

    render(() => <V2FriendsSidebarDirectory />)

    expect(
      screen.getByRole("searchbox", { name: "Search Ditto profiles" })
    ).toHaveValue("river")

    expect(
      screen.queryByRole("button", {
        name: "Send friend request to Alan Gothard",
      })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole("button", {
        name: "Send friend request to River Tan",
      })
    ).toBeInTheDocument()
  })

  it("changes Connect to Sent after a friend request succeeds", async () => {
    mocks.friendsView = "explore"
    mocks.friendsSearchQuery = "river"
    mocks.userSearchResults = [
      {
        uid: "river",
        username: "rivertan",
        firstName: "River",
        lastName: "Tan",
      },
    ]

    render(() => <V2FriendsSidebarDirectory />)

    await fireEvent.click(
      screen.getByRole("button", {
        name: "Send friend request to River Tan",
      })
    )

    expect(mocks.sendRequestMutateAsync).toHaveBeenCalledWith({
      username: "rivertan",
    })
    await waitFor(() =>
      expect(
        screen.getByRole("button", {
          name: "Friend request sent to River Tan",
        })
      ).toHaveTextContent("Sent")
    )
    expect(
      screen.getByRole("button", {
        name: "Friend request sent to River Tan",
      })
    ).toBeDisabled()
  })

  it("shows existing outgoing friend requests as Sent", () => {
    mocks.friendsView = "explore"
    mocks.friendsSearchQuery = "river"
    mocks.friendRequests = [
      {
        id: 12,
        status: "pending",
        direction: "outgoing",
        requester: {
          uid: "me",
          username: "alan",
          firstName: "Alan",
          lastName: "Gothard",
        },
        friend: {
          uid: "river",
          username: "rivertan",
          firstName: "River",
          lastName: "Tan",
        },
      },
    ]
    mocks.userSearchResults = [
      {
        uid: "river",
        username: "rivertan",
        firstName: "River",
        lastName: "Tan",
      },
    ]

    render(() => <V2FriendsSidebarDirectory />)

    expect(
      screen.getByRole("button", {
        name: "Friend request sent to River Tan",
      })
    ).toHaveTextContent("Sent")
  })

  it("opens a real friend detail surface instead of dead action buttons", () => {
    mocks.isDesktop = true
    mocks.selectedFriendshipId = 7

    render(() => <V2FriendsSurface />)

    expect(
      screen.getByRole("heading", { name: "Maya Rivera" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: /Share profile/ })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Remove friend" })
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /Video/ })).toBeNull()
  })

  it("keeps the directory in the desktop sidebar until a friend is selected", () => {
    mocks.isDesktop = true

    render(() => <V2FriendsSurface />)

    expect(
      screen.getByRole("heading", { name: "Friend details" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("heading", { name: "Choose a friend" })
    ).toBeInTheDocument()
    expect(
      screen.getByText("Select someone in the sidebar to view their profile.")
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("searchbox", { name: "Search friends" })
    ).not.toBeInTheDocument()
    expect(screen.queryByRole("heading", { name: "My Card" })).toBeNull()
  })

  it("renders the mobile Friends hierarchy and wires real request actions", async () => {
    mocks.friendRequests = [
      {
        id: 11,
        status: "pending",
        direction: "incoming",
        requester: {
          uid: "noa",
          username: "noa",
          firstName: "Noa",
          lastName: "Chen",
        },
        friend: {
          uid: "noa",
          username: "noa",
          firstName: "Noa",
          lastName: "Chen",
        },
        createdAt: "2026-08-04T12:00:00Z",
        updatedAt: "2026-08-04T12:00:00Z",
      },
    ]

    const { container } = render(() => <V2FriendsSurface />)

    expect(screen.getByRole("heading", { name: "Friends" })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Open sidebar" })).toBeNull()
    expect(screen.getAllByRole("button", { name: "Add friend" })).toHaveLength(
      1
    )
    const requestsToggle = screen.getByRole("button", {
      name: "Friend Requests, 1 pending",
    })
    expect(requestsToggle).toHaveAttribute("aria-expanded", "false")
    expect(
      screen.getByRole("heading", { name: "All Friends" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("searchbox", { name: "Search friends" })
    ).not.toBeInTheDocument()
    expect(container.querySelectorAll(".v2-person-source-badge")).toHaveLength(
      1
    )

    expect(screen.queryByRole("button", { name: "Accept" })).toBeNull()

    await fireEvent.click(requestsToggle)
    expect(requestsToggle).toHaveAttribute("aria-expanded", "true")
    expect(container.querySelectorAll(".v2-person-source-badge")).toHaveLength(
      2
    )

    await fireEvent.click(requestsToggle)
    expect(requestsToggle).toHaveAttribute("aria-expanded", "false")
    expect(screen.queryByRole("button", { name: "Accept" })).toBeNull()

    await fireEvent.click(requestsToggle)
    expect(requestsToggle).toHaveAttribute("aria-expanded", "true")
    const accept = screen.getByRole("button", { name: "Accept" })
    const decline = screen.getByRole("button", { name: "Decline" })
    expect(accept).toHaveClass("is-accept")
    expect(decline).toHaveClass("is-dismiss")

    await fireEvent.click(accept)
    expect(mocks.acceptMutate).toHaveBeenCalledWith(11)

    await fireEvent.click(decline)
    expect(mocks.removeMutate).toHaveBeenCalledWith({
      friendshipId: 11,
      successMessage: "Friend request declined",
    })

    await fireEvent.click(screen.getByRole("button", { name: "Add friend" }))
    expect(mocks.openFriends).toHaveBeenCalledWith("explore")
  })
})
