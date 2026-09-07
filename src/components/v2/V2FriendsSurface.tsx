import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  Match,
  on,
  onCleanup,
  Show,
  Switch,
} from "solid-js"
import {
  friendDisplayName,
  type Friendship,
  friendshipCounterpart,
  type FriendUser,
  type SendFriendRequestInput,
} from "@/api/friends"
import { V2Icon } from "@/components/v2/V2Brand"
import { msg, useT } from "@/i18n"
import {
  useAcceptFriendRequest,
  useFriendProfile,
  useFriendRequests,
  useFriends,
  useRemoveFriend,
  useSendFriendRequest,
  useUserSearch,
} from "@/hooks/useFriends"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useAuth } from "@/hooks/useAuth"
import { useUser } from "@/hooks/useUser"
import { v2DisplayName, v2Initials } from "@/components/v2/v2DisplayIdentity"
import { V2_DESKTOP_MEDIA_QUERY } from "@/lib/v2Shell"
import { toast } from "sonner-solid"

type SortDirection = "ascending" | "descending"
const SEARCH_DEBOUNCE_MS = 250

function initialsFor(user: FriendUser | null | undefined): string {
  return v2Initials(
    { displayName: friendDisplayName(user), username: user?.username },
    "D"
  )
}

function V2PersonAvatar(props: {
  user?: FriendUser | null
  fallback: string
  src?: string
  class?: string
}) {
  const profile = useFriendProfile(() => props.user?.username ?? "")
  const avatarURL = createMemo(
    () => props.src || (profile.isSuccess ? profile.data?.avatarURL || "" : "")
  )
  const [avatarFailed, setAvatarFailed] = createSignal(false)

  createEffect(on(avatarURL, () => setAvatarFailed(false)))

  return (
    <span
      class={`v2-person-avatar${props.class ? ` ${props.class}` : ""}`}
      aria-hidden="true"
    >
      <Show when={avatarURL() && !avatarFailed()} fallback={props.fallback}>
        <img src={avatarURL()} alt="" onError={() => setAvatarFailed(true)} />
      </Show>
    </span>
  )
}

function profileIdentity(user: FriendUser): string {
  const displayName = friendDisplayName(user)
  const username = user.username?.trim() ?? ""

  if (displayName && username && displayName !== username) {
    return `${displayName} (@${username})`
  }
  if (username) return `@${username}`
  return displayName || "Ditto user"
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
  const isDesktop = useMediaQuery(V2_DESKTOP_MEDIA_QUERY)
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
  const t = useT()
  return (
    <section
      class="v2-depth-surface v2-friend-selection-state"
      aria-label={t(msg("Friend details"))}
      data-main-surface="friends"
    >
      <h1 class="sr-only">{t(msg("Friend details"))}</h1>
      <div class="v2-depth-scroll v2-friend-selection-scroll">
        <div class="v2-friend-selection-copy">
          <span class="v2-friend-selection-mark" aria-hidden="true">
            <span>DR</span>
            <span>MC</span>
            <span class="v2-friend-selection-icon">
              <V2Icon name="people" />
            </span>
          </span>
          <h2>{t(msg("Choose a friend"))}</h2>
          <p>
            {t(msg("Select someone in the sidebar to view their profile."))}
          </p>
        </div>
      </div>
    </section>
  )
}

export function V2FriendsSidebarDirectory() {
  return <V2FriendsDirectory sidebar />
}

function V2FriendsDirectory(props: { sidebar?: boolean }) {
  const t = useT()
  const surfaces = useSurfaceCoordinator()
  const { user } = useAuth()
  const profile = useUser()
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
  const myName = createMemo(() =>
    v2DisplayName(
      {
        displayName: user()?.displayName,
        email: user()?.email,
      },
      "Your profile"
    )
  )
  const myAvatarURL = createMemo(() => {
    if (profile.isPending || profile.isLoading) return user()?.photoURL || ""
    return profile.data?.avatarURL || user()?.photoURL || ""
  })

  const showExplore = (): void => {
    surfaces.openFriends("explore")
  }

  const viewTabs = () => (
    <div
      class="v2-segmented"
      role="tablist"
      aria-label={t(msg("Friends views"))}
    >
      <For each={["contacts", "explore"] as const}>
        {(view) => (
          <button
            id={`${directoryId}-${view}-tab`}
            type="button"
            role="tab"
            aria-selected={surfaces.friendsView() === view}
            aria-controls={`${directoryId}-${view}-panel`}
            classList={{ "is-active": surfaces.friendsView() === view }}
            onClick={() => surfaces.openFriends(view)}
          >
            {view === "contacts" ? t(msg("Friends")) : t(msg("For You"))}
          </button>
        )}
      </For>
    </div>
  )

  return (
    <section
      class="v2-depth-surface v2-friends-surface"
      classList={{ "is-sidebar-directory": !!props.sidebar }}
      data-main-surface={props.sidebar ? undefined : "friends"}
    >
      <Show when={props.sidebar}>
        <header class="v2-sidebar-section-header">
          <span>
            <strong>{t(msg("Friends"))}</strong>
            <small>{t(msg("People you know"))}</small>
          </span>
          <button
            type="button"
            onClick={showExplore}
            aria-label={t(msg("Find friends"))}
          >
            <V2Icon name="plus" />
          </button>
        </header>
      </Show>
      <Show when={!props.sidebar}>
        <header class="v2-depth-header v2-friends-header">
          <h1 class="sr-only">{t(msg("Friends"))}</h1>
          {viewTabs()}
          <button
            type="button"
            class="v2-icon-action"
            onClick={showExplore}
            aria-label={t(msg("Add friend"))}
          >
            <V2Icon name="plus" />
          </button>
        </header>
      </Show>

      <div class="v2-depth-scroll">
        <Show when={props.sidebar}>{viewTabs()}</Show>

        <Switch>
          <Match when={surfaces.friendsView() === "contacts"}>
            <ContactsView
              id={`${directoryId}-contacts-panel`}
              labelledBy={`${directoryId}-contacts-tab`}
              headingIdPrefix={directoryId}
              myName={myName()}
              myEmail={user()?.email ?? null}
              myAvatarURL={myAvatarURL()}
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
          </Match>
          <Match when={surfaces.friendsView() === "explore"}>
            <FriendExplore
              id={`${directoryId}-explore-panel`}
              labelledBy={`${directoryId}-explore-tab`}
              requests={requests()}
              requestsPending={
                requestsQuery.isPending || requestsQuery.isLoading
              }
            />
          </Match>
        </Switch>
      </div>
    </section>
  )
}

function ContactsView(props: {
  id: string
  labelledBy: string
  headingIdPrefix: string
  myName: string
  myEmail: string | null
  myAvatarURL: string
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
  const t = useT()
  const surfaces = useSurfaceCoordinator()
  const [requestsOpen, setRequestsOpen] = createSignal(false)
  const requestsContentId = `${props.headingIdPrefix}-friend-requests-content`

  return (
    <div
      id={props.id}
      class="v2-contact-directory"
      role="tabpanel"
      aria-labelledby={props.labelledBy}
    >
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
          <V2PersonAvatar
            fallback={v2Initials(props.myName, "D")}
            src={props.myAvatarURL}
          />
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
          aria-label={t(msg("Friend Requests"))}
        >
          <button
            type="button"
            class="v2-friend-requests-toggle"
            aria-expanded={requestsOpen()}
            aria-controls={requestsContentId}
            aria-label={`Friend Requests, ${props.requests.length} pending`}
            onClick={() => setRequestsOpen((open) => !open)}
          >
            <span>
              <strong>{t(msg("Friend Requests"))}</strong>
              <small>{props.requests.length}</small>
            </span>
            <V2Icon name="down" class={requestsOpen() ? "is-open" : ""} />
          </button>
          <Show when={requestsOpen()}>
            <div id={requestsContentId} class="v2-friend-request-list">
              <For each={props.requests}>
                {(friendship) => {
                  const person = () => friendshipCounterpart(friendship)
                  const incoming = () => friendship.direction === "incoming"
                  return (
                    <div class="v2-person-row v2-request-row">
                      <V2PersonAvatar
                        user={person()}
                        fallback={initialsFor(person())}
                      />
                      <span class="v2-person-copy">
                        <strong>
                          {friendDisplayName(person()) || "Ditto user"}
                        </strong>
                        <small class="v2-person-meta">
                          <span>
                            {incoming()
                              ? t(msg("Sent you a request"))
                              : t(msg("Request pending"))}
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
                            disabled={
                              props.acceptPending || props.removePending
                            }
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
                                ? t(msg("Friend request declined"))
                                : t(msg("Friend request cancelled"))
                            )
                          }
                        >
                          {incoming() ? t(msg("Decline")) : t(msg("Cancel"))}
                        </button>
                      </span>
                    </div>
                  )
                }}
              </For>
            </div>
          </Show>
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
            <Show
              when={props.sortDirection === "ascending"}
              fallback={<V2Icon name="friends-sort-descending" />}
            >
              <V2Icon name="friends-sort-ascending" />
            </Show>
          </button>
        </header>

        <Switch>
          <Match when={props.isLoading}>
            <div class="v2-friends-loading" role="status">
              <span class="sr-only">{t(msg("Loading friends…"))}</span>
              <For each={[0, 1, 2]}>
                {() => (
                  <span class="v2-friends-skeleton-row" aria-hidden="true">
                    <span />
                    <span />
                  </span>
                )}
              </For>
            </div>
          </Match>
          <Match when={props.hasError}>
            <div class="v2-directory-state is-error">
              Friends could not be loaded.
            </div>
          </Match>
          <Match when={props.friends.length === 0}>
            <div class="v2-directory-state v2-directory-empty-actions">
              <span>
                <strong>{t(msg("No friends yet"))}</strong>
                <small>
                  {t(msg("Find someone on Ditto to start connecting."))}
                </small>
              </span>
              <button
                type="button"
                onClick={() => surfaces.openFriends("explore")}
              >
                Find people
              </button>
            </div>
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
                          <V2PersonAvatar
                            user={person()}
                            fallback={initialsFor(person())}
                          />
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

function FriendExplore(props: {
  id: string
  labelledBy: string
  requests: Friendship[]
  requestsPending: boolean
}) {
  const t = useT()
  const surfaces = useSurfaceCoordinator()
  const [input, setInput] = createSignal(surfaces.friendsSearchQuery())
  const [term, setTerm] = createSignal(surfaces.friendsSearchQuery().trim())
  let debounceTimer: ReturnType<typeof setTimeout> | undefined
  onCleanup(() => clearTimeout(debounceTimer))

  const search = useUserSearch(term)
  const sendRequest = useSendFriendRequest()
  const [sendingProfileUID, setSendingProfileUID] = createSignal<string | null>(
    null
  )
  const [sentProfileUIDs, setSentProfileUIDs] = createSignal<string[]>([])
  const results = createMemo<FriendUser[]>(() =>
    search.isLoading || search.isPending ? [] : (search.data ?? [])
  )
  const outgoingPendingUIDs = createMemo<string[]>(() => {
    if (props.requestsPending) return []
    return props.requests.flatMap((request) => {
      if (request.status !== "pending" || request.direction !== "outgoing") {
        return []
      }
      const person = friendshipCounterpart(request)
      return person?.uid ? [person.uid] : []
    })
  })

  const updateSearch = (value: string): void => {
    setInput(value)
    surfaces.setFriendsSearchQuery(value)
    clearTimeout(debounceTimer)
    debounceTimer = setTimeout(() => setTerm(value.trim()), SEARCH_DEBOUNCE_MS)
  }

  // The field invites an exact-email search, and the search schema maps a
  // missing username to "". Keying Connect solely off `username` therefore let
  // users find an email-only profile and then be unable to add it. The friend
  // API takes `{ email }` too, so fall back to the term that surfaced the row.
  const searchedEmail = (): string => {
    const value = term()
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) ? value : ""
  }
  const requestTargetFor = (
    profile: FriendUser
  ): SendFriendRequestInput | null => {
    if (profile.username) return { username: profile.username }
    const email = searchedEmail()
    return email ? { email } : null
  }
  const requestSentFor = (profile: FriendUser): boolean =>
    sentProfileUIDs().includes(profile.uid) ||
    outgoingPendingUIDs().includes(profile.uid)

  return (
    <div
      id={props.id}
      class="v2-contact-directory"
      role="tabpanel"
      aria-labelledby={props.labelledBy}
    >
      <label class="v2-search-field">
        <V2Icon name="search" />
        <input
          type="search"
          value={input()}
          onInput={(event) => updateSearch(event.currentTarget.value)}
          placeholder={t(msg("Search names, usernames, or email"))}
          aria-label={t(msg("Search Ditto profiles"))}
        />
      </label>

      <Switch>
        <Match when={term().length < 2}>
          <div class="v2-directory-state">
            Suggestions will appear here as they become available. Search a
            name, username, or exact email to connect.
          </div>
        </Match>
        <Match when={search.isLoading || search.isPending}>
          <div class="v2-directory-state" role="status">
            Searching profiles…
          </div>
        </Match>
        <Match when={search.isError && results().length === 0}>
          <div class="v2-directory-state is-error">
            Profiles could not be searched.
          </div>
        </Match>
        <Match when={results().length === 0}>
          <div class="v2-directory-state">
            {t(msg("No matching Ditto profiles."))}
          </div>
        </Match>
        <Match when={results().length > 0}>
          <For each={results()}>
            {(profile) => {
              const isSent = (): boolean => requestSentFor(profile)
              const isSending = (): boolean =>
                sendingProfileUID() === profile.uid && sendRequest.isPending
              const actionLabel = (): string => {
                const identity = profileIdentity(profile)
                if (isSent()) return `Friend request sent to ${identity}`
                if (isSending()) return `Sending friend request to ${identity}`
                return `Connect with ${identity}`
              }

              return (
                <div
                  class="v2-person-row"
                  role="group"
                  aria-label={`${profileIdentity(profile)} profile`}
                >
                  <V2PersonAvatar
                    user={profile}
                    fallback={initialsFor(profile)}
                  />
                  <span class="v2-person-copy">
                    <strong>
                      {friendDisplayName(profile) || `@${profile.username}`}
                    </strong>
                    <small>
                      {profile.username
                        ? `@${profile.username} · Ditto`
                        : t(msg("Ditto profile"))}
                    </small>
                  </span>
                  <button
                    type="button"
                    class="v2-request-action v2-profile-connect-action is-accept"
                    aria-label={actionLabel()}
                    classList={{
                      "is-pending": isSending(),
                      "is-sent": isSent(),
                    }}
                    disabled={
                      sendRequest.isPending ||
                      props.requestsPending ||
                      isSent() ||
                      !requestTargetFor(profile)
                    }
                    onClick={() => {
                      const target = requestTargetFor(profile)
                      if (!target || isSent()) return
                      setSendingProfileUID(profile.uid)
                      sendRequest.mutate(target, {
                        onSuccess: () =>
                          setSentProfileUIDs((uids) =>
                            uids.includes(profile.uid)
                              ? uids
                              : [...uids, profile.uid]
                          ),
                        onSettled: () => setSendingProfileUID(null),
                      })
                    }}
                  >
                    <Switch fallback="Connect">
                      <Match when={isSent()}>
                        <V2Icon name="check" />
                        Sent
                      </Match>
                      <Match when={isSending()}>{t(msg("Sending…"))}</Match>
                    </Switch>
                  </button>
                </div>
              )
            }}
          </For>
        </Match>
      </Switch>
    </div>
  )
}

function V2FriendDetail(props: {
  friendship: Friendship | undefined
  pending: boolean
  onBack: () => void
}) {
  const t = useT()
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
        successMessage: t(msg("Friend removed")),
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
          aria-label={t(msg("Back to Friends"))}
          onClick={props.onBack}
        >
          <V2Icon name="back" />
          <span class="v2-header-back-label">{t(msg("Friends"))}</span>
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
            <div class="v2-directory-state">
              {t(msg("This friend is unavailable."))}
            </div>
          </Match>
          <Match when={props.friendship}>
            <div class="v2-friend-profile-hero">
              <V2PersonAvatar
                class="v2-friend-profile-avatar"
                user={person()}
                fallback={initialsFor(person())}
              />
              <h1>{name()}</h1>
              <Show when={person()?.username}>
                <p>@{person()?.username}</p>
              </Show>
            </div>

            <div class="v2-friend-profile-actions">
              <button type="button" onClick={() => void shareProfile()}>
                <V2Icon name="forward" />
                <span>
                  <strong>{t(msg("Share profile"))}</strong>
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
                    {removeFriend.isPending
                      ? t(msg("Removing…"))
                      : t(msg("Remove"))}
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
