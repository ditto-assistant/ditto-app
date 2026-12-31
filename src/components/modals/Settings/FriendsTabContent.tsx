import { queryData } from "@/lib/queryData"
import {
  Check,
  Loader2,
  Mail,
  UserPlus,
  Users,
  X,
} from "@/components/shell/AppIcons"
import {
  createEffect,
  createMemo,
  createSignal,
  deep,
  For,
  Match,
  onCleanup,
  Show,
  Switch,
} from "solid-js"
import { createStore, reconcile } from "solid-js"
import {
  friendDisplayName,
  type Friendship,
  friendshipCounterpart,
  type FriendUser,
} from "@/api/friends"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  SettingsEmpty,
  SettingsGroup,
  SettingsPage,
} from "@/components/shell/SettingsPrimitives"
import { useAuth } from "@/hooks/useAuth"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { msg, T, useT, Var } from "@/i18n"
import {
  useAcceptFriendRequest,
  useFriendRequests,
  useFriends,
  useRemoveFriend,
  useSendFriendRequest,
  useUserSearch,
} from "@/hooks/useFriends"
import { hasErrorStatus } from "@/types/errors"

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const SEARCH_DEBOUNCE_MS = 250
const LISTBOX_ID = "friend-search-listbox"

type SearchOption =
  | { kind: "user"; user: FriendUser }
  | { kind: "email"; email: string }

export const shouldClearRetainedFriends = (
  retainedUserID: string | undefined,
  currentUserID: string | undefined,
  error?: unknown
) =>
  retainedUserID !== currentUserID ||
  !currentUserID ||
  hasErrorStatus(error, 401) ||
  hasErrorStatus(error, 403)

function FriendName(props: { user: FriendUser | null; email?: string | null }) {
  const t = useT()
  return (
    <div class="min-w-0 flex-1">
      <p class="truncate text-sm font-medium">
        {friendDisplayName(props.user) || props.email || t(msg("Unknown user"))}
      </p>
      <Show when={props.user?.username}>
        <p class="truncate text-xs text-muted-foreground">
          @{props.user?.username}
        </p>
      </Show>
    </div>
  )
}

function AddFriendCombobox() {
  const t = useT()
  const [inputValue, setInputValue] = createSignal("")
  const [debouncedTerm, setDebouncedTerm] = createSignal("")
  const [isOpen, setIsOpen] = createSignal(false)
  const [activeIndex, setActiveIndex] = createSignal(0)

  let debounceTimer: ReturnType<typeof setTimeout> | undefined
  onCleanup(() => clearTimeout(debounceTimer))

  const search = useUserSearch(debouncedTerm)
  const sendRequest = useSendFriendRequest()

  const results = createMemo<FriendUser[]>(() => {
    if (debouncedTerm().trim().length < 2) return []
    if (search.isPending) return []
    return queryData(search) ?? []
  })

  const options = createMemo<SearchOption[]>(() => {
    if (inputValue().trim() !== debouncedTerm().trim()) return []
    const userOptions: SearchOption[] = results().map((user) => ({
      kind: "user",
      user,
    }))
    const trimmed = inputValue().trim()
    if (userOptions.length === 0 && EMAIL_PATTERN.test(trimmed)) {
      return [{ kind: "email", email: trimmed }]
    }
    return userOptions
  })

  const showListbox = () =>
    isOpen() && inputValue().trim().length >= 2 && options().length > 0

  const optionId = (index: number) => `${LISTBOX_ID}-option-${index}`

  const handleInput = (value: string) => {
    setInputValue(value)
    setActiveIndex(0)
    setIsOpen(true)
    clearTimeout(debounceTimer)
    debounceTimer = setTimeout(
      () => setDebouncedTerm(value),
      SEARCH_DEBOUNCE_MS
    )
  }

  const reset = () => {
    setInputValue("")
    setDebouncedTerm("")
    setIsOpen(false)
    setActiveIndex(0)
  }

  const selectOption = (option: SearchOption) => {
    if (sendRequest.isPending) return
    if (option.kind === "user") {
      const username = option.user.username ?? ""
      if (!username) return
      sendRequest.mutate({ username })
    } else {
      sendRequest.mutate({ email: option.email })
    }
    reset()
  }

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      setIsOpen(false)
      return
    }
    if (!showListbox()) return
    if (event.key === "ArrowDown") {
      event.preventDefault()
      setActiveIndex((index) => Math.min(index + 1, options().length - 1))
    } else if (event.key === "ArrowUp") {
      event.preventDefault()
      setActiveIndex((index) => Math.max(index - 1, 0))
    } else if (event.key === "Enter") {
      event.preventDefault()
      const option = options()[activeIndex()]
      if (option) selectOption(option)
    }
  }

  return (
    <div class="relative w-full max-w-md">
      <label for="friend-search-input" class="sr-only">
        <T>Add a friend</T>
      </label>
      <Input
        id="friend-search-input"
        role="combobox"
        aria-expanded={showListbox() ? "true" : "false"}
        aria-controls={LISTBOX_ID}
        aria-autocomplete="list"
        aria-activedescendant={
          showListbox() ? optionId(activeIndex()) : undefined
        }
        autocomplete="off"
        placeholder={t(msg("Search by username, name, or email"))}
        value={inputValue()}
        onInput={(event) => handleInput(event.currentTarget.value)}
        onKeyDown={handleKeyDown}
        onFocus={() => setIsOpen(true)}
        onBlur={() => setIsOpen(false)}
      />
      <Show when={showListbox()}>
        {/* Mobile Settings cards clip overflow, so results must grow the card. */}
        <ul
          id={LISTBOX_ID}
          role="listbox"
          aria-label={t(msg("User search results"))}
          class="relative z-20 mt-1 max-h-64 w-full overflow-y-auto rounded-md border border-border bg-popover p-1 shadow-md min-[560px]:absolute"
        >
          <For each={options()}>
            {(option, index) => (
              <li
                id={optionId(index())}
                role="option"
                aria-selected={activeIndex() === index() ? "true" : "false"}
                class="flex min-h-11 cursor-pointer items-center gap-2 rounded-md px-2.5 py-2 text-sm aria-selected:bg-accent aria-selected:text-accent-foreground"
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setActiveIndex(index())}
                onClick={() => selectOption(option)}
              >
                <Show
                  when={option.kind === "user" ? option : null}
                  fallback={
                    <>
                      <Mail class="h-4 w-4 shrink-0 text-muted-foreground" />
                      <span class="truncate">
                        <T>
                          Invite{" "}
                          <Var>
                            {option.kind === "email" ? option.email : ""}
                          </Var>
                        </T>
                      </span>
                    </>
                  }
                >
                  {(userOption) => (
                    <>
                      <UserPlus class="h-4 w-4 shrink-0 text-muted-foreground" />
                      <span class="truncate">
                        @{userOption().user.username}
                        <Show when={friendDisplayName(userOption().user)}>
                          <span class="text-muted-foreground">
                            {" "}
                            — {friendDisplayName(userOption().user)}
                          </span>
                        </Show>
                      </span>
                    </>
                  )}
                </Show>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </div>
  )
}

function RequestRow(props: { request: Friendship }) {
  const t = useT()
  const accept = useAcceptFriendRequest()
  const remove = useRemoveFriend()
  const counterpart = () => friendshipCounterpart(props.request)
  const isIncoming = () => props.request.direction === "incoming"
  const busy = () => accept.isPending || remove.isPending

  return (
    <li class="settings-row">
      <FriendName user={counterpart()} email={props.request.friendEmail} />
      <Show
        when={isIncoming()}
        fallback={
          <Button
            size="sm"
            variant="outline"
            disabled={busy()}
            onClick={() =>
              remove.mutate({
                friendshipId: props.request.id,
                successMessage: t(msg("Friend request canceled")),
              })
            }
          >
            <X class="h-4 w-4" />
            <T>Cancel</T>
          </Button>
        }
      >
        <Button
          size="sm"
          disabled={busy()}
          onClick={() => accept.mutate(props.request.id)}
        >
          <Check class="h-4 w-4" />
          <T>Accept</T>
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={busy()}
          onClick={() =>
            remove.mutate({
              friendshipId: props.request.id,
              successMessage: t(msg("Friend request declined")),
            })
          }
        >
          <X class="h-4 w-4" />
          <T>Decline</T>
        </Button>
      </Show>
    </li>
  )
}

export default function FriendsTabContent() {
  const t = useT()
  const { user: authUser } = useAuth()
  const friendsQuery = useFriends()
  const requestsQuery = useFriendRequests()
  const remove = useRemoveFriend()
  const { showConfirmationDialog } = useConfirmationDialog()

  const [retained, setRetained] = createStore<{
    friends: Friendship[]
    requests: Friendship[]
  }>({ friends: [], requests: [] })
  const retainByFriendshipID = (
    field: "friends" | "requests",
    next: Friendship[]
  ) => {
    setRetained((state) => {
      reconcile(next, "id")(state[field])
      next.forEach((friendship, index) =>
        reconcile(friendship, null)(state[field][index])
      )
    })
  }
  let retainedUserID: string | undefined
  createEffect(
    () => authUser()?.uid,
    (currentUserID) => {
      if (shouldClearRetainedFriends(retainedUserID, currentUserID)) {
        retainedUserID = currentUserID
        setRetained((state) => {
          state.friends = []
          state.requests = []
        })
      }
    }
  )
  createEffect(
    () => ({
      error: friendsQuery.error,
      next: deep(queryData(friendsQuery) ?? null) ?? undefined,
    }),
    ({ error, next }) => {
      if (hasErrorStatus(error, 401) || hasErrorStatus(error, 403)) {
        // Friends and requests share the same private account scope. Once either
        // endpoint rejects that scope, neither collection is safe to retain.
        setRetained((state) => {
          state.friends = []
          state.requests = []
        })
        return
      }
      if (next !== undefined) {
        retainByFriendshipID("friends", next)
      }
    }
  )
  createEffect(
    () => ({
      error: requestsQuery.error,
      next: deep(queryData(requestsQuery) ?? null) ?? undefined,
    }),
    ({ error, next }) => {
      if (hasErrorStatus(error, 401) || hasErrorStatus(error, 403)) {
        setRetained((state) => {
          state.friends = []
          state.requests = []
        })
        return
      }
      if (next !== undefined) {
        retainByFriendshipID("requests", next)
      }
    }
  )
  const friends = () => retained.friends
  const requests = () => retained.requests
  const incomingRequests = createMemo(() =>
    requests().filter((request) => request.direction === "incoming")
  )
  const outgoingRequests = createMemo(() =>
    requests().filter((request) => request.direction !== "incoming")
  )

  const confirmRemoveFriend = (friendship: Friendship) => {
    const name =
      friendDisplayName(friendshipCounterpart(friendship)) ||
      friendship.friendEmail ||
      t(msg("this friend"))
    showConfirmationDialog({
      title: t(msg("Remove friend")),
      content: t(
        msg(
          "Remove {{name}} from your friends? They will lose access to memories you shared with friends."
        ),
        { name }
      ),
      confirmLabel: t(msg("Remove")),
      cancelLabel: t(msg("Cancel")),
      variant: "destructive",
      onConfirm: () => remove.mutate({ friendshipId: friendship.id }),
    })
  }

  return (
    <SettingsPage>
      <SettingsGroup
        title={<T>Add a friend</T>}
        description={<T>Friends can see memories you share with them.</T>}
        labelledBy="friends-add-heading"
        bodyClass="settings-form-body"
      >
        <AddFriendCombobox />
      </SettingsGroup>

      <Show when={requestsQuery.isError && requests().length === 0}>
        <p class="text-sm text-destructive">
          <T>Could not load friend requests. Please try again.</T>
        </p>
      </Show>

      <Show when={requests().length > 0}>
        <SettingsGroup
          title={<T>Requests</T>}
          labelledBy="friends-requests-heading"
        >
          <Show when={incomingRequests().length > 0}>
            <ul aria-label={t(msg("Incoming friend requests"))}>
              <For each={incomingRequests()}>
                {(request) => <RequestRow request={request} />}
              </For>
            </ul>
          </Show>
          <Show when={outgoingRequests().length > 0}>
            <ul aria-label={t(msg("Outgoing friend requests"))}>
              <For each={outgoingRequests()}>
                {(request) => <RequestRow request={request} />}
              </For>
            </ul>
          </Show>
        </SettingsGroup>
      </Show>

      <SettingsGroup title={<T>Friends</T>} labelledBy="friends-list-heading">
        <Switch>
          <Match when={friendsQuery.isError && friends().length === 0}>
            <p class="settings-state text-sm text-destructive">
              <T>Could not load your friends. Please try again.</T>
            </p>
          </Match>
          <Match when={friendsQuery.isPending && friends().length === 0}>
            <div
              class="settings-state flex items-center gap-2 text-sm text-muted-foreground"
              role="status"
            >
              <Loader2 class="h-4 w-4 animate-spin" />
              <T>Loading friends…</T>
            </div>
          </Match>
          <Match when={friends().length === 0}>
            <SettingsEmpty
              icon={<Users class="h-5 w-5" />}
              title={<T>No friends yet</T>}
              description={<T>Search for someone above to send a request.</T>}
            />
          </Match>
          <Match when={friends().length > 0}>
            <ul aria-label={t(msg("Friends"))}>
              <For each={friends()}>
                {(friendship) => (
                  <li class="settings-row">
                    <FriendName
                      user={friendshipCounterpart(friendship)}
                      email={friendship.friendEmail}
                    />
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={remove.isPending}
                      onClick={() => confirmRemoveFriend(friendship)}
                    >
                      <T>Remove</T>
                    </Button>
                  </li>
                )}
              </For>
            </ul>
          </Match>
        </Switch>
      </SettingsGroup>
    </SettingsPage>
  )
}
