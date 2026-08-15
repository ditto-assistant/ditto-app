import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import V2FriendsSurface, { V2FriendsSidebarDirectory } from "./V2FriendsSurface"

const mocks = vi.hoisted(() => ({
  selectedFriendshipId: null as number | null,
  isDesktop: false,
  friendsView: "contacts" as "contacts" | "explore",
  openFriend: vi.fn(),
  openFriends: vi.fn(),
  openSearch: vi.fn(),
  clearFriendSelection: vi.fn(),
  openSettings: vi.fn(),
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

vi.mock("@/components/v2/V2ProfileMenu", () => ({
  default: (props: { label?: string }) => (
    <button type="button" aria-label={props.label ?? "Open sidebar"}>
      Sidebar
    </button>
  ),
}))

vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    friendsView: () => mocks.friendsView,
    selectedFriendshipId: () => mocks.selectedFriendshipId,
    openFriend: mocks.openFriend,
    openFriends: mocks.openFriends,
    openSearch: mocks.openSearch,
    clearFriendSelection: mocks.clearFriendSelection,
    openSettings: mocks.openSettings,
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
    mocks.friendRequests = []
    mocks.userSearchResults = []
    mocks.sendRequestMutateAsync.mockResolvedValue(undefined)
    vi.clearAllMocks()
  })

  it("keeps friend discovery inside the Friends surface", async () => {
    render(() => <V2FriendsSurface />)

    expect(screen.getByRole("heading", { name: "My Card" })).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: /Alan Gothard/ })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("navigation", { name: "Friends views" })
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Friends" })).toHaveAttribute(
      "aria-current",
      "page"
    )
    expect(screen.getByRole("button", { name: "For You" })).toBeInTheDocument()
    expect(
      screen
        .getByRole("button", { name: "Sort descending" })
        .querySelector('[data-v2-icon="sliders"]')
    ).toBeInTheDocument()

    await fireEvent.click(screen.getByRole("button", { name: "For You" }))
    expect(mocks.openFriends).toHaveBeenCalledWith("explore")
    expect(mocks.openSearch).not.toHaveBeenCalled()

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

  it("does not offer to add the signed-in user", async () => {
    mocks.friendsView = "explore"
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
      screen.getByRole("heading", { name: "Find friends" })
    ).toBeInTheDocument()
    const search = screen.getByRole("searchbox", { name: "Search friends" })
    await fireEvent.input(search, { target: { value: "river" } })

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

  it("changes Add to Sent after a friend request succeeds", async () => {
    mocks.friendsView = "explore"
    mocks.userSearchResults = [
      {
        uid: "river",
        username: "rivertan",
        firstName: "River",
        lastName: "Tan",
      },
    ]

    render(() => <V2FriendsSidebarDirectory />)

    const search = screen.getByRole("searchbox", { name: "Search friends" })
    await fireEvent.input(search, { target: { value: "river" } })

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

  it("shows existing outgoing friend requests as Sent", async () => {
    mocks.friendsView = "explore"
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

    const search = screen.getByRole("searchbox", { name: "Search friends" })
    await fireEvent.input(search, { target: { value: "river" } })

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
    expect(
      screen.getByRole("button", { name: "Open sidebar" })
    ).toBeInTheDocument()
    expect(screen.getAllByRole("button", { name: "Add friend" })).toHaveLength(
      1
    )
    expect(
      screen.getByRole("heading", { name: "Friend Requests" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("heading", { name: "All Friends" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("searchbox", { name: "Search friends" })
    ).not.toBeInTheDocument()
    expect(container.querySelectorAll(".v2-person-source-badge")).toHaveLength(
      2
    )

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
    expect(mocks.openSearch).not.toHaveBeenCalled()
  })
})
