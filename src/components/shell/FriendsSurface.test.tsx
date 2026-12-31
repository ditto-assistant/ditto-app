import { DittoBackendError } from "@/types/errors"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"
import FriendsSurface, { FriendsSidebarDirectory } from "./FriendsSurface"

const styles = readFileSync(resolve("src/components/shell/app.css"), "utf8")
const tokens = readFileSync(resolve("src/components/shell/tokens.css"), "utf8")

const mocks = vi.hoisted(() => ({
  selectedFriendshipId: null as number | null,
  myAuthName: "Alan Gothard" as string | null,
  myProfileName: {} as {
    firstName?: string
    lastName?: string
    handle?: string
  },
  isDesktop: false,
  friendshipSelection: null as null | (() => number | null),
  requestsPending: false,
  requestsError: false,
  retryRequests: vi.fn(),
  friendSearchOpen: false,
  searchOpen: null as null | (() => boolean),
  friendsSearchQuery: "",
  userSearchError: undefined as unknown,
  openFriend: vi.fn(),
  openFriendSearch: vi.fn(),
  closeFriendSearch: vi.fn(),
  openTemporaryChats: vi.fn(),
  clearFriendSelection: vi.fn(),
  openSettings: vi.fn(),
  setFriendsSearchQuery: vi.fn(),
  friendsState: "friends" as "friends" | "empty" | "loading" | "error",
  friendRequests: [] as unknown[],
  acceptMutate: vi.fn(),
  removeMutate: vi.fn(),
  removeMutateAsync: vi.fn(),
  myProfileAvatarURL: "https://cdn.example.com/profiles/alan.png",
  myAuthPhotoURL: "https://cdn.example.com/auth/alan.png",
  friendAvatarURLs: {
    maya: "https://cdn.example.com/friends/maya.png",
    noa: "https://cdn.example.com/friends/noa.png",
  } as Record<string, string>,
  sendRequestMutate: vi.fn(async (_input: unknown) => {}),
  userSearchResults: [] as unknown[],
}))

// Without a provider, Plural leaves "{n}" in the text; fill it in so tests can
// read the announced count.
vi.mock("@/i18n", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/i18n")>()),
  Plural: (props: { n: number; one: string; other: string }) => (
    <>
      {(props.n === 1 ? props.one : props.other).replace(
        "{n}",
        String(props.n)
      )}
    </>
  ),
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
      displayName: mocks.myAuthName,
      email: "alan@example.com",
      photoURL: mocks.myAuthPhotoURL,
    }),
  }),
}))

vi.mock("@/hooks/useUser", () => ({
  useUser: () => ({
    data: { avatarURL: mocks.myProfileAvatarURL, ...mocks.myProfileName },
    isLoading: false,
    isPending: false,
    isSuccess: true,
  }),
}))

vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    friendSearchOpen: () => mocks.searchOpen?.() ?? mocks.friendSearchOpen,
    friendsSearchQuery: () => mocks.friendsSearchQuery,
    selectedFriendshipId: () =>
      mocks.friendshipSelection
        ? mocks.friendshipSelection()
        : mocks.selectedFriendshipId,
    openFriend: mocks.openFriend,
    openFriendSearch: mocks.openFriendSearch,
    closeFriendSearch: mocks.closeFriendSearch,
    openTemporaryChats: mocks.openTemporaryChats,
    clearFriendSelection: mocks.clearFriendSelection,
    openSettings: mocks.openSettings,
    setFriendsSearchQuery: mocks.setFriendsSearchQuery,
  }),
}))

vi.mock("@/hooks/useFriends", () => ({
  useFriends: () => ({
    data: {
      friends: [friendship],
      empty: [],
      loading: undefined,
      error: undefined,
    }[mocks.friendsState],
    isError: mocks.friendsState === "error",
    isLoading: mocks.friendsState === "loading",
    isPending: mocks.friendsState === "loading",
    isSuccess: ["friends", "empty"].includes(mocks.friendsState),
  }),
  useFriendRequests: () => ({
    data: mocks.friendRequests,
    isError: mocks.requestsError,
    isLoading: mocks.requestsPending,
    isPending: mocks.requestsPending,
    isSuccess: !mocks.requestsPending && !mocks.requestsError,
    refetch: mocks.retryRequests,
  }),
  useAcceptFriendRequest: () => ({ mutate: mocks.acceptMutate }),
  useRemoveFriend: () => ({
    isPending: false,
    isSuccess: true,
    mutate: (input: unknown) => {
      mocks.removeMutate(input)
      return mocks.removeMutateAsync(input)
    },
  }),
  useSendFriendRequest: () => ({
    isPending: false,
    isSuccess: true,
    mutate: mocks.sendRequestMutate,
  }),
  useFriendProfile: (username: () => string) => ({
    data: { avatarURL: mocks.friendAvatarURLs[username()] ?? "" },
    isLoading: false,
    isPending: false,
    isSuccess: true,
  }),
  useUserSearch: () => ({
    data: mocks.userSearchError ? undefined : mocks.userSearchResults,
    error: mocks.userSearchError,
    isError: mocks.userSearchError !== undefined,
    isLoading: false,
    isPending: false,
    isSuccess: true,
  }),
}))

describe("FriendsSurface", () => {
  afterEach(() => {
    mocks.selectedFriendshipId = null
    mocks.myAuthName = "Alan Gothard"
    mocks.myProfileName = {}
    mocks.isDesktop = false
    mocks.friendshipSelection = null
    mocks.requestsPending = false
    mocks.requestsError = false
    mocks.friendSearchOpen = false
    mocks.searchOpen = null
    mocks.friendsSearchQuery = ""
    mocks.userSearchError = undefined
    mocks.friendsState = "friends"
    mocks.friendRequests = []
    mocks.userSearchResults = []
    mocks.myProfileAvatarURL = "https://cdn.example.com/profiles/alan.png"
    mocks.myAuthPhotoURL = "https://cdn.example.com/auth/alan.png"
    mocks.friendAvatarURLs.maya = "https://cdn.example.com/friends/maya.png"
    vi.clearAllMocks()
    mocks.openFriendSearch.mockReset()
    mocks.closeFriendSearch.mockReset()
  })

  it("uses initials for people whose saved image is a bundled Ditto face or logo", () => {
    mocks.myProfileAvatarURL = "/assets/brand-kit/svg/ditto-face.svg"
    mocks.myAuthPhotoURL = "/assets/brand-kit/svg/ditto-app-icon-dark.svg"
    mocks.friendAvatarURLs.maya =
      "https://heydittobot.com/assets/brand-kit/svg/ditto-face.svg?cached=1"
    render(() => <FriendsSurface />)

    const mine = screen
      .getByRole("region", { name: "My card" })
      .querySelector(".person-avatar")
    const friend = screen
      .getByRole("region", { name: "All friends" })
      .querySelector(".person-row .person-avatar")
    expect(mine?.querySelector("img")).toBeNull()
    expect(mine).toHaveTextContent("AG")
    expect(friend?.querySelector("img")).toBeNull()
    expect(friend).toHaveTextContent("MR")
  })

  // DITTO-4114: an account made with an email and password has no name on its
  // sign-in, so the card showed the first half of the email address.
  it("shows the saved profile name, then the handle, on My card", () => {
    mocks.myAuthName = null
    mocks.myProfileName = { firstName: "Bug", lastName: "Hunter" }
    const first = render(() => <FriendsSurface />)
    const card = screen.getByRole("button", { name: "Open Bug Hunter profile" })
    expect(card).toHaveTextContent("Bug Hunter")
    first.unmount()

    mocks.myProfileName = { handle: "bughunter_test" }
    render(() => <FriendsSurface />)
    expect(
      screen.getByRole("button", { name: "Open bughunter_test profile" })
    ).toBeInTheDocument()
  })

  it("uses a real auth photo when a stale profile image points to Ditto's face", () => {
    mocks.myProfileAvatarURL = "/assets/brand-kit/svg/ditto-face.svg"
    render(() => <FriendsSurface />)

    expect(
      screen
        .getByRole("region", { name: "My card" })
        .querySelector(".person-avatar img")
    ).toHaveAttribute("src", "https://cdn.example.com/auth/alan.png")
  })

  it("shows one Friends page without the For You tab", async () => {
    render(() => <FriendsSurface />)

    expect(screen.getByRole("heading", { name: "My card" })).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: /Alan Gothard/ })
    ).toBeInTheDocument()
    expect(
      screen
        .getByRole("region", { name: "My card" })
        .querySelector(".person-avatar img")
    ).toHaveAttribute("src", "https://cdn.example.com/profiles/alan.png")
    const friendAvatar = screen
      .getByRole("region", { name: "All friends" })
      .querySelector(".person-row .person-avatar")
    const friendAvatarImage = friendAvatar?.querySelector("img")
    expect(friendAvatarImage).toHaveAttribute(
      "src",
      "https://cdn.example.com/friends/maya.png"
    )
    await fireEvent.error(friendAvatarImage!)
    expect(friendAvatar?.querySelector("img")).toBeNull()
    expect(friendAvatar).toHaveTextContent("MR")
    expect(screen.queryByRole("tablist")).toBeNull()
    expect(screen.queryByRole("tab", { name: "For You" })).toBeNull()
    expect(screen.queryByRole("tabpanel")).toBeNull()
    expect(
      screen.queryByRole("searchbox", { name: "Search Ditto profiles" })
    ).toBeNull()
    expect(screen.getByRole("heading", { name: "Friends" })).toBeVisible()
    expect(
      screen
        .getByRole("button", { name: "Add friend" })
        .querySelector('[data-v2-icon="plus"]')
    ).not.toBeNull()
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

    await fireEvent.click(screen.getByRole("button", { name: "Add friend" }))
    expect(mocks.openFriendSearch).toHaveBeenCalled()

    await fireEvent.click(
      screen.getByRole("button", { name: "Open Alan Gothard profile" })
    )
    expect(mocks.openSettings).toHaveBeenCalledWith("general")

    await fireEvent.click(screen.getByRole("button", { name: /Maya Rivera/ }))
    expect(mocks.openFriend).toHaveBeenCalledWith(7)
  })

  it("keeps friend discovery in the Friends sidebar header", async () => {
    render(() => <FriendsSidebarDirectory />)

    expect(screen.getByText("People you know")).toBeInTheDocument()
    await fireEvent.click(screen.getByRole("button", { name: "Find friends" }))
    expect(mocks.openFriendSearch).toHaveBeenCalled()
  })

  it("opens a real friend detail surface instead of dead action buttons", () => {
    mocks.isDesktop = true
    mocks.selectedFriendshipId = 7

    const { container } = render(() => <FriendsSurface />)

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
      container.querySelector(".friend-profile-avatar img")
    ).toHaveAttribute("src", "https://cdn.example.com/friends/maya.png")
    expect(screen.queryByRole("button", { name: /Video/ })).toBeNull()
  })

  it("keeps the desktop directory and Add friend available through profile selection", async () => {
    mocks.isDesktop = true
    const [selected, setSelected] = createSignal<number | null>(null)
    mocks.friendshipSelection = selected
    mocks.openFriend.mockImplementation(setSelected)
    mocks.clearFriendSelection.mockImplementation(() => setSelected(null))
    const { container } = render(() => <FriendsSurface />)
    const directory = container.querySelector(".friends-surface")
    const scrollOwner = directory?.querySelector(".depth-scroll")
    const addFriend = screen.getByRole("button", { name: "Add friend" })
    const friend = screen.getByRole("button", { name: /Maya Rivera/ })

    expect(
      screen.getByRole("heading", { name: "Choose a friend" })
    ).toBeVisible()
    expect(
      screen.getByText("Select a friend to view their profile.")
    ).toBeVisible()
    await fireEvent.click(addFriend)
    expect(mocks.openFriendSearch).toHaveBeenCalledOnce()
    await fireEvent.click(friend)
    expect(screen.getByRole("heading", { name: "Maya Rivera" })).toBeVisible()
    expect(container.querySelector(".friends-surface")).toBe(directory)
    expect(directory?.querySelector(".depth-scroll")).toBe(scrollOwner)
    expect(screen.getByRole("button", { name: "Add friend" })).toBe(addFriend)
    expect(friend).toBeVisible()

    await fireEvent.click(
      screen.getByRole("button", { name: "Back to friends" })
    )
    expect(
      screen.getByRole("heading", { name: "Choose a friend" })
    ).toBeVisible()
    expect(container.querySelector(".friends-surface")).toBe(directory)
  })

  it("doesn't ask someone with no friends to choose one", () => {
    mocks.isDesktop = true
    mocks.friendsState = "empty"
    render(() => <FriendsSurface />)
    const details = within(
      screen.getByRole("region", { name: "Friend details" })
    )
    expect(
      details.getByRole("heading", { name: "No profile to show yet" })
    ).toBeVisible()
    expect(
      details.getByText("Add a friend to see their profile here.")
    ).toBeVisible()
    expect(screen.queryByText("Choose a friend")).toBeNull()
    expect(screen.queryByText("DR")).toBeNull()
    expect(screen.queryByText("MC")).toBeNull()
  })

  it.each(["loading", "error"] as const)(
    "gives no advice beside the list while it is in the %s state",
    (state) => {
      mocks.isDesktop = true
      mocks.friendsState = state
      render(() => <FriendsSurface />)
      expect(screen.queryByText("Choose a friend")).toBeNull()
      expect(screen.queryByText("No profile to show yet")).toBeNull()
    }
  )

  it.each(["Find people", "Add friend", "Find friends"])(
    "blocks held Enter on %s without swallowing a fresh press",
    async (name) => {
      mocks.friendsState = "empty"
      if (name === "Find friends") render(() => <FriendsSidebarDirectory />)
      else render(() => <FriendsSurface />)
      const opener = screen.getByRole("button", { name })
      const held = { key: "Enter", repeat: true }
      expect(await fireEvent.keyDown(opener, held)).toBe(false)
      const composing = { ...held, isComposing: true }
      expect(await fireEvent.keyDown(opener, composing)).toBe(true)
      expect(await fireEvent.keyDown(opener, { key: "Enter" })).toBe(true)
      expect(await fireEvent.keyDown(opener, { key: " " })).toBe(true)
    }
  )

  it.each(["Find people", "Add friend"])(
    "returns focus to %s when it opened the Add friend dialog",
    async (name) => {
      mocks.friendsState = "empty"
      const [open, setOpen] = createSignal(false)
      mocks.searchOpen = open
      mocks.openFriendSearch.mockImplementation(() => setOpen(true))
      mocks.closeFriendSearch.mockImplementation(() => setOpen(false))
      render(() => <FriendsSurface />)
      const opener = screen.getByRole("button", { name })
      opener.focus()
      await fireEvent.click(opener)
      const dialog = await screen.findByRole("dialog", { name: "Add friend" })
      await waitFor(() =>
        expect(dialog.contains(document.activeElement)).toBe(true)
      )
      await fireEvent.click(
        within(dialog).getByRole("button", { name: /^Dismiss$/ })
      )
      await waitFor(() => expect(opener).toHaveFocus())
    }
  )

  it("announces each search outcome from one lasting status region", async () => {
    mocks.friendSearchOpen = true
    mocks.friendsSearchQuery = "zzqxqa"
    render(() => <FriendsSurface />)
    const status = screen.getByRole("status")
    expect(status).toHaveTextContent("No matching Ditto profiles.")
    await fireEvent.input(screen.getByRole("searchbox"), {
      target: { value: "sam" },
    })
    expect(screen.getByRole("status")).toBe(status)
    expect(status).toHaveTextContent("Searching profiles…")
    await waitFor(() =>
      expect(status).toHaveTextContent("No matching Ditto profiles.")
    )
  })

  it("announces how many people a search found", () => {
    mocks.friendSearchOpen = true
    mocks.friendsSearchQuery = "sam"
    mocks.userSearchResults = [
      { uid: "sam", username: "sampatel" },
      { uid: "samira", username: "samira" },
    ]
    render(() => <FriendsSurface />)
    expect(screen.getByRole("status")).toHaveTextContent("2 results")
    expect(
      screen.getAllByRole("button", { name: /Connect with/ })
    ).toHaveLength(2)
  })

  it("offers a retry when the search fails", () => {
    mocks.friendSearchOpen = true
    mocks.friendsSearchQuery = "sam"
    mocks.userSearchError = new Error("offline")
    render(() => <FriendsSurface />)
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Profiles could not be searched."
    )
    expect(screen.getByRole("button", { name: "Try again" })).toBeVisible()
    expect(screen.queryByText("No matching Ditto profiles.")).toBeNull()
  })

  it("keeps mobile profile navigation as one surface at a time", async () => {
    const [selected, setSelected] = createSignal<number | null>(null)
    mocks.friendshipSelection = selected
    mocks.openFriend.mockImplementation(setSelected)
    mocks.clearFriendSelection.mockImplementation(() => setSelected(null))
    render(() => <FriendsSurface />)
    await fireEvent.click(screen.getByRole("button", { name: /Maya Rivera/ }))
    expect(screen.getByRole("heading", { name: "Maya Rivera" })).toBeVisible()
    expect(screen.queryByRole("button", { name: "Add friend" })).toBeNull()
    await fireEvent.click(
      screen.getByRole("button", { name: "Back to friends" })
    )
    expect(screen.getByRole("button", { name: "Add friend" })).toBeVisible()
    expect(screen.queryByRole("heading", { name: "Maya Rivera" })).toBeNull()
  })

  it("keeps accepted friends available when friend requests fail", async () => {
    mocks.requestsError = true
    render(() => <FriendsSurface />)
    expect(screen.getByRole("button", { name: /Maya Rivera/ })).toBeVisible()
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Friend requests could not be loaded."
    )
    expect(screen.queryByText("Friends could not be loaded.")).toBeNull()
    await fireEvent.click(
      screen.getByRole("button", { name: "Retry friend requests" })
    )
    expect(mocks.retryRequests).toHaveBeenCalledOnce()
  })

  it("keeps accepted friends available while friend requests are loading", () => {
    mocks.requestsPending = true
    render(() => <FriendsSurface />)
    expect(screen.getByRole("button", { name: /Maya Rivera/ })).toBeVisible()
    expect(screen.getByRole("status")).toHaveTextContent(
      "Loading friend requests…"
    )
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

    const { container } = render(() => <FriendsSurface />)

    expect(screen.getByRole("heading", { name: "Friends" })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Open sidebar" })).toBeNull()
    expect(screen.getAllByRole("button", { name: "Add friend" })).toHaveLength(
      1
    )
    const requestsToggle = screen.getByRole("button", {
      name: "Friend requests, 1 pending",
    })
    expect(requestsToggle).toHaveAttribute("aria-expanded", "false")
    expect(
      screen.getByRole("heading", { name: "All friends" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("searchbox", { name: "Search friends" })
    ).not.toBeInTheDocument()
    expect(container.querySelectorAll(".person-source-badge")).toHaveLength(0)

    expect(screen.queryByRole("button", { name: "Accept" })).toBeNull()

    await fireEvent.click(requestsToggle)
    expect(requestsToggle).toHaveAttribute("aria-expanded", "true")
    expect(container.querySelectorAll(".person-source-badge")).toHaveLength(0)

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
    expect(mocks.openFriendSearch).toHaveBeenCalled()
  })

  it("hides stale Connect actions as soon as the search changes", async () => {
    mocks.friendSearchOpen = true
    mocks.friendsSearchQuery = "sam"
    mocks.userSearchResults = [{ uid: "sam", username: "sampatel" }]
    render(() => <FriendsSurface />)
    const input = screen.getByRole("searchbox")
    const connect = () => screen.queryByRole("button", { name: /Connect with/ })
    expect(connect()).toBeVisible()
    await fireEvent.input(input, { target: { value: "jo" } })
    expect(connect()).toBeNull()
    expect(screen.getByText("Searching profiles…")).toBeVisible()
    await fireEvent.input(input, { target: { value: " j " } })
    expect(screen.getByText(/Enter at least two characters/)).toBeVisible()
  })

  it("says when the search limit is reached instead of offering a retry", () => {
    mocks.friendSearchOpen = true
    mocks.friendsSearchQuery = "sam"
    mocks.userSearchError = new DittoBackendError({
      status: 429,
      code: "people_search_daily_limit",
      message: "internal text",
    })
    render(() => <FriendsSurface />)
    expect(
      screen.getByText(/^You've reached today's limit for finding people\./)
    ).toBeVisible()
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull()
  })

  it("identifies each profile in the Add friend dialog", async () => {
    mocks.friendSearchOpen = true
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

    render(() => <FriendsSurface />)

    expect(
      screen.getByRole("group", { name: "Sam Patel (@sampatel) profile" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("group", {
        name: "Samantha Rivera (@samrivera) profile",
      })
    ).toBeInTheDocument()

    expect(screen.getByRole("dialog", { name: "Add friend" })).toBeVisible()
    expect(screen.queryByRole("tab", { name: "For You" })).toBeNull()

    const samConnect = screen.getByRole("button", {
      name: "Connect with Sam Patel (@sampatel)",
    })
    const samanthaConnect = screen.getByRole("button", {
      name: "Connect with Samantha Rivera (@samrivera)",
    })
    expect(samConnect).toHaveTextContent("Connect")
    expect(samConnect).toHaveClass("profile-connect-action")
    expect(samanthaConnect).toHaveTextContent("Connect")

    await fireEvent.click(samanthaConnect)
    expect(mocks.sendRequestMutate).toHaveBeenCalledWith({
      username: "samrivera",
    })
    const sent = await screen.findByRole("button", {
      name: "Friend request sent to Samantha Rivera (@samrivera)",
    })
    expect(sent).toHaveTextContent("Sent")
    expect(sent).toHaveClass("is-sent")
    expect(sent).toBeDisabled()
    expect(sent.querySelector('[data-v2-icon="check"]')).not.toBeNull()
    expect(samConnect).toHaveTextContent("Connect")
  })

  it("tells two people without a uid apart", async () => {
    mocks.friendSearchOpen = true
    mocks.friendsSearchQuery = "sam"
    mocks.userSearchResults = [
      { uid: "", username: "sampatel" },
      { uid: "", username: "SamRivera" },
      { uid: "", username: "samlee" },
    ]
    mocks.friendRequests = [
      {
        id: 12,
        status: "pending",
        direction: "outgoing",
        recipient: { uid: "known-now", username: "samrivera" },
      },
    ]
    render(() => <FriendsSurface />)

    // An earlier request is recognized by its handle.
    expect(
      screen.getByRole("button", { name: /Friend request sent to .*SamRivera/ })
    ).toBeDisabled()
    await fireEvent.click(
      screen.getByRole("button", { name: /Connect with .*sampatel/ })
    )
    expect(
      await screen.findByRole("button", {
        name: /Friend request sent to .*sampatel/,
      })
    ).toBeDisabled()
    expect(
      screen.getByRole("button", { name: /Connect with .*samlee/ })
    ).toBeEnabled()
  })

  it("keeps Sent when a stranger's temporary id changes", async () => {
    mocks.friendSearchOpen = true
    mocks.friendsSearchQuery = "pat@example.com"
    mocks.userSearchResults = [{ uid: "ref:1", username: "" }]
    render(() => <FriendsSurface />)
    await fireEvent.click(screen.getByRole("button", { name: /Connect with/ }))
    expect(mocks.sendRequestMutate).toHaveBeenCalledWith({
      email: "pat@example.com",
    })
    await screen.findByRole("button", { name: /Friend request sent/ })
    cleanup()

    // Opened again: another temporary id, and the request is in the list.
    mocks.userSearchResults = [{ uid: "ref:2", username: "" }]
    mocks.friendRequests = [
      {
        id: 13,
        status: "pending",
        direction: "outgoing",
        recipient: null,
        friendEmail: "Pat@Example.com",
      },
    ]
    render(() => <FriendsSurface />)
    expect(
      screen.getByRole("button", { name: /Friend request sent/ })
    ).toBeDisabled()
    cleanup()

    // The invited person has signed up since and has a handle.
    mocks.userSearchResults = [{ uid: "ref:3", username: "pat" }]
    render(() => <FriendsSurface />)
    expect(
      screen.getByRole("button", { name: /Friend request sent/ })
    ).toBeDisabled()
    cleanup()

    // Two people: the address doesn't say which one was invited.
    mocks.userSearchResults = [
      { uid: "ref:4", username: "pat" },
      { uid: "ref:5", username: "sam", firstName: "pat@example.com" },
    ]
    render(() => <FriendsSurface />)
    expect(
      screen.getAllByRole("button", { name: /Connect with/ })
    ).toHaveLength(2)
  })

  it("closes Add friend without switching to another Friends page", async () => {
    mocks.friendSearchOpen = true
    render(() => <FriendsSurface />)

    expect(screen.getByRole("dialog", { name: "Add friend" })).toBeVisible()
    await fireEvent.click(screen.getByRole("button", { name: /^Dismiss$/ }))
    expect(mocks.closeFriendSearch).toHaveBeenCalled()
    expect(mocks.openFriendSearch).not.toHaveBeenCalled()
  })

  it("restores Sent for an existing outgoing friend request", () => {
    mocks.friendSearchOpen = true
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

    render(() => <FriendsSurface />)

    const sent = screen.getByRole("button", {
      name: "Friend request sent to Sam Patel (@sampatel)",
    })
    expect(sent).toHaveTextContent("Sent")
    expect(sent).toBeDisabled()
  })

  it("gives phone Connect actions a 44px button-owned hit area", () => {
    const phoneTargetRule = styles.match(
      /@media \(max-width: 479px\) \{\s*\.profile-connect-action \{[^}]+\}\s*\.profile-connect-action::after \{[^}]+\}/s
    )?.[0]

    expect(phoneTargetRule).toBeDefined()
    expect(phoneTargetRule).toContain("width: max(100%, var(--app-target-min))")
    expect(phoneTargetRule).toContain("height: var(--app-target-min)")
    expect(tokens).toContain("--app-target-min: 44px")
  })

  it("styles the Sent state with a positive semantic color", () => {
    expect(styles).toMatch(
      /\.profile-connect-action\.is-sent\s*\{[^}]*color: var\(--app-positive\)/s
    )
  })
})
