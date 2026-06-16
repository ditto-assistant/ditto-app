import {
  Brain,
  Check,
  Clock,
  Globe,
  Loader2,
  Mail,
  MessageSquare,
  Trash2,
  UserMinus,
  UserPlus,
  Users,
  X,
} from "lucide-solid"
import {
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
import type { MemorySharingResponse } from "@/api/memorySharing"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useAuth } from "@/hooks/useAuth"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import {
  useAcceptFriendRequest,
  useFriendRequests,
  useFriends,
  useRemoveFriend,
  useSendFriendRequest,
  useUserSearch,
} from "@/hooks/useFriends"
import {
  useApproveMemoryShare,
  useDeclineMemoryShare,
  useMemorySharingList,
  useRequestMemoryShare,
  useRevokeMemoryShare,
  useUpdateMemoryShareScope,
} from "@/hooks/useMemorySharing"
import { cn } from "@/lib/utils"

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const SEARCH_DEBOUNCE_MS = 250
const LISTBOX_ID = "friend-search-listbox"

type SearchOption =
  | { kind: "user"; user: FriendUser }
  | { kind: "email"; email: string }

function FriendName(props: { user: FriendUser | null; email?: string | null }) {
  return (
    <div class="min-w-0 flex-1">
      <p class="truncate text-sm font-medium">
        {friendDisplayName(props.user) || props.email || "Unknown user"}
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
    if (search.isLoading || search.isPending) return []
    return search.data ?? []
  })

  const options = createMemo<SearchOption[]>(() => {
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
      <label for="friend-search-input" class="mb-1.5 block text-sm font-medium">
        Add a friend
      </label>
      <Input
        id="friend-search-input"
        role="combobox"
        aria-expanded={showListbox()}
        aria-controls={LISTBOX_ID}
        aria-autocomplete="list"
        aria-activedescendant={
          showListbox() ? optionId(activeIndex()) : undefined
        }
        autocomplete="off"
        placeholder="Search by username, name, or email"
        value={inputValue()}
        onInput={(event) => handleInput(event.currentTarget.value)}
        onKeyDown={handleKeyDown}
        onFocus={() => setIsOpen(true)}
        onBlur={() => setIsOpen(false)}
      />
      <Show when={showListbox()}>
        <ul
          id={LISTBOX_ID}
          role="listbox"
          aria-label="User search results"
          class="absolute z-20 mt-1 max-h-64 w-full overflow-y-auto rounded-md border border-border bg-popover p-1 shadow-md"
        >
          <For each={options()}>
            {(option, index) => (
              <li
                id={optionId(index())}
                role="option"
                aria-selected={activeIndex() === index()}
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
                        Invite {option.kind === "email" ? option.email : ""}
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
                            - {friendDisplayName(userOption().user)}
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
      <p class="mt-1.5 text-xs text-muted-foreground">
        Friends can see memories you share with them.
      </p>
    </div>
  )
}

function RequestRow(props: { request: Friendship }) {
  const accept = useAcceptFriendRequest()
  const remove = useRemoveFriend()
  const counterpart = () => friendshipCounterpart(props.request)
  const isIncoming = () => props.request.direction === "incoming"
  const busy = () => accept.isPending || remove.isPending

  return (
    <li class="flex items-center gap-3 rounded-lg border bg-card p-3">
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
                successMessage: "Friend request canceled",
              })
            }
          >
            <X class="h-4 w-4" />
            Cancel
          </Button>
        }
      >
        <Button
          size="sm"
          disabled={busy()}
          onClick={() => accept.mutate(props.request.id)}
        >
          <Check class="h-4 w-4" />
          Accept
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={busy()}
          onClick={() =>
            remove.mutate({
              friendshipId: props.request.id,
              successMessage: "Friend request declined",
            })
          }
        >
          <X class="h-4 w-4" />
          Decline
        </Button>
      </Show>
    </li>
  )
}

function MemoryScopeBadge(props: { share: MemorySharingResponse }) {
  return (
    <Badge
      variant="outline"
      class={cn(
        "h-5 text-[10px]",
        props.share.scope === "global"
          ? "border-blue-500/20 text-blue-500"
          : "text-muted-foreground"
      )}
    >
      <Show
        when={props.share.scope === "global"}
        fallback={
          <>
            <MessageSquare class="h-3 w-3" />
            Thread
          </>
        }
      >
        <Globe class="h-3 w-3" />
        Global
      </Show>
    </Badge>
  )
}

function MemoryShareStatus(props: {
  share: MemorySharingResponse
  onToggleScope: () => void
}) {
  return (
    <div class="flex flex-wrap items-center gap-1">
      <Show
        when={props.share.status === "approved"}
        fallback={
          <Badge variant="outline" class="h-5 text-[10px]">
            <Clock class="h-3 w-3" />
            Pending
          </Badge>
        }
      >
        <Badge class="h-5 border-teal-500/20 bg-teal-500/10 text-[10px] text-teal-500">
          <Brain class="h-3 w-3" />
          Sharing
        </Badge>
        <button
          type="button"
          onClick={props.onToggleScope}
          class={cn(
            "inline-flex h-5 items-center gap-1 rounded-md border px-2 text-[10px] font-medium transition-colors",
            props.share.scope === "global"
              ? "border-blue-500/20 bg-blue-500/10 text-blue-500"
              : "border-border bg-muted text-muted-foreground hover:bg-muted/80"
          )}
          title={
            props.share.scope === "global"
              ? "Click to switch to thread-only"
              : "Click to enable globally"
          }
          aria-label={`Memory scope: ${props.share.scope}. Click to toggle.`}
        >
          <Show
            when={props.share.scope === "global"}
            fallback={
              <>
                <MessageSquare class="h-3 w-3" />
                Thread
              </>
            }
          >
            <Globe class="h-3 w-3" />
            Global
          </Show>
        </button>
      </Show>
    </div>
  )
}

function memoryShareFriendName(
  share: MemorySharingResponse,
  currentUserId: string | undefined
) {
  return share.requesterUid === currentUserId
    ? share.targetUsername
    : share.requesterUsername
}

export default function FriendsTabContent() {
  const { user } = useAuth()
  const friendsQuery = useFriends()
  const requestsQuery = useFriendRequests()
  const memorySharingQuery = useMemorySharingList()
  const remove = useRemoveFriend()
  const requestMemoryShare = useRequestMemoryShare()
  const approveMemoryShare = useApproveMemoryShare()
  const declineMemoryShare = useDeclineMemoryShare()
  const revokeMemoryShare = useRevokeMemoryShare()
  const updateScope = useUpdateMemoryShareScope()
  const { showConfirmationDialog } = useConfirmationDialog()

  const friends = createMemo<Friendship[]>(() =>
    friendsQuery.isLoading || friendsQuery.isPending
      ? []
      : (friendsQuery.data ?? [])
  )
  const requests = createMemo<Friendship[]>(() =>
    requestsQuery.isLoading || requestsQuery.isPending
      ? []
      : (requestsQuery.data ?? [])
  )
  const incomingRequests = createMemo(() =>
    requests().filter((request) => request.direction === "incoming")
  )
  const outgoingRequests = createMemo(() =>
    requests().filter((request) => request.direction !== "incoming")
  )
  const memoryShares = createMemo<MemorySharingResponse[]>(() =>
    memorySharingQuery.isLoading || memorySharingQuery.isPending
      ? []
      : (memorySharingQuery.data ?? [])
  )
  const incomingMemoryRequests = createMemo(() => {
    const uid = user()?.uid
    if (!uid) return []
    return memoryShares().filter(
      (share) => share.status === "pending" && share.targetUid === uid
    )
  })
  const outgoingMemoryRequests = createMemo(() => {
    const uid = user()?.uid
    if (!uid) return []
    return memoryShares().filter(
      (share) => share.status === "pending" && share.requesterUid === uid
    )
  })
  const activeShares = createMemo(() =>
    memoryShares().filter((share) => share.status === "approved")
  )

  const memoryShareForFriend = (
    friendship: Friendship
  ): MemorySharingResponse | undefined => {
    const uid = user()?.uid
    const friendUid = friendshipCounterpart(friendship)?.uid
    if (!uid || !friendUid) return undefined
    return memoryShares().find(
      (share) =>
        ((share.requesterUid === uid && share.targetUid === friendUid) ||
          (share.targetUid === uid && share.requesterUid === friendUid)) &&
        (share.status === "approved" || share.status === "pending")
    )
  }

  const confirmRemoveFriend = (friendship: Friendship) => {
    const name =
      friendDisplayName(friendshipCounterpart(friendship)) ||
      friendship.friendEmail ||
      "this friend"
    showConfirmationDialog({
      title: "Remove friend",
      content: `Remove ${name} from your friends? They will lose access to memories you shared with friends.`,
      confirmLabel: "Remove",
      cancelLabel: "Cancel",
      variant: "destructive",
      onConfirm: () =>
        remove.mutate({
          friendshipId: friendship.id,
          successMessage: "Friend removed",
        }),
    })
  }

  const confirmRevokeMemoryShare = (share: MemorySharingResponse) => {
    const name = memoryShareFriendName(share, user()?.uid) || "this friend"
    showConfirmationDialog({
      title: "Revoke memory access",
      content: `Revoke memory sharing with ${name}? They will no longer be able to access the shared memories.`,
      confirmLabel: "Revoke",
      cancelLabel: "Cancel",
      variant: "destructive",
      onConfirm: () => revokeMemoryShare.mutate(share.id),
    })
  }

  return (
    <div class="space-y-8 p-4">
      <section aria-labelledby="friends-add-heading">
        <h3 id="friends-add-heading" class="sr-only">
          Add a friend
        </h3>
        <AddFriendCombobox />
      </section>

      <Show when={requests().length > 0}>
        <section aria-labelledby="friends-requests-heading" class="space-y-3">
          <h3 id="friends-requests-heading" class="text-sm font-semibold">
            Requests
          </h3>
          <Show when={incomingRequests().length > 0}>
            <ul class="space-y-2" aria-label="Incoming friend requests">
              <For each={incomingRequests()}>
                {(request) => <RequestRow request={request} />}
              </For>
            </ul>
          </Show>
          <Show when={outgoingRequests().length > 0}>
            <ul class="space-y-2" aria-label="Outgoing friend requests">
              <For each={outgoingRequests()}>
                {(request) => <RequestRow request={request} />}
              </For>
            </ul>
          </Show>
        </section>
      </Show>

      <Show when={incomingMemoryRequests().length > 0}>
        <section
          aria-labelledby="friends-memory-requests-heading"
          class="space-y-3"
        >
          <div class="flex items-center gap-2">
            <h3
              id="friends-memory-requests-heading"
              class="text-sm font-semibold"
            >
              Memory access requests
            </h3>
            <Badge variant="secondary">{incomingMemoryRequests().length}</Badge>
          </div>
          <ul class="space-y-2" aria-label="Incoming memory access requests">
            <For each={incomingMemoryRequests()}>
              {(request) => (
                <li class="flex items-center gap-3 rounded-lg border bg-card p-3">
                  <div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-purple-500/10">
                    <Brain class="h-4 w-4 text-purple-500" />
                  </div>
                  <div class="min-w-0 flex-1">
                    <p class="truncate text-sm font-medium">
                      @{request.requesterUsername}
                    </p>
                    <p class="text-xs text-muted-foreground">
                      wants access to your memories
                    </p>
                  </div>
                  <Button
                    size="sm"
                    disabled={approveMemoryShare.isPending}
                    onClick={() => approveMemoryShare.mutate(request.id)}
                  >
                    Approve
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={declineMemoryShare.isPending}
                    onClick={() => declineMemoryShare.mutate(request.id)}
                  >
                    Decline
                  </Button>
                </li>
              )}
            </For>
          </ul>
        </section>
      </Show>

      <section aria-labelledby="friends-list-heading" class="space-y-3">
        <h3 id="friends-list-heading" class="text-sm font-semibold">
          Friends
        </h3>
        <Switch>
          <Match when={friendsQuery.isError && friends().length === 0}>
            <p class="text-sm text-destructive">
              Could not load your friends. Please try again.
            </p>
          </Match>
          <Match when={friendsQuery.isLoading || friendsQuery.isPending}>
            <div
              class="flex items-center gap-2 text-sm text-muted-foreground"
              role="status"
            >
              <Loader2 class="h-4 w-4 animate-spin" />
              Loading friends...
            </div>
          </Match>
          <Match when={friends().length === 0}>
            <div class="flex flex-col items-center gap-2 rounded-lg border border-dashed p-6 text-center">
              <Users class="h-6 w-6 text-muted-foreground" />
              <p class="text-sm text-muted-foreground">
                No friends yet. Search for someone above to send a request.
              </p>
            </div>
          </Match>
          <Match when={friends().length > 0}>
            <ul class="space-y-2" aria-label="Friends">
              <For each={friends()}>
                {(friendship) => {
                  const counterpart = () => friendshipCounterpart(friendship)
                  const share = () => memoryShareForFriend(friendship)
                  const friendUid = () => counterpart()?.uid
                  const friendName = () =>
                    friendDisplayName(counterpart()) ||
                    friendship.friendEmail ||
                    "this friend"

                  return (
                    <li class="flex items-center gap-3 rounded-lg border bg-card p-3">
                      <FriendName
                        user={counterpart()}
                        email={friendship.friendEmail}
                      />
                      <Show when={share()}>
                        {(activeShare) => (
                          <MemoryShareStatus
                            share={activeShare()}
                            onToggleScope={() => {
                              const nextScope =
                                activeShare().scope === "thread"
                                  ? "global"
                                  : "thread"
                              updateScope.mutate({
                                id: activeShare().id,
                                request: { scope: nextScope },
                              })
                            }}
                          />
                        )}
                      </Show>
                      <div class="ml-auto flex shrink-0 items-center gap-1">
                        <Show when={!share()}>
                          <Button
                            size="sm"
                            variant="ghost"
                            class="text-teal-500 hover:bg-teal-500/10 hover:text-teal-600"
                            disabled={requestMemoryShare.isPending}
                            onClick={() => {
                              const uid = friendUid()
                              if (!uid) return
                              requestMemoryShare.mutate({
                                friendUid: uid,
                                scope: "thread",
                              })
                            }}
                          >
                            <Brain class="h-4 w-4" />
                            Request memories
                          </Button>
                        </Show>
                        <Show when={share()?.status === "approved"}>
                          <Button
                            size="sm"
                            variant="ghost"
                            class="text-destructive hover:bg-destructive/10 hover:text-destructive"
                            onClick={() => {
                              const activeShare = share()
                              if (activeShare) {
                                confirmRevokeMemoryShare(activeShare)
                              }
                            }}
                            aria-label={`Revoke memory sharing with ${friendName()}`}
                            title="Revoke memory sharing"
                          >
                            <X class="h-4 w-4" />
                          </Button>
                        </Show>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={remove.isPending}
                          onClick={() => confirmRemoveFriend(friendship)}
                        >
                          <UserMinus class="h-4 w-4" />
                          Remove
                        </Button>
                      </div>
                    </li>
                  )
                }}
              </For>
            </ul>
          </Match>
        </Switch>
      </section>

      <Show when={activeShares().length > 0}>
        <section
          aria-labelledby="friends-active-shares-heading"
          class="space-y-3"
        >
          <h3 id="friends-active-shares-heading" class="text-sm font-semibold">
            Active memory shares
          </h3>
          <ul class="space-y-2" aria-label="Active memory shares">
            <For each={activeShares()}>
              {(share) => {
                const isRequester = () => share.requesterUid === user()?.uid
                const friendName = () =>
                  memoryShareFriendName(share, user()?.uid)
                const direction = () =>
                  isRequester()
                    ? "You can access their memories"
                    : "They can access your memories"

                return (
                  <li class="flex items-center gap-3 rounded-lg border bg-card p-3">
                    <div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-teal-500/10">
                      <Brain class="h-4 w-4 text-teal-500" />
                    </div>
                    <div class="min-w-0 flex-1">
                      <p class="truncate text-sm font-medium">
                        @{friendName() || "friend"}
                      </p>
                      <p class="text-xs text-muted-foreground">{direction()}</p>
                    </div>
                    <MemoryScopeBadge share={share} />
                    <Button
                      size="sm"
                      variant="ghost"
                      class="text-destructive hover:bg-destructive/10 hover:text-destructive"
                      onClick={() => confirmRevokeMemoryShare(share)}
                      aria-label={`Revoke memory sharing with ${friendName()}`}
                      title="Revoke"
                    >
                      <Trash2 class="h-4 w-4" />
                    </Button>
                  </li>
                )
              }}
            </For>
          </ul>
        </section>
      </Show>

      <Show when={outgoingMemoryRequests().length > 0}>
        <section
          aria-labelledby="friends-outgoing-memory-heading"
          class="space-y-3"
        >
          <h3
            id="friends-outgoing-memory-heading"
            class="text-sm font-semibold text-muted-foreground"
          >
            Pending memory requests
          </h3>
          <ul class="space-y-2" aria-label="Outgoing memory access requests">
            <For each={outgoingMemoryRequests()}>
              {(request) => (
                <li class="flex items-center gap-3 rounded-lg border bg-muted/30 p-3">
                  <Brain class="h-4 w-4 shrink-0 text-muted-foreground" />
                  <span class="min-w-0 flex-1 truncate text-sm text-muted-foreground">
                    Waiting for @{request.targetUsername} to approve...
                  </span>
                  <Button
                    size="sm"
                    variant="ghost"
                    class="text-destructive hover:text-destructive"
                    disabled={revokeMemoryShare.isPending}
                    onClick={() => revokeMemoryShare.mutate(request.id)}
                  >
                    Cancel
                  </Button>
                </li>
              )}
            </For>
          </ul>
        </section>
      </Show>
    </div>
  )
}
