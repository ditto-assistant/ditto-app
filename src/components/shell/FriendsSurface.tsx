import { PageHeading } from "@/components/shell/PageHeading"
import { queryData } from "@/lib/queryData"
import "./StudioDirectories.css"
import "./StudioConnections.css"
import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  flush,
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
  type SendFriendRequestInput,
} from "@/api/friends"
import { BrandIcon } from "@/components/shell/Brand"
import { useProfileIdentity } from "@/components/shell/ProfileMenu"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { msg, Plural, useT } from "@/i18n"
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
import { identityInitials } from "@/components/shell/displayIdentity"
import { peopleSearchLimitLine } from "@/lib/errors/limitRefusal"
import { isComposingKey } from "@/lib/isComposingKey"
import { DESKTOP_MEDIA_QUERY } from "@/lib/shell"
import { userAvatarSrc } from "@/lib/userAvatar"
import { toast } from "@/lib/toast"

type SortDirection = "ascending" | "descending"
const SEARCH_DEBOUNCE_MS = 250

// Dismiss returns focus to the opener before Enter may be released.
function preventSearchReopen(event: KeyboardEvent) {
  if (event.key === "Enter" && event.repeat && !isComposingKey(event))
    event.preventDefault()
}

function initialsFor(user: FriendUser | null | undefined): string {
  return identityInitials(
    { displayName: friendDisplayName(user), username: user?.username },
    "D"
  )
}

function PersonAvatar(props: {
  user?: FriendUser | null
  fallback: string
  src?: string
  class?: string
}) {
  const profile = useFriendProfile(() => props.user?.username ?? "")
  const avatarURL = createMemo(() =>
    userAvatarSrc(
      props.src,
      profile.isSuccess ? queryData(profile)?.avatarURL : undefined
    )
  )
  const [avatarFailed, setAvatarFailed] = createSignal(false)

  createEffect(avatarURL, () => {
    setAvatarFailed(false)
  })

  return (
    <span
      class={`person-avatar${props.class ? ` ${props.class}` : ""}`}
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

export default function FriendsSurface() {
  const isDesktop = useMediaQuery(DESKTOP_MEDIA_QUERY)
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
    return (queryData(friendsQuery) ?? []).find(
      (friendship) => friendship.id === surfaces.selectedFriendshipId()
    )
  })

  // Undefined until the list has loaded, and when it could not be loaded.
  const friendCount = createMemo(() =>
    friendsQuery.isPending || friendsQuery.isLoading
      ? undefined
      : queryData(friendsQuery)?.length
  )

  return (
    <Show
      when={isDesktop()}
      fallback={
        <Show
          when={surfaces.selectedFriendshipId() !== null}
          fallback={<FriendsDirectory />}
        >
          <FriendDetail
            friendship={selectedFriendship()}
            pending={friendsQuery.isPending || friendsQuery.isLoading}
            onBack={surfaces.clearFriendSelection}
          />
        </Show>
      }
    >
      <div class="friends-layout">
        <FriendsDirectory />
        <Show
          when={surfaces.selectedFriendshipId()}
          keyed
          fallback={<FriendSelectionState friendCount={friendCount()} />}
        >
          {(_friendshipId) => (
            <FriendDetail
              besideDirectory
              friendship={selectedFriendship()}
              pending={friendsQuery.isPending || friendsQuery.isLoading}
              onBack={surfaces.clearFriendSelection}
            />
          )}
        </Show>
      </div>
    </Show>
  )
}

function FriendSelectionState(props: { friendCount: number | undefined }) {
  const t = useT()
  return (
    <section
      class="depth-surface friend-selection-state"
      aria-label={t(msg("Friend details"))}
      data-main-surface="friends"
    >
      <h2 class="sr-only">{t(msg("Friend details"))}</h2>
      <div class="depth-scroll friend-selection-scroll">
        <div class="friend-selection-copy">
          <span class="friend-selection-mark" aria-hidden="true">
            <BrandIcon name="people" />
          </span>
          {/* The directory beside this reports loading and errors. */}
          <Switch>
            <Match when={props.friendCount === 0}>
              <h2>{t(msg("No profile to show yet"))}</h2>
              <p>{t(msg("Add a friend to see their profile here."))}</p>
            </Match>
            <Match when={props.friendCount}>
              <h2>{t(msg("Choose a friend"))}</h2>
              <p>{t(msg("Select a friend to view their profile."))}</p>
            </Match>
          </Switch>
        </div>
      </div>
    </section>
  )
}

export function FriendsSidebarDirectory() {
  return <FriendsDirectory sidebar />
}

function FriendsDirectory(props: { sidebar?: boolean }) {
  const t = useT()
  const surfaces = useSurfaceCoordinator()
  const { user } = useAuth()
  // The account menu's own name and photo, so one person is not shown two ways
  // on one screen (DITTO-4114).
  const identity = useProfileIdentity()
  const directoryId = createUniqueId()
  let addFriendTrigger: HTMLButtonElement | undefined
  // The button in this directory that opened the dialog. Unset when it was
  // opened from elsewhere, such as the Create sheet.
  let searchOpener: HTMLButtonElement | undefined
  const openSearch = (
    event: MouseEvent & { currentTarget: HTMLButtonElement }
  ): void => {
    searchOpener = event.currentTarget
    surfaces.openFriendSearch()
  }
  const [sortDirection, setSortDirection] =
    createSignal<SortDirection>("ascending")

  const friendsQuery = useFriends()
  const requestsQuery = useFriendRequests()
  const acceptRequest = useAcceptFriendRequest()
  const removeFriend = useRemoveFriend()

  const friends = createMemo(() =>
    friendsQuery.isPending || friendsQuery.isLoading
      ? []
      : [...(queryData(friendsQuery) ?? [])].sort((left, right) =>
          compareFriendships(left, right, sortDirection())
        )
  )
  const requests = createMemo(() =>
    requestsQuery.isPending || requestsQuery.isLoading
      ? []
      : (queryData(requestsQuery) ?? [])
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

  return (
    <section
      class={[
        "depth-surface friends-surface",
        { "is-sidebar-directory": !!props.sidebar },
      ]}
      data-main-surface={props.sidebar ? undefined : "friends"}
    >
      <Show when={props.sidebar}>
        <header class="sidebar-section-header">
          <span>
            <strong>{t(msg("Friends"))}</strong>
            <small>{t(msg("People you know"))}</small>
          </span>
          <button
            type="button"
            ref={(element) => {
              addFriendTrigger = element
            }}
            onKeyDown={preventSearchReopen}
            onClick={openSearch}
            aria-haspopup="dialog"
            aria-label={t(msg("Find friends"))}
          >
            <BrandIcon name="plus" />
          </button>
        </header>
      </Show>
      <Show when={!props.sidebar}>
        <header class="depth-header friends-header">
          <div class="friends-header-title">
            <PageHeading>{t(msg("Friends"))}</PageHeading>
          </div>
          <button
            type="button"
            class="directory-primary-action"
            ref={(element) => {
              addFriendTrigger = element
            }}
            onKeyDown={preventSearchReopen}
            onClick={openSearch}
            aria-haspopup="dialog"
            aria-label={t(msg("Add friend"))}
          >
            <BrandIcon name="plus" />
            <span>{t(msg("Add friend"))}</span>
          </button>
        </header>
      </Show>

      <div class="depth-scroll">
        <ContactsView
          headingIdPrefix={directoryId}
          myName={identity.name()}
          myEmail={user()?.email ?? null}
          myAvatarURL={identity.avatarURL() || ""}
          friends={groupedFriends()}
          requests={requests()}
          isLoading={friendsQuery.isPending || friendsQuery.isLoading}
          hasError={friendsQuery.isError && friends().length === 0}
          onRetryFriends={() => void friendsQuery.refetch()}
          requestsLoading={requestsQuery.isPending || requestsQuery.isLoading}
          requestsError={requestsQuery.isError && requests().length === 0}
          onRetryRequests={() => void requestsQuery.refetch()}
          sortDirection={sortDirection()}
          acceptPending={acceptRequest.isPending}
          removePending={removeFriend.isPending}
          onFindPeople={openSearch}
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
      </div>
      <Dialog
        open={surfaces.friendSearchOpen()}
        onOpenChange={(open) => {
          if (!open) surfaces.closeFriendSearch()
        }}
      >
        <DialogContent
          class="portal-scope max-h-[80dvh] overflow-y-auto"
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            // "Find people" goes away once the list has a friend.
            const trigger = searchOpener?.isConnected
              ? searchOpener
              : addFriendTrigger
            searchOpener = undefined
            trigger?.focus({ preventScroll: true })
          }}
        >
          <DialogHeader class="pr-8 text-left">
            <DialogTitle>{t(msg("Add friend"))}</DialogTitle>
            <DialogDescription>
              {t(msg("Search by name, username, or exact email."))}
            </DialogDescription>
          </DialogHeader>
          <FriendSearch
            requests={requests()}
            requestsPending={requestsQuery.isPending || requestsQuery.isLoading}
          />
        </DialogContent>
      </Dialog>
    </section>
  )
}

function ContactsView(props: {
  headingIdPrefix: string
  myName: string
  myEmail: string | null
  myAvatarURL: string
  friends: [string, Friendship[]][]
  requests: Friendship[]
  isLoading: boolean
  hasError: boolean
  onRetryFriends: () => void
  requestsLoading: boolean
  requestsError: boolean
  onRetryRequests: () => void
  sortDirection: SortDirection
  acceptPending: boolean
  removePending: boolean
  onFindPeople: (
    event: MouseEvent & { currentTarget: HTMLButtonElement }
  ) => void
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
    <div class="contact-directory">
      <section
        class="directory-section my-card-section"
        aria-labelledby={`${props.headingIdPrefix}-my-card-heading`}
      >
        <h2 id={`${props.headingIdPrefix}-my-card-heading`} class="sr-only">
          My card
        </h2>
        <button
          type="button"
          class="person-row"
          aria-label={`Open ${props.myName} profile`}
          onClick={props.onOpenMyCard}
        >
          <PersonAvatar
            fallback={identityInitials(props.myName, "D")}
            src={props.myAvatarURL}
          />
          <span class="person-copy">
            <strong>{props.myName}</strong>
            <small>{props.myEmail || "Your profile"}</small>
          </span>
          <BrandIcon name="forward" />
        </button>
      </section>

      <Show when={props.requestsError}>
        <div class="directory-state is-error" role="alert">
          <p>{t(msg("Friend requests could not be loaded."))}</p>
          <button
            type="button"
            class="text-action"
            onClick={props.onRetryRequests}
          >
            {t(msg("Retry friend requests"))}
          </button>
        </div>
      </Show>
      <Show when={props.requestsLoading && props.requests.length === 0}>
        <div class="directory-state" role="status">
          {t(msg("Loading friend requests…"))}
        </div>
      </Show>
      <Show when={props.requests.length > 0}>
        <section
          class="directory-section"
          aria-label={t(msg("Friend requests"))}
        >
          <button
            type="button"
            class="friend-requests-toggle"
            aria-expanded={requestsOpen() ? "true" : "false"}
            aria-controls={requestsContentId}
            aria-label={`Friend requests, ${props.requests.length} pending`}
            onClick={() => setRequestsOpen((open) => !open)}
          >
            <span>
              <strong>{t(msg("Friend requests"))}</strong>
              <small>{props.requests.length}</small>
            </span>
            <BrandIcon name="down" class={requestsOpen() ? "is-open" : ""} />
          </button>
          <Show when={requestsOpen()}>
            <div id={requestsContentId} class="friend-request-list">
              <For each={props.requests}>
                {(friendship) => {
                  const person = () => friendshipCounterpart(friendship)
                  const incoming = () => friendship.direction === "incoming"
                  return (
                    <div class="person-row request-row">
                      <PersonAvatar
                        user={person()}
                        fallback={initialsFor(person())}
                      />
                      <span class="person-copy">
                        <strong>
                          {friendDisplayName(person()) || "Ditto user"}
                        </strong>
                        <small class="person-meta">
                          <span>
                            {incoming()
                              ? t(msg("Sent you a request"))
                              : t(msg("Request pending"))}
                          </span>
                        </small>
                      </span>
                      <span class="inline-actions">
                        <Show when={incoming()}>
                          <button
                            type="button"
                            class={[
                              "is-accept",
                              { "is-pending": props.acceptPending },
                            ]}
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
                          class={[
                            "is-dismiss",
                            { "is-pending": props.removePending },
                          ]}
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
        class="directory-section"
        aria-labelledby={`${props.headingIdPrefix}-all-friends-heading`}
      >
        <header class="directory-section-header">
          <h2 id={`${props.headingIdPrefix}-all-friends-heading`}>
            All friends
          </h2>
          <button
            type="button"
            class="icon-action"
            aria-label={`Sort ${props.sortDirection === "ascending" ? "descending" : "ascending"}`}
            onClick={props.onToggleSort}
          >
            <Show
              when={props.sortDirection === "ascending"}
              fallback={<BrandIcon name="friends-sort-descending" />}
            >
              <BrandIcon name="friends-sort-ascending" />
            </Show>
          </button>
        </header>

        <Switch>
          <Match when={props.isLoading}>
            <div class="friends-loading" role="status">
              <span class="sr-only">{t(msg("Loading friends…"))}</span>
              <For each={[0, 1, 2]}>
                {() => (
                  <span class="friends-skeleton-row" aria-hidden="true">
                    <span />
                    <span />
                  </span>
                )}
              </For>
            </div>
          </Match>
          <Match when={props.hasError}>
            <div class="directory-state is-error" role="alert">
              <p>{t(msg("Friends could not be loaded."))}</p>
              <button
                type="button"
                class="directory-primary-action"
                onClick={props.onRetryFriends}
              >
                {t(msg("Try again"))}
              </button>
            </div>
          </Match>
          <Match when={props.friends.length === 0}>
            <div class="directory-state directory-empty-actions">
              <span>
                <strong>{t(msg("No friends yet"))}</strong>
                <small>
                  {t(msg("Find someone on Ditto to start connecting."))}
                </small>
              </span>
              <button
                type="button"
                onKeyDown={preventSearchReopen}
                onClick={props.onFindPeople}
                aria-haspopup="dialog"
              >
                {t(msg("Find people"))}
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
                    class={
                      props.friends.reduce(
                        (count, [, rows]) => count + rows.length,
                        0
                      ) > 8
                        ? "directory-letter"
                        : "sr-only"
                    }
                  >
                    {letter}
                  </p>
                  <For each={friendships}>
                    {(friendship) => {
                      const person = () => friendshipCounterpart(friendship)
                      return (
                        <button
                          type="button"
                          class="person-row"
                          onClick={() => surfaces.openFriend(friendship.id)}
                        >
                          <PersonAvatar
                            user={person()}
                            fallback={initialsFor(person())}
                          />
                          <span class="person-copy">
                            <strong>
                              {friendDisplayName(person()) || "Ditto user"}
                            </strong>
                            <small class="person-meta">
                              <Show when={person()?.username}>
                                <span>@{person()?.username}</span>
                              </Show>
                            </small>
                          </span>
                          <BrandIcon name="forward" />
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

/**
 * The names that identify a person: the handle, and the account id when the
 * server gives it (for strangers it sends none, or a temporary "ref:" value).
 */
function namesFor(person: FriendUser): string[] {
  const handle = person.username ? `@${person.username.toLowerCase()}` : ""
  const uid = person.uid.startsWith("ref:") ? "" : person.uid
  return [handle, uid].filter(Boolean)
}

function FriendSearch(props: {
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
  const [sendingTo, setSendingTo] = createSignal<string[]>([])
  const [sentTo, setSentTo] = createSignal<string[]>([])
  const results = createMemo<FriendUser[]>(() =>
    search.isPending ? [] : (queryData(search) ?? [])
  )
  const isSearching = (): boolean =>
    input().trim() !== term() || search.isPending
  const outgoingPending = createMemo<string[]>(() => {
    if (props.requestsPending) return []
    return props.requests.flatMap((request) => {
      if (request.status !== "pending" || request.direction !== "outgoing") {
        return []
      }
      const person = friendshipCounterpart(request)
      return [
        ...(person ? namesFor(person) : []),
        request.friendEmail?.toLowerCase() ?? "",
      ].filter(Boolean)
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
  // The only person a typed email finds is known by it too. With more than one
  // (somebody put an address in their name) it doesn't say whose it is.
  const rowNames = (profile: FriendUser): string[] => {
    const email = results().length === 1 ? searchedEmail().toLowerCase() : ""
    return [...namesFor(profile), email].filter(Boolean)
  }
  const isOneOf = (profile: FriendUser, names: string[]): boolean =>
    rowNames(profile).some((name) => names.includes(name))
  const requestSentFor = (profile: FriendUser): boolean =>
    isOneOf(profile, sentTo()) || isOneOf(profile, outgoingPending())

  return (
    <div class="contact-directory">
      <label class="search-field">
        <BrandIcon name="search" />
        <input
          type="search"
          value={input()}
          onInput={(event) => updateSearch(event.currentTarget.value)}
          placeholder={t(msg("Search names, usernames, or email"))}
          aria-label={t(msg("Search Ditto profiles"))}
        />
      </label>

      {/* Stays mounted so that each new message is announced. */}
      <div role="status">
        <Switch>
          <Match when={input().trim().length < 2}>
            <div class="directory-state">
              {t(
                msg("Enter at least two characters to find someone on Ditto.")
              )}
            </div>
          </Match>
          <Match when={isSearching()}>
            <div class="directory-state">{t(msg("Searching profiles…"))}</div>
          </Match>
          <Match when={results().length > 0}>
            <span class="sr-only">
              <Plural n={results().length} one="1 result" other="{n} results" />
            </span>
          </Match>
          <Match when={peopleSearchLimitLine(search.error, t)}>
            {(line) => <div class="directory-state">{line()}</div>}
          </Match>
          <Match when={!search.isError}>
            <div class="directory-state">
              {t(msg("No matching Ditto profiles."))}
            </div>
          </Match>
        </Switch>
      </div>

      <Switch>
        <Match when={input().trim().length < 2 || isSearching()}>{null}</Match>
        <Match when={results().length > 0}>
          <For each={results()}>
            {(profile) => {
              const isSent = (): boolean => requestSentFor(profile)
              const isSending = (): boolean =>
                isOneOf(profile, sendingTo()) && sendRequest.isPending
              const actionLabel = (): string => {
                const identity = profileIdentity(profile)
                if (isSent()) return `Friend request sent to ${identity}`
                if (isSending()) return `Sending friend request to ${identity}`
                return `Connect with ${identity}`
              }

              return (
                <div
                  class="person-row"
                  role="group"
                  aria-label={`${profileIdentity(profile)} profile`}
                >
                  <PersonAvatar
                    user={profile}
                    fallback={initialsFor(profile)}
                  />
                  <span class="person-copy">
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
                    class={[
                      "profile-connect-action is-accept",
                      {
                        "is-pending": isSending(),
                        "is-sent": isSent(),
                      },
                    ]}
                    aria-label={actionLabel()}
                    disabled={
                      sendRequest.isPending ||
                      props.requestsPending ||
                      isSent() ||
                      !requestTargetFor(profile)
                    }
                    onClick={async () => {
                      const target = requestTargetFor(profile)
                      if (!target || isSent()) return
                      const names = rowNames(profile)
                      setSendingTo(names)
                      flush()
                      try {
                        await sendRequest.mutate(target)
                        setSentTo((sent) => [...sent, ...names])
                      } catch {
                        // The mutation hook reports the request failure.
                      } finally {
                        setSendingTo([])
                      }
                    }}
                  >
                    <Switch fallback="Connect">
                      <Match when={isSent()}>
                        <BrandIcon name="check" />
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
        <Match when={search.isError && !peopleSearchLimitLine(search.error, t)}>
          <div class="directory-state is-error" role="alert">
            <p>{t(msg("Profiles could not be searched."))}</p>
            <button
              type="button"
              class="directory-primary-action"
              onClick={() => void search.refetch()}
            >
              {t(msg("Try again"))}
            </button>
          </div>
        </Match>
      </Switch>
    </div>
  )
}

function FriendDetail(props: {
  friendship: Friendship | undefined
  pending: boolean
  /** Shown next to the Friends list, whose heading names the page. */
  besideDirectory?: boolean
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
      await removeFriend.mutate({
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
      class="depth-surface friend-detail"
      aria-label={`${name()} profile`}
      data-main-surface="friends"
    >
      <header class="depth-header">
        <button
          type="button"
          class="header-back"
          aria-label={t(msg("Back to friends"))}
          onClick={props.onBack}
        >
          <BrandIcon name="back" />
          <span class="header-back-label">{t(msg("Friends"))}</span>
        </button>
      </header>

      <div class="depth-scroll friend-detail-scroll">
        <Switch>
          <Match when={props.pending}>
            <div class="directory-state" role="status">
              Loading profile…
            </div>
          </Match>
          <Match when={!props.friendship}>
            <div class="directory-state">
              {t(msg("This friend is unavailable."))}
            </div>
          </Match>
          <Match when={props.friendship}>
            <div class="friend-profile-hero">
              <PersonAvatar
                class="friend-profile-avatar"
                user={person()}
                fallback={initialsFor(person())}
              />
              <Show
                when={props.besideDirectory}
                fallback={<PageHeading>{name()}</PageHeading>}
              >
                <h2>{name()}</h2>
              </Show>
              <Show when={person()?.username}>
                <p>@{person()?.username}</p>
              </Show>
            </div>

            <div class="friend-profile-actions">
              <button type="button" onClick={() => void shareProfile()}>
                <BrandIcon name="forward" />
                <span>
                  <strong>{t(msg("Share profile"))}</strong>
                </span>
              </button>
            </div>

            <div class="friend-profile-danger">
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
