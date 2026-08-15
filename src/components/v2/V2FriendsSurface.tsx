import {
  createMemo,
  createSignal,
  createUniqueId,
  For,
  Match,
  onMount,
  Show,
  Switch,
} from "solid-js"
import {
  friendDisplayName,
  type Friendship,
  friendshipCounterpart,
  type FriendUser,
} from "@/api/friends"
import { V2Icon } from "@/components/v2/V2Brand"
import V2ProfileMenu from "@/components/v2/V2ProfileMenu"
import {
  useAcceptFriendRequest,
  useFriendRequests,
  useFriends,
  useRemoveFriend,
  useSendFriendRequest,
  useUserSearch,
} from "@/hooks/useFriends"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useAuth } from "@/hooks/useAuth"
import { v2DisplayName, v2Initials } from "@/components/v2/v2DisplayIdentity"
import { toast } from "sonner-solid"

type SortDirection = "ascending" | "descending"

function initialsFor(user: FriendUser | null | undefined): string {
  return v2Initials(
    { displayName: friendDisplayName(user), username: user?.username },
    "D"
  )
}

function compareFriendships(
  left: Friendship,
  right: Friendship,
  direction: SortDirection
): number {
  const leftName = friendDisplayName(friendshipCounterpart(left))
  const rightName = friendDisplayName(friendshipCounterpart(right))
  const result = leftName.localeCompare(rightName, undefined, {
    sensitivity: "base",
  })
  return direction === "ascending" ? result : -result
}

export default function V2FriendsSurface() {
  const isDesktop = useMediaQuery("(min-width: 960px)")
  const friendsQuery = useFriends()
  const surfaces = useSurfaceCoordinator()
  const selectedFriendship = createMemo(() => {
    if (
      !surfaces.selectedFriendshipId() ||
      friendsQuery.isPending ||
      friendsQuery.isLoading
    ) {
      return undefined
    }
    return (friendsQuery.data ?? []).find(
      (friendship) => friendship.id === surfaces.selectedFriendshipId()
    )
  })

  return (
    <Show
      when={surfaces.selectedFriendshipId() !== null}
      fallback={
        <Show when={isDesktop()} fallback={<V2FriendsDirectory />}>
          <V2FriendSelectionState />
        </Show>
      }
    >
      <V2FriendDetail
        friendship={selectedFriendship()}
        pending={friendsQuery.isPending || friendsQuery.isLoading}
        onBack={surfaces.clearFriendSelection}
      />
    </Show>
  )
}

function V2FriendSelectionState() {
  return (
    <section
      class="v2-depth-surface v2-friend-selection-state"
      aria-label="Friend details"
      data-main-surface="friends"
    >
      <h1 class="sr-only">Friend details</h1>
      <div class="v2-depth-scroll v2-friend-selection-scroll">
        <div class="v2-friend-selection-copy">
          <span class="v2-friend-selection-mark" aria-hidden="true">
            <span>DR</span>
            <span>MC</span>
            <span class="v2-friend-selection-icon">
              <V2Icon name="people" />
            </span>
          </span>
          <h2>Choose a friend</h2>
          <p>Select someone in the sidebar to view their profile.</p>
        </div>
      </div>
    </section>
  )
}

export function V2FriendsSidebarDirectory() {
  return <V2FriendsDirectory sidebar />
}

function V2FriendsDirectory(props: { sidebar?: boolean }) {
  const surfaces = useSurfaceCoordinator()
  const { user } = useAuth()
  const directoryId = createUniqueId()
  const [sortDirection, setSortDirection] =
    createSignal<SortDirection>("ascending")

  const friendsQuery = useFriends()
  const requestsQuery = useFriendRequests()
  const acceptRequest = useAcceptFriendRequest()
  const removeFriend = useRemoveFriend()

  const friends = createMemo(() =>
    friendsQuery.isPending || friendsQuery.isLoading
      ? []
      : [...(friendsQuery.data ?? [])].sort((left, right) =>
          compareFriendships(left, right, sortDirection())
        )
  )
  const requests = createMemo(() =>
    requestsQuery.isPending || requestsQuery.isLoading
      ? []
      : (requestsQuery.data ?? [])
  )
  const groupedFriends = createMemo(() => {
    const groups = new Map<string, Friendship[]>()
    for (const friendship of friends()) {
      const person = friendshipCounterpart(friendship)
      const key = (friendDisplayName(person) || person?.username || "#")
        .slice(0, 1)
        .toUpperCase()
      groups.set(key, [...(groups.get(key) ?? []), friendship])
    }
    return [...groups.entries()]
  })
  const friendUserIds = createMemo(() =>
    friends()
      .map((friendship) => friendshipCounterpart(friendship)?.uid)
      .filter((uid): uid is string => !!uid)
  )
  const sentRequestUserIds = createMemo(() =>
    requests()
      .filter((friendship) => friendship.direction === "outgoing")
      .map((friendship) => friendshipCounterpart(friendship)?.uid)
      .filter((uid): uid is string => !!uid)
  )
  const myName = createMemo(() =>
    v2DisplayName(
      {
        displayName: user()?.displayName,
        email: user()?.email,
      },
      "Your profile"
    )
  )

  const showExplore = (): void => {
    surfaces.openFriends("explore")
  }

  const showContacts = (): void => surfaces.openFriends("contacts")

  return (
    <section
      class="v2-depth-surface v2-friends-surface"
      classList={{ "is-sidebar-directory": !!props.sidebar }}
      data-main-surface={props.sidebar ? undefined : "friends"}
    >
      <Show when={props.sidebar}>
        <header class="v2-sidebar-section-header">
          <span>
            <strong>Friends</strong>
            <small>People you know</small>
          </span>
          <button type="button" onClick={showExplore} aria-label="Find friends">
            <V2Icon name="plus" />
          </button>
        </header>
      </Show>
      <Show when={!props.sidebar}>
        <header class="v2-depth-header v2-friends-header">
          <V2ProfileMenu />
          <div class="v2-friends-header-title">
            <V2Icon name="people" />
            <h1>Friends</h1>
          </div>
          <button
            type="button"
            class="v2-icon-action"
            onClick={showExplore}
            aria-label="Add friend"
          >
            <V2Icon name="plus" />
          </button>
        </header>
      </Show>

      <div class="v2-depth-scroll">
        <nav class="v2-segmented" aria-label="Friends views">
          <button
            type="button"
            classList={{
              "is-active": surfaces.friendsView() === "contacts",
            }}
            aria-current={
              surfaces.friendsView() === "contacts" ? "page" : undefined
            }
            onClick={showContacts}
          >
            Friends
          </button>
          <button
            type="button"
            classList={{
              "is-active": surfaces.friendsView() === "explore",
            }}
            aria-current={
              surfaces.friendsView() === "explore" ? "page" : undefined
            }
            onClick={showExplore}
          >
            For You
          </button>
        </nav>

        <Show
          when={surfaces.friendsView() === "explore"}
          fallback={
            <ContactsView
              headingIdPrefix={directoryId}
              myName={myName()}
              myEmail={user()?.email ?? null}
              friends={groupedFriends()}
              requests={requests()}
              isLoading={
                friendsQuery.isPending ||
                friendsQuery.isLoading ||
                requestsQuery.isPending ||
                requestsQuery.isLoading
              }
              hasError={
                (friendsQuery.isError && friends().length === 0) ||
                (requestsQuery.isError && requests().length === 0)
              }
              sortDirection={sortDirection()}
              acceptPending={acceptRequest.isPending}
              removePending={removeFriend.isPending}
              onOpenMyCard={() => surfaces.openSettings("general")}
              onToggleSort={() =>
                setSortDirection((current) =>
                  current === "ascending" ? "descending" : "ascending"
                )
              }
              onAccept={(id) => acceptRequest.mutate(id)}
              onRemove={(id, message) =>
                removeFriend.mutate({
                  friendshipId: id,
                  successMessage: message,
                })
              }
            />
          }
        >
          <FriendDiscovery
            currentUserId={user()?.uid ?? ""}
            friendUserIds={friendUserIds()}
            sentRequestUserIds={sentRequestUserIds()}
          />
        </Show>
      </div>
    </section>
  )
}

type FriendDiscoveryAction = "add" | "sending" | "sent" | "friends"

function FriendDiscovery(props: {
  currentUserId: string
  friendUserIds: string[]
  sentRequestUserIds: string[]
}) {
  const headingId = createUniqueId()
  const descriptionId = createUniqueId()
  const [searchTerm, setSearchTerm] = createSignal("")
  const [sendingUserId, setSendingUserId] = createSignal<string | null>(null)
  const [sentUserIds, setSentUserIds] = createSignal<string[]>([])
  let searchInputRef: HTMLInputElement | undefined
  const normalizedTerm = () => searchTerm().trim()
  const search = useUserSearch(normalizedTerm)
  const sendRequest = useSendFriendRequest()
  const results = createMemo<FriendUser[]>(() => {
    if (normalizedTerm().length < 2 || search.isPending || search.isLoading) {
      return []
    }
    return (search.data ?? []).filter(
      (person) => person.uid !== props.currentUserId
    )
  })

  const actionFor = (person: FriendUser): FriendDiscoveryAction => {
    if (props.friendUserIds.includes(person.uid)) return "friends"
    if (
      props.sentRequestUserIds.includes(person.uid) ||
      sentUserIds().includes(person.uid)
    ) {
      return "sent"
    }
    if (sendingUserId() === person.uid) return "sending"
    return "add"
  }

  const requestFriendship = async (person: FriendUser): Promise<void> => {
    if (
      !person.username ||
      person.uid === props.currentUserId ||
      actionFor(person) !== "add" ||
      sendRequest.isPending
    ) {
      return
    }

    setSendingUserId(person.uid)
    try {
      await sendRequest.mutateAsync({ username: person.username })
      setSentUserIds((current) =>
        current.includes(person.uid) ? current : [...current, person.uid]
      )
    } catch {
      // The mutation hook owns user-facing error reporting.
    } finally {
      setSendingUserId((current) => (current === person.uid ? null : current))
    }
  }

  onMount(() => queueMicrotask(() => searchInputRef?.focus()))

  return (
    <section class="v2-friend-discovery" aria-labelledby={headingId}>
      <div class="v2-friend-discovery-copy">
        <h2 id={headingId}>Find friends</h2>
        <p id={descriptionId}>
          Search for people on Ditto by their name or username.
        </p>
      </div>

      <label class="v2-search-field v2-friend-search-field">
        <V2Icon name="search" />
        <input
          ref={(element) => {
            searchInputRef = element
          }}
          type="search"
          value={searchTerm()}
          onInput={(event) => setSearchTerm(event.currentTarget.value)}
          placeholder="Name or username"
          aria-label="Search friends"
          aria-describedby={descriptionId}
          autocomplete="off"
          autofocus
        />
      </label>

      <div class="v2-friend-search-results" aria-live="polite">
        <Switch>
          <Match when={normalizedTerm().length < 2}>
            <div class="v2-directory-state">
              Enter at least two characters to search.
            </div>
          </Match>
          <Match when={search.isPending || search.isLoading}>
            <div class="v2-directory-state" role="status">
              Searching people…
            </div>
          </Match>
          <Match when={search.isError}>
            <div class="v2-directory-state is-error">
              People could not be searched.
            </div>
          </Match>
          <Match when={results().length === 0}>
            <div class="v2-directory-state">No people found.</div>
          </Match>
          <Match when={results().length > 0}>
            <ul class="v2-friend-search-list" aria-label="People on Ditto">
              <For each={results()}>
                {(person) => {
                  const name = () =>
                    friendDisplayName(person) || person.username || "Ditto user"
                  const action = () => actionFor(person)
                  const actionLabel = () => {
                    switch (action()) {
                      case "sending":
                        return "Sending…"
                      case "sent":
                        return "Sent"
                      case "friends":
                        return "Friends"
                      default:
                        return "Add"
                    }
                  }
                  const actionAriaLabel = () => {
                    switch (action()) {
                      case "sending":
                        return `Sending friend request to ${name()}`
                      case "sent":
                        return `Friend request sent to ${name()}`
                      case "friends":
                        return `${name()} is already your friend`
                      default:
                        return `Send friend request to ${name()}`
                    }
                  }
                  return (
                    <li>
                      <button
                        type="button"
                        class="v2-person-row"
                        aria-label={actionAriaLabel()}
                        disabled={
                          action() !== "add" ||
                          sendRequest.isPending ||
                          !person.username
                        }
                        onClick={() => requestFriendship(person)}
                      >
                        <span class="v2-person-avatar" aria-hidden="true">
                          {initialsFor(person)}
                        </span>
                        <span class="v2-person-copy">
                          <strong>{name()}</strong>
                          <small>
                            {person.username
                              ? `@${person.username}`
                              : "Username unavailable"}
                          </small>
                        </span>
                        <span class="v2-friend-add-action" aria-hidden="true">
                          {actionLabel()}
                        </span>
                      </button>
                    </li>
                  )
                }}
              </For>
            </ul>
          </Match>
        </Switch>
      </div>
    </section>
  )
}

function ContactsView(props: {
  headingIdPrefix: string
  myName: string
  myEmail: string | null
  friends: [string, Friendship[]][]
  requests: Friendship[]
  isLoading: boolean
  hasError: boolean
  sortDirection: SortDirection
  acceptPending: boolean
  removePending: boolean
  onOpenMyCard: () => void
  onToggleSort: () => void
  onAccept: (id: number) => void
  onRemove: (id: number, message: string) => void
}) {
  const surfaces = useSurfaceCoordinator()

  return (
    <div class="v2-contact-directory">
      <section
        class="v2-directory-section v2-my-card-section"
        aria-labelledby={`${props.headingIdPrefix}-my-card-heading`}
      >
        <h2
          id={`${props.headingIdPrefix}-my-card-heading`}
          class="v2-directory-letter"
        >
          My Card
        </h2>
        <button
          type="button"
          class="v2-person-row v2-my-card-row"
          aria-label={`Open ${props.myName} profile`}
          onClick={props.onOpenMyCard}
        >
          <span class="v2-person-avatar" aria-hidden="true">
            {v2Initials(props.myName, "D")}
          </span>
          <span class="v2-person-copy">
            <strong>{props.myName}</strong>
            <small>{props.myEmail || "View your Ditto profile"}</small>
          </span>
          <V2Icon name="forward" />
        </button>
      </section>

      <Show when={props.requests.length > 0}>
        <section
          class="v2-directory-section v2-friend-requests"
          aria-labelledby={`${props.headingIdPrefix}-friend-requests-heading`}
        >
          <header class="v2-directory-section-header">
            <h2 id={`${props.headingIdPrefix}-friend-requests-heading`}>
              Friend Requests
            </h2>
          </header>
          <For each={props.requests}>
            {(friendship) => {
              const person = () => friendshipCounterpart(friendship)
              const incoming = () => friendship.direction === "incoming"
              return (
                <div class="v2-person-row v2-request-row">
                  <span class="v2-person-avatar" aria-hidden="true">
                    {initialsFor(person())}
                  </span>
                  <span class="v2-person-copy">
                    <strong>
                      {friendDisplayName(person()) || "Ditto user"}
                    </strong>
                    <small class="v2-person-meta">
                      <span>
                        {incoming() ? "Sent you a request" : "Request pending"}
                      </span>
                      <span class="v2-person-source-badge">Ditto</span>
                    </small>
                  </span>
                  <span class="v2-inline-actions">
                    <Show when={incoming()}>
                      <button
                        type="button"
                        class="v2-request-action is-accept"
                        classList={{ "is-pending": props.acceptPending }}
                        disabled={props.acceptPending || props.removePending}
                        onClick={() => props.onAccept(friendship.id)}
                      >
                        Accept
                      </button>
                    </Show>
                    <button
                      type="button"
                      class="v2-request-action is-dismiss"
                      classList={{ "is-pending": props.removePending }}
                      disabled={props.acceptPending || props.removePending}
                      onClick={() =>
                        props.onRemove(
                          friendship.id,
                          incoming()
                            ? "Friend request declined"
                            : "Friend request cancelled"
                        )
                      }
                    >
                      {incoming() ? "Decline" : "Cancel"}
                    </button>
                  </span>
                </div>
              )
            }}
          </For>
        </section>
      </Show>

      <section
        class="v2-directory-section v2-all-friends"
        aria-labelledby={`${props.headingIdPrefix}-all-friends-heading`}
      >
        <header class="v2-directory-section-header">
          <h2 id={`${props.headingIdPrefix}-all-friends-heading`}>
            All Friends
          </h2>
          <button
            type="button"
            class="v2-icon-action"
            aria-label={`Sort ${props.sortDirection === "ascending" ? "descending" : "ascending"}`}
            onClick={props.onToggleSort}
          >
            <V2Icon name="sliders" />
          </button>
        </header>

        <Switch>
          <Match when={props.isLoading}>
            <div class="v2-directory-state" role="status">
              Loading friends…
            </div>
          </Match>
          <Match when={props.hasError}>
            <div class="v2-directory-state is-error">
              Friends could not be loaded.
            </div>
          </Match>
          <Match when={props.friends.length === 0}>
            <div class="v2-directory-state">No friends yet.</div>
          </Match>
          <Match when={props.friends.length > 0}>
            <For each={props.friends}>
              {([letter, friendships], index) => (
                <section
                  aria-labelledby={`${props.headingIdPrefix}-friend-group-${index()}`}
                >
                  <p
                    id={`${props.headingIdPrefix}-friend-group-${index()}`}
                    class="v2-directory-letter"
                  >
                    {letter}
                  </p>
                  <For each={friendships}>
                    {(friendship) => {
                      const person = () => friendshipCounterpart(friendship)
                      return (
                        <button
                          type="button"
                          class="v2-person-row"
                          onClick={() => surfaces.openFriend(friendship.id)}
                        >
                          <span class="v2-person-avatar" aria-hidden="true">
                            {initialsFor(person())}
                          </span>
                          <span class="v2-person-copy">
                            <strong>
                              {friendDisplayName(person()) || "Ditto user"}
                            </strong>
                            <small class="v2-person-meta">
                              <Show when={person()?.username}>
                                <span>@{person()?.username}</span>
                              </Show>
                              <span class="v2-person-source-badge">Ditto</span>
                            </small>
                          </span>
                          <V2Icon name="forward" />
                        </button>
                      )
                    }}
                  </For>
                </section>
              )}
            </For>
          </Match>
        </Switch>
      </section>
    </div>
  )
}

function V2FriendDetail(props: {
  friendship: Friendship | undefined
  pending: boolean
  onBack: () => void
}) {
  const removeFriend = useRemoveFriend()
  const [confirmRemove, setConfirmRemove] = createSignal(false)
  const person = createMemo(() =>
    props.friendship ? friendshipCounterpart(props.friendship) : null
  )
  const name = createMemo(
    () => friendDisplayName(person()) || person()?.username || "Ditto friend"
  )

  const shareProfile = async (): Promise<void> => {
    const handle = person()?.username ? `@${person()?.username}` : ""
    const text = [name(), handle, "on Ditto"].filter(Boolean).join(" ")
    try {
      if (navigator.share) {
        await navigator.share({ title: name(), text })
      } else {
        await navigator.clipboard.writeText(text)
        toast.success("Profile copied")
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return
      toast.error("Profile could not be shared")
    }
  }

  const confirmDisconnect = async (): Promise<void> => {
    if (!props.friendship) return
    try {
      await removeFriend.mutateAsync({
        friendshipId: props.friendship.id,
        successMessage: "Friend removed",
      })
      props.onBack()
    } catch {
      setConfirmRemove(false)
    }
  }

  return (
    <section
      class="v2-depth-surface v2-friend-detail"
      aria-label={`${name()} profile`}
      data-main-surface="friends"
    >
      <header class="v2-depth-header">
        <button
          type="button"
          class="v2-header-back"
          aria-label="Back to Friends"
          onClick={props.onBack}
        >
          <V2Icon name="back" />
          <span class="v2-header-back-label">Friends</span>
        </button>
      </header>

      <div class="v2-depth-scroll v2-friend-detail-scroll">
        <Switch>
          <Match when={props.pending}>
            <div class="v2-directory-state" role="status">
              Loading profile…
            </div>
          </Match>
          <Match when={!props.friendship}>
            <div class="v2-directory-state">This friend is unavailable.</div>
          </Match>
          <Match when={props.friendship}>
            <div class="v2-friend-profile-hero">
              <span class="v2-friend-profile-avatar">
                {initialsFor(person())}
              </span>
              <h1>{name()}</h1>
              <Show when={person()?.username}>
                <p>@{person()?.username}</p>
              </Show>
            </div>

            <div class="v2-friend-profile-actions">
              <button type="button" onClick={() => void shareProfile()}>
                <V2Icon name="forward" />
                <span>
                  <strong>Share profile</strong>
                  <small>
                    Send this Ditto contact using the device share sheet
                  </small>
                </span>
              </button>
            </div>

            <div class="v2-friend-profile-danger">
              <Show
                when={confirmRemove()}
                fallback={
                  <button type="button" onClick={() => setConfirmRemove(true)}>
                    Remove friend
                  </button>
                }
              >
                <p>Remove {name()} from your friends?</p>
                <div>
                  <button type="button" onClick={() => setConfirmRemove(false)}>
                    Keep friend
                  </button>
                  <button
                    type="button"
                    disabled={removeFriend.isPending}
                    onClick={() => void confirmDisconnect()}
                  >
                    {removeFriend.isPending ? "Removing…" : "Remove"}
                  </button>
                </div>
              </Show>
            </div>
          </Match>
        </Switch>
      </div>
    </section>
  )
}
