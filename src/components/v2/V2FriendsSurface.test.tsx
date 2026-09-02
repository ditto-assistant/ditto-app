import { fireEvent, render, screen } from "@solidjs/testing-library"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"
import V2FriendsSurface, { V2FriendsSidebarDirectory } from "./V2FriendsSurface"

const styles = readFileSync(resolve("src/components/v2/v2.css"), "utf8")
const tokens = readFileSync(resolve("src/components/v2/v2-tokens.css"), "utf8")

const mocks = vi.hoisted(() => ({
  selectedFriendshipId: null as number | null,
  isDesktop: false,
  friendsView: "contacts" as "contacts" | "explore",
  friendsSearchQuery: "",
  openFriend: vi.fn(),
  openFriends: vi.fn(),
  openTemporaryChats: vi.fn(),
  clearFriendSelection: vi.fn(),
  openSettings: vi.fn(),
  setFriendsSearchQuery: vi.fn(),
  friendRequests: [] as unknown[],
  acceptMutate: vi.fn(),
  removeMutate: vi.fn(),
  removeMutateAsync: vi.fn(),
  friendAvatarURLs: {
    maya: "https://cdn.example.com/friends/maya.png",
    noa: "https://cdn.example.com/friends/noa.png",
  } as Record<string, string>,
  sendRequestMutate: vi.fn(
    (
      _input: unknown,
      options?: { onSuccess?: () => void; onSettled?: () => void }
    ) => {
      options?.onSuccess?.()
      options?.onSettled?.()
    }
  ),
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
      displayName: "Alan Gothard",
      email: "alan@example.com",
      photoURL: "https://cdn.example.com/auth/alan.png",
    }),
  }),
}))

vi.mock("@/hooks/useUser", () => ({
  useUser: () => ({
    data: { avatarURL: "https://cdn.example.com/profiles/alan.png" },
    isLoading: false,
    isPending: false,
  }),
}))

vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    friendsView: () => mocks.friendsView,
    friendsSearchQuery: () => mocks.friendsSearchQuery,
    selectedFriendshipId: () => mocks.selectedFriendshipId,
    openFriend: mocks.openFriend,
    openFriends: mocks.openFriends,
    openTemporaryChats: mocks.openTemporaryChats,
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
    mutate: mocks.sendRequestMutate,
  }),
  useFriendProfile: (username: () => string) => ({
    data: { avatarURL: mocks.friendAvatarURLs[username()] ?? "" },
    isLoading: false,
    isPending: false,
    isSuccess: true,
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
    vi.clearAllMocks()
  })

  it("keeps discovery inside the Friends surface", async () => {
    const { container } = render(() => <V2FriendsSurface />)

    expect(screen.getByRole("heading", { name: "My Card" })).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: /Alan Gothard/ })
    ).toBeInTheDocument()
    expect(
      container.querySelector(".v2-my-card-row .v2-person-avatar img")
    ).toHaveAttribute("src", "https://cdn.example.com/profiles/alan.png")
    const friendAvatar = container.querySelector(
      ".v2-all-friends .v2-person-row .v2-person-avatar"
    )
    const friendAvatarImage = friendAvatar?.querySelector("img")
    expect(friendAvatarImage).toHaveAttribute(
      "src",
      "https://cdn.example.com/friends/maya.png"
    )
    await fireEvent.error(friendAvatarImage!)
    expect(friendAvatar?.querySelector("img")).toBeNull()
    expect(friendAvatar).toHaveTextContent("MR")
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
  })

  it("opens a real friend detail surface instead of dead action buttons", () => {
    mocks.isDesktop = true
    mocks.selectedFriendshipId = 7

    const { container } = render(() => <V2FriendsSurface />)

    expect(
      screen.getByRole("heading", { name: "Maya Rivera" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: /Share profile/ })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Remove friend" })
    ).toBeInTheDocument()
    expect(
      container.querySelector(".v2-friend-profile-avatar img")
    ).toHaveAttribute("src", "https://cdn.example.com/friends/maya.png")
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

  it("identifies each profile in For You Connect actions", async () => {
    mocks.friendsView = "explore"
    mocks.friendsSearchQuery = "sam"
    mocks.userSearchResults = [
      {
        uid: "sam",
        username: "sampatel",
        firstName: "Sam",
        lastName: "Patel",
      },
      {
        uid: "samantha",
        username: "samrivera",
        firstName: "Samantha",
        lastName: "Rivera",
      },
    ]

    render(() => <V2FriendsSurface />)

    expect(
      screen.getByRole("group", { name: "Sam Patel (@sampatel) profile" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("group", {
        name: "Samantha Rivera (@samrivera) profile",
      })
    ).toBeInTheDocument()

    const samConnect = screen.getByRole("button", {
      name: "Connect with Sam Patel (@sampatel)",
    })
    const samanthaConnect = screen.getByRole("button", {
      name: "Connect with Samantha Rivera (@samrivera)",
    })
    expect(samConnect).toHaveTextContent("Connect")
    expect(samConnect).toHaveClass("v2-profile-connect-action")
    expect(samanthaConnect).toHaveTextContent("Connect")

    await fireEvent.click(samanthaConnect)
    expect(mocks.sendRequestMutate).toHaveBeenCalledWith(
      { username: "samrivera" },
      expect.objectContaining({
        onSuccess: expect.any(Function),
        onSettled: expect.any(Function),
      })
    )
    const sent = screen.getByRole("button", {
      name: "Friend request sent to Samantha Rivera (@samrivera)",
    })
    expect(sent).toHaveTextContent("Sent")
    expect(sent).toHaveClass("is-sent")
    expect(sent).toBeDisabled()
    expect(sent.querySelector('[data-v2-icon="check"]')).not.toBeNull()
    expect(samConnect).toHaveTextContent("Connect")
  })

  it("restores Sent for an existing outgoing friend request", () => {
    mocks.friendsView = "explore"
    mocks.friendsSearchQuery = "sam"
    mocks.userSearchResults = [
      {
        uid: "sam",
        username: "sampatel",
        firstName: "Sam",
        lastName: "Patel",
      },
    ]
    mocks.friendRequests = [
      {
        id: 12,
        status: "pending",
        direction: "outgoing",
        recipient: {
          uid: "sam",
          username: "sampatel",
          firstName: "Sam",
          lastName: "Patel",
        },
      },
    ]

    render(() => <V2FriendsSurface />)

    const sent = screen.getByRole("button", {
      name: "Friend request sent to Sam Patel (@sampatel)",
    })
    expect(sent).toHaveTextContent("Sent")
    expect(sent).toBeDisabled()
  })

  it("gives phone Connect actions a 44px button-owned hit area", () => {
    const phoneTargetRule = styles.match(
      /@media \(max-width: 479px\) \{\s*\.v2-profile-connect-action \{[^}]+\}\s*\.v2-profile-connect-action::after \{[^}]+\}/s
    )?.[0]

    expect(phoneTargetRule).toBeDefined()
    expect(phoneTargetRule).toContain("width: max(100%, var(--v2-target-min))")
    expect(phoneTargetRule).toContain("height: var(--v2-target-min)")
    expect(tokens).toContain("--v2-target-min: 44px")
  })

  it("styles the Sent state with a positive semantic color", () => {
    expect(styles).toMatch(
      /\.v2-profile-connect-action\.is-sent\s*\{[^}]*color: var\(--status-positive\)/s
    )
  })
})
