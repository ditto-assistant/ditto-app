import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Match,
  onCleanup,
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
import { useAuth } from "@/hooks/useAuth"
import {
  useAcceptFriendRequest,
  useFriendRequests,
  useFriends,
  useRemoveFriend,
  useSendFriendRequest,
  useUserSearch,
} from "@/hooks/useFriends"
import { requestSettings, setSettingsSurfaceTab } from "@/hooks/useHomeScreen"

type FriendsView = "contacts" | "explore"
type SortDirection = "ascending" | "descending"
const SEARCH_DEBOUNCE_MS = 250

function initialsFor(user: FriendUser | null | undefined): string {
  const label = friendDisplayName(user) || user?.username || "D"
  return label
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("")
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
  const [view, setView] = createSignal<FriendsView>("contacts")
  const [sortDirection, setSortDirection] =
    createSignal<SortDirection>("ascending")
  const [filter, setFilter] = createSignal("")
  let searchInputRef: HTMLInputElement | undefined
  const setSearchInputRef = (element: HTMLInputElement): void => {
    searchInputRef = element
  }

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
  const filteredFriends = createMemo(() => {
    const term = filter().trim().toLowerCase()
    if (!term) return friends()
    return friends().filter((friendship) => {
      const person = friendshipCounterpart(friendship)
      return [friendDisplayName(person), person?.username]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(term)
    })
  })
  const groupedFriends = createMemo(() => {
    const groups = new Map<string, Friendship[]>()
    for (const friendship of filteredFriends()) {
      const person = friendshipCounterpart(friendship)
      const key = (friendDisplayName(person) || person?.username || "#")
        .slice(0, 1)
        .toUpperCase()
      groups.set(key, [...(groups.get(key) ?? []), friendship])
    }
    return [...groups.entries()]
  })

  const showExplore = (): void => {
    setView("explore")
    queueMicrotask(() => searchInputRef?.focus())
  }

  return (
    <section
      class="v2-depth-surface v2-friends-surface"
      data-main-surface="friends"
    >
      <header class="v2-depth-header">
        <button
          type="button"
          class="v2-text-action"
          aria-label={`Sort ${sortDirection() === "ascending" ? "descending" : "ascending"}`}
          onClick={() =>
            setSortDirection((current) =>
              current === "ascending" ? "descending" : "ascending"
            )
          }
        >
          Sort
        </button>
        <button
          type="button"
          class="v2-icon-action"
          onClick={showExplore}
          aria-label="Add friend"
        >
          <V2Icon name="plus" />
        </button>
      </header>

      <div class="v2-depth-scroll">
        <label class="v2-search-field">
          <V2Icon name="search" />
          <input
            ref={setSearchInputRef}
            type="search"
            value={filter()}
            onInput={(event) => setFilter(event.currentTarget.value)}
            placeholder={
              view() === "contacts"
                ? "Search people"
                : "Search names, usernames, or email"
            }
            aria-label={
              view() === "contacts" ? "Search friends" : "Search Ditto profiles"
            }
          />
        </label>

        <div class="v2-segmented" role="tablist" aria-label="Friends view">
          <For each={["contacts", "explore"] as const}>
            {(item) => (
              <button
                type="button"
                role="tab"
                aria-selected={view() === item}
                classList={{ "is-active": view() === item }}
                onClick={() => {
                  setView(item)
                  setFilter("")
                }}
              >
                {item === "contacts" ? "Contacts" : "Explore"}
              </button>
            )}
          </For>
        </div>

        <Switch>
          <Match when={view() === "contacts"}>
            <ContactsView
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
              onExplore={showExplore}
              onAccept={(id) => acceptRequest.mutate(id)}
              onRemove={(id, message) =>
                removeFriend.mutate({
                  friendshipId: id,
                  successMessage: message,
                })
              }
            />
          </Match>
          <Match when={view() === "explore"}>
            <FriendExplore input={filter} />
          </Match>
        </Switch>
      </div>
    </section>
  )
}

function ContactsView(props: {
  friends: [string, Friendship[]][]
  requests: Friendship[]
  isLoading: boolean
  hasError: boolean
  onExplore: () => void
  onAccept: (id: number) => void
  onRemove: (id: number, message: string) => void
}) {
  const { user } = useAuth()
  const openProfile = (): void => {
    setSettingsSurfaceTab("general")
    requestSettings()
  }

  const ownInitials = () =>
    (user()?.displayName || user()?.email || "D")
      .split(/\s+|@/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase())
      .join("")

  return (
    <div class="v2-contact-directory" role="tabpanel" aria-label="Contacts">
      <button type="button" class="v2-person-row" onClick={openProfile}>
        <span class="v2-person-avatar is-own">{ownInitials()}</span>
        <span class="v2-person-copy">
          <strong>{user()?.displayName || "My profile"}</strong>
          <small>My account and public profile</small>
        </span>
        <V2Icon name="forward" />
      </button>

      <button type="button" class="v2-person-row" onClick={props.onExplore}>
        <span class="v2-person-avatar is-outline">
          <V2Icon name="plus" />
        </span>
        <span class="v2-person-copy">
          <strong>Invite friends</strong>
          <small>Your contacts stay private</small>
        </span>
      </button>

      <Show when={props.requests.length > 0}>
        <p class="v2-directory-letter">Requests</p>
        <For each={props.requests}>
          {(friendship) => {
            const person = () => friendshipCounterpart(friendship)
            const incoming = () => friendship.direction === "incoming"
            return (
              <div class="v2-person-row v2-request-row">
                <span class="v2-person-avatar">{initialsFor(person())}</span>
                <span class="v2-person-copy">
                  <strong>{friendDisplayName(person()) || "Ditto user"}</strong>
                  <small>
                    {incoming() ? "Sent you a request" : "Request pending"}
                  </small>
                </span>
                <span class="v2-inline-actions">
                  <Show when={incoming()}>
                    <button
                      type="button"
                      onClick={() => props.onAccept(friendship.id)}
                    >
                      Accept
                    </button>
                  </Show>
                  <button
                    type="button"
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
      </Show>

      <Switch>
        <Match when={props.isLoading}>
          <div class="v2-directory-state" role="status">
            Loading contacts…
          </div>
        </Match>
        <Match when={props.hasError}>
          <div class="v2-directory-state is-error">
            Contacts could not be loaded.
          </div>
        </Match>
        <Match when={props.friends.length === 0}>
          <div class="v2-directory-state">No matching contacts yet.</div>
        </Match>
        <Match when={props.friends.length > 0}>
          <For each={props.friends}>
            {([letter, friendships]) => (
              <section aria-labelledby={`friends-${letter}`}>
                <p id={`friends-${letter}`} class="v2-directory-letter">
                  {letter}
                </p>
                <For each={friendships}>
                  {(friendship) => {
                    const person = () => friendshipCounterpart(friendship)
                    return (
                      <div class="v2-person-row">
                        <span class="v2-person-avatar">
                          {initialsFor(person())}
                        </span>
                        <span class="v2-person-copy">
                          <strong>
                            {friendDisplayName(person()) || "Ditto user"}
                          </strong>
                          <small>
                            {person()?.username
                              ? `@${person()?.username} · Ditto`
                              : "Ditto connection"}
                          </small>
                        </span>
                      </div>
                    )
                  }}
                </For>
              </section>
            )}
          </For>
        </Match>
      </Switch>
    </div>
  )
}

function FriendExplore(props: { input: () => string }) {
  const [term, setTerm] = createSignal("")
  let debounceTimer: ReturnType<typeof setTimeout> | undefined
  onCleanup(() => clearTimeout(debounceTimer))

  const search = useUserSearch(term)
  const sendRequest = useSendFriendRequest()
  const results = createMemo<FriendUser[]>(() =>
    search.isLoading || search.isPending ? [] : (search.data ?? [])
  )

  createEffect(() => {
    const input = props.input()
    clearTimeout(debounceTimer)
    debounceTimer = setTimeout(() => setTerm(input.trim()), SEARCH_DEBOUNCE_MS)
  })

  return (
    <div
      class="v2-explore-directory"
      role="tabpanel"
      aria-label="Explore Ditto profiles"
    >
      <p class="v2-source-note">
        Results come from Ditto profiles. Contact-book discovery is not enabled
        in this local UI.
      </p>
      <Switch>
        <Match when={term().length < 2}>
          <div class="v2-directory-state">
            Search a name, username, or exact email to connect.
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
          <div class="v2-directory-state">No matching Ditto profiles.</div>
        </Match>
        <Match when={results().length > 0}>
          <For each={results()}>
            {(profile) => (
              <div class="v2-person-row">
                <span class="v2-person-avatar">{initialsFor(profile)}</span>
                <span class="v2-person-copy">
                  <strong>
                    {friendDisplayName(profile) || `@${profile.username}`}
                  </strong>
                  <small>
                    {profile.username
                      ? `@${profile.username} · Ditto`
                      : "Ditto profile"}
                  </small>
                </span>
                <button
                  type="button"
                  class="v2-connect-button"
                  disabled={sendRequest.isPending || !profile.username}
                  onClick={() => {
                    if (profile.username)
                      sendRequest.mutate({ username: profile.username })
                  }}
                >
                  Connect
                </button>
              </div>
            )}
          </For>
        </Match>
      </Switch>
    </div>
  )
}
