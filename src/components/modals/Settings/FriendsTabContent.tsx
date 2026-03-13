import {
  Brain,
  Check,
  Clock,
  Globe,
  MessageSquare,
  Plus,
  Trash2,
  UserMinus,
  UserPlus,
  X,
} from "lucide-solid"
import { Component, createMemo, createSignal, For, Show } from "solid-js"
import { FriendshipResponse } from "@/api/friends"
import { MemorySharingResponse } from "@/api/memorySharing"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { useAuth } from "@/hooks/useAuth"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import {
  useAcceptFriendRequest,
  useFriendRequests,
  useFriendsList,
  useRemoveFriend,
  useSendFriendRequest,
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

const FriendsTabContent: Component = () => {
  const { user } = useAuth()
  const { showConfirmationDialog } = useConfirmationDialog()

  // Queries
  const friendsQuery = useFriendsList()
  const requestsQuery = useFriendRequests()
  const memorySharingQuery = useMemorySharingList()

  // Mutations
  const sendRequest = useSendFriendRequest()
  const acceptRequest = useAcceptFriendRequest()
  const removeFriend = useRemoveFriend()
  const requestMemoryShare = useRequestMemoryShare()
  const approveMemoryShare = useApproveMemoryShare()
  const declineMemoryShare = useDeclineMemoryShare()
  const revokeMemoryShare = useRevokeMemoryShare()
  const updateScope = useUpdateMemoryShareScope()

  // Local state
  const [friendInput, setFriendInput] = createSignal("")

  // Derived data
  const acceptedFriends = createMemo(() => {
    if (friendsQuery.isLoading) return []
    return (friendsQuery.data ?? []).filter((f) => f.status === "accepted")
  })

  const incomingRequests = createMemo(() => {
    if (requestsQuery.isLoading) return []
    const uid = user()?.uid
    if (!uid) return []
    return (requestsQuery.data ?? []).filter(
      (r) => r.status === "pending" && r.friend_user_id === uid
    )
  })

  const outgoingRequests = createMemo(() => {
    if (requestsQuery.isLoading) return []
    const uid = user()?.uid
    if (!uid) return []
    return (requestsQuery.data ?? []).filter(
      (r) => r.status === "pending" && r.user_id === uid
    )
  })

  const incomingMemoryRequests = createMemo(() => {
    if (memorySharingQuery.isLoading) return []
    const uid = user()?.uid
    if (!uid) return []
    return (memorySharingQuery.data ?? []).filter(
      (ms) => ms.status === "pending" && ms.targetUid === uid
    )
  })

  const outgoingMemoryRequests = createMemo(() => {
    if (memorySharingQuery.isLoading) return []
    const uid = user()?.uid
    if (!uid) return []
    return (memorySharingQuery.data ?? []).filter(
      (ms) => ms.status === "pending" && ms.requesterUid === uid
    )
  })

  const activeShares = createMemo(() => {
    if (memorySharingQuery.isLoading) return []
    return (memorySharingQuery.data ?? []).filter(
      (ms) => ms.status === "approved"
    )
  })

  // Get memory sharing status for a friend
  const getMemoryShareForFriend = (
    friendUid: string
  ): MemorySharingResponse | undefined => {
    const uid = user()?.uid
    if (!uid) return undefined
    return (memorySharingQuery.data ?? []).find(
      (ms) =>
        ((ms.requesterUid === uid && ms.targetUid === friendUid) ||
          (ms.targetUid === uid && ms.requesterUid === friendUid)) &&
        (ms.status === "approved" || ms.status === "pending")
    )
  }

  // Get the friend's UID from a friendship record
  const getFriendUid = (friendship: FriendshipResponse): string | null => {
    const uid = user()?.uid
    if (!uid) return null
    return friendship.user_id === uid
      ? friendship.friend_user_id
      : friendship.user_id
  }

  const getFriendName = (friendship: FriendshipResponse): string => {
    const uid = user()?.uid
    if (!uid) return "Unknown"
    if (friendship.user_id === uid) {
      return (
        friendship.friend_username ||
        `${friendship.friend_first_name} ${friendship.friend_last_name}`.trim() ||
        "Unknown"
      )
    }
    return (
      friendship.user_username ||
      `${friendship.user_first_name} ${friendship.user_last_name}`.trim() ||
      "Unknown"
    )
  }

  const handleSendFriendRequest = () => {
    const input = friendInput().trim()
    if (!input) return

    const isEmail = input.includes("@")
    sendRequest.mutate(isEmail ? { email: input } : { username: input }, {
      onSuccess: () => setFriendInput(""),
    })
  }

  const handleRemoveFriend = (friendship: FriendshipResponse) => {
    showConfirmationDialog({
      title: "Remove Friend",
      content: `Are you sure you want to remove ${getFriendName(friendship)} as a friend? Any active memory sharing will also be revoked.`,
      confirmLabel: "Remove",
      cancelLabel: "Cancel",
      onConfirm: () => removeFriend.mutate(friendship.id),
      variant: "destructive",
    })
  }

  const handleRevokeMemoryShare = (share: MemorySharingResponse) => {
    const name =
      share.requesterUid === user()?.uid
        ? share.targetUsername
        : share.requesterUsername
    showConfirmationDialog({
      title: "Revoke Memory Access",
      content: `Revoke memory sharing with ${name}? They will no longer be able to access your memories.`,
      confirmLabel: "Revoke",
      cancelLabel: "Cancel",
      onConfirm: () => revokeMemoryShare.mutate(share.id),
      variant: "destructive",
    })
  }

  return (
    <div class="p-4 space-y-6 h-full overflow-y-auto">
      {/* Add Friend */}
      <Card>
        <CardHeader class="pb-3">
          <CardTitle class="text-base flex items-center gap-2">
            <UserPlus class="h-4 w-4" />
            Add Friend
          </CardTitle>
        </CardHeader>
        <CardContent>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              handleSendFriendRequest()
            }}
            class="flex gap-2"
          >
            <Input
              placeholder="Username or email"
              value={friendInput()}
              onInput={(e) => setFriendInput(e.currentTarget.value)}
              class="flex-1"
            />
            <Button
              type="submit"
              size="sm"
              disabled={!friendInput().trim() || sendRequest.isPending}
            >
              <Plus class="h-4 w-4 mr-1" />
              {sendRequest.isPending ? "Sending..." : "Send"}
            </Button>
          </form>
        </CardContent>
      </Card>

      {/* Incoming Friend Requests */}
      <Show when={incomingRequests().length > 0}>
        <Card>
          <CardHeader class="pb-3">
            <CardTitle class="text-base flex items-center gap-2">
              <UserPlus class="h-4 w-4 text-amber-500" />
              Friend Requests
              <Badge variant="secondary" class="ml-auto">
                {incomingRequests().length}
              </Badge>
            </CardTitle>
          </CardHeader>
          <CardContent class="space-y-2">
            <For each={incomingRequests()}>
              {(request) => (
                <div class="flex items-center justify-between p-2 rounded-md bg-muted/50">
                  <div class="flex items-center gap-2">
                    <div class="h-8 w-8 rounded-full bg-amber-500/10 flex items-center justify-center">
                      <span class="text-xs font-medium text-amber-500">
                        {(request.user_username || "?").charAt(0).toUpperCase()}
                      </span>
                    </div>
                    <div>
                      <div class="text-sm font-medium">
                        @{request.user_username}
                      </div>
                      <div class="text-xs text-muted-foreground">
                        {request.user_first_name} {request.user_last_name}
                      </div>
                    </div>
                  </div>
                  <div class="flex gap-1">
                    <Button
                      size="sm"
                      variant="ghost"
                      class="h-7 px-2 text-green-500 hover:text-green-600 hover:bg-green-500/10"
                      onClick={() => acceptRequest.mutate(request.id)}
                      disabled={acceptRequest.isPending}
                      aria-label={`Accept friend request from ${request.user_username}`}
                    >
                      <Check class="h-4 w-4" />
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      class="h-7 px-2 text-destructive hover:text-destructive hover:bg-destructive/10"
                      onClick={() => removeFriend.mutate(request.id)}
                      disabled={removeFriend.isPending}
                      aria-label={`Decline friend request from ${request.user_username}`}
                    >
                      <X class="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              )}
            </For>
          </CardContent>
        </Card>
      </Show>

      {/* Incoming Memory Sharing Requests */}
      <Show when={incomingMemoryRequests().length > 0}>
        <Card>
          <CardHeader class="pb-3">
            <CardTitle class="text-base flex items-center gap-2">
              <Brain class="h-4 w-4 text-purple-500" />
              Memory Access Requests
              <Badge variant="secondary" class="ml-auto">
                {incomingMemoryRequests().length}
              </Badge>
            </CardTitle>
          </CardHeader>
          <CardContent class="space-y-2">
            <For each={incomingMemoryRequests()}>
              {(request) => (
                <div class="flex items-center justify-between p-2 rounded-md bg-muted/50">
                  <div class="flex items-center gap-2">
                    <div class="h-8 w-8 rounded-full bg-purple-500/10 flex items-center justify-center">
                      <Brain class="h-4 w-4 text-purple-500" />
                    </div>
                    <div>
                      <div class="text-sm font-medium">
                        @{request.requesterUsername}
                      </div>
                      <div class="text-xs text-muted-foreground">
                        wants access to your memories
                      </div>
                    </div>
                  </div>
                  <div class="flex gap-1">
                    <Button
                      size="sm"
                      class="h-7 px-2"
                      onClick={() => approveMemoryShare.mutate(request.id)}
                      disabled={approveMemoryShare.isPending}
                    >
                      Approve
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      class="h-7 px-2"
                      onClick={() => declineMemoryShare.mutate(request.id)}
                      disabled={declineMemoryShare.isPending}
                    >
                      Decline
                    </Button>
                  </div>
                </div>
              )}
            </For>
          </CardContent>
        </Card>
      </Show>

      {/* Friends List */}
      <Card>
        <CardHeader class="pb-3">
          <CardTitle class="text-base">Friends</CardTitle>
        </CardHeader>
        <CardContent>
          <Show
            when={!friendsQuery.isLoading}
            fallback={
              <div class="space-y-2">
                <Skeleton class="h-12 w-full" />
                <Skeleton class="h-12 w-full" />
              </div>
            }
          >
            <Show
              when={acceptedFriends().length > 0}
              fallback={
                <p class="text-sm text-muted-foreground text-center py-4">
                  No friends yet. Add someone above to get started.
                </p>
              }
            >
              <div class="space-y-2">
                <For each={acceptedFriends()}>
                  {(friendship) => {
                    const friendUid = getFriendUid(friendship)
                    const friendName = getFriendName(friendship)
                    const memoryShare = () =>
                      friendUid ? getMemoryShareForFriend(friendUid) : undefined

                    return (
                      <div class="flex items-center justify-between p-2 rounded-md hover:bg-muted/50 transition-colors">
                        <div class="flex items-center gap-2 min-w-0">
                          <div class="h-8 w-8 rounded-full bg-teal-500/10 flex items-center justify-center shrink-0">
                            <span class="text-xs font-medium text-teal-500">
                              {friendName.charAt(0).toUpperCase()}
                            </span>
                          </div>
                          <div class="min-w-0">
                            <div class="text-sm font-medium truncate">
                              @{friendName}
                            </div>
                            <Show when={memoryShare()}>
                              {(share) => (
                                <div class="flex items-center gap-1">
                                  <Show
                                    when={share().status === "approved"}
                                    fallback={
                                      <Badge
                                        variant="outline"
                                        class="text-[10px] h-4 px-1"
                                      >
                                        <Clock class="h-2.5 w-2.5 mr-0.5" />
                                        Pending
                                      </Badge>
                                    }
                                  >
                                    <Badge class="text-[10px] h-4 px-1 bg-teal-500/10 text-teal-500 border-teal-500/20">
                                      <Brain class="h-2.5 w-2.5 mr-0.5" />
                                      Sharing
                                    </Badge>
                                    <button
                                      onClick={() => {
                                        const s = share()
                                        const newScope =
                                          s.scope === "thread"
                                            ? "global"
                                            : "thread"
                                        updateScope.mutate({
                                          id: s.id,
                                          request: { scope: newScope },
                                        })
                                      }}
                                      class={cn(
                                        "inline-flex items-center text-[10px] h-4 px-1 rounded-full border transition-colors",
                                        share().scope === "global"
                                          ? "bg-blue-500/10 text-blue-500 border-blue-500/20"
                                          : "bg-muted text-muted-foreground border-border hover:bg-muted/80"
                                      )}
                                      title={
                                        share().scope === "global"
                                          ? "Click to switch to thread-only"
                                          : "Click to enable globally"
                                      }
                                      aria-label={`Memory scope: ${share().scope}. Click to toggle.`}
                                    >
                                      <Show
                                        when={share().scope === "global"}
                                        fallback={
                                          <>
                                            <MessageSquare class="h-2.5 w-2.5 mr-0.5" />
                                            Thread
                                          </>
                                        }
                                      >
                                        <Globe class="h-2.5 w-2.5 mr-0.5" />
                                        Global
                                      </Show>
                                    </button>
                                  </Show>
                                </div>
                              )}
                            </Show>
                          </div>
                        </div>
                        <div class="flex items-center gap-1 shrink-0">
                          <Show when={!memoryShare()}>
                            <Button
                              size="sm"
                              variant="ghost"
                              class="h-7 px-2 text-xs text-teal-500 hover:text-teal-600 hover:bg-teal-500/10"
                              onClick={() => {
                                if (!friendUid) return
                                requestMemoryShare.mutate({
                                  friendUid,
                                  scope: "thread",
                                })
                              }}
                              disabled={requestMemoryShare.isPending}
                              title="Request access to their memories"
                            >
                              <Brain class="h-3.5 w-3.5 mr-1" />
                              Request Memories
                            </Button>
                          </Show>
                          <Show when={memoryShare()?.status === "approved"}>
                            <Button
                              size="sm"
                              variant="ghost"
                              class="h-7 px-1.5 text-destructive hover:text-destructive hover:bg-destructive/10"
                              onClick={() =>
                                handleRevokeMemoryShare(memoryShare()!)
                              }
                              title="Revoke memory sharing"
                              aria-label="Revoke memory sharing"
                            >
                              <X class="h-3.5 w-3.5" />
                            </Button>
                          </Show>
                          <Button
                            size="sm"
                            variant="ghost"
                            class="h-7 px-1.5 text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                            onClick={() => handleRemoveFriend(friendship)}
                            title="Remove friend"
                            aria-label={`Remove ${friendName}`}
                          >
                            <UserMinus class="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </div>
                    )
                  }}
                </For>
              </div>
            </Show>
          </Show>
        </CardContent>
      </Card>

      {/* Active Memory Shares */}
      <Show when={activeShares().length > 0}>
        <Card>
          <CardHeader class="pb-3">
            <CardTitle class="text-base flex items-center gap-2">
              <Brain class="h-4 w-4 text-teal-500" />
              Active Memory Shares
            </CardTitle>
          </CardHeader>
          <CardContent class="space-y-2">
            <For each={activeShares()}>
              {(share) => {
                const isRequester = () => share.requesterUid === user()?.uid
                const friendName = () =>
                  isRequester() ? share.targetUsername : share.requesterUsername
                const direction = () =>
                  isRequester()
                    ? "You can access their memories"
                    : "They can access your memories"

                return (
                  <div class="flex items-center justify-between p-2 rounded-md bg-muted/50">
                    <div class="flex items-center gap-2 min-w-0">
                      <div class="h-8 w-8 rounded-full bg-teal-500/10 flex items-center justify-center shrink-0">
                        <Brain class="h-4 w-4 text-teal-500" />
                      </div>
                      <div class="min-w-0">
                        <div class="text-sm font-medium truncate">
                          @{friendName()}
                        </div>
                        <div class="text-xs text-muted-foreground">
                          {direction()}
                        </div>
                      </div>
                    </div>
                    <div class="flex items-center gap-1 shrink-0">
                      <Badge
                        variant="outline"
                        class={cn(
                          "text-[10px] h-5",
                          share.scope === "global"
                            ? "text-blue-500 border-blue-500/20"
                            : "text-muted-foreground"
                        )}
                      >
                        <Show
                          when={share.scope === "global"}
                          fallback={
                            <>
                              <MessageSquare class="h-3 w-3 mr-0.5" />
                              Thread
                            </>
                          }
                        >
                          <Globe class="h-3 w-3 mr-0.5" />
                          Global
                        </Show>
                      </Badge>
                      <Button
                        size="sm"
                        variant="ghost"
                        class="h-7 px-1.5 text-destructive hover:text-destructive hover:bg-destructive/10"
                        onClick={() => handleRevokeMemoryShare(share)}
                        title="Revoke"
                        aria-label={`Revoke memory sharing with ${friendName()}`}
                      >
                        <Trash2 class="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                )
              }}
            </For>
          </CardContent>
        </Card>
      </Show>

      {/* Outgoing Friend Requests */}
      <Show when={outgoingRequests().length > 0}>
        <Card>
          <CardHeader class="pb-3">
            <CardTitle class="text-base text-muted-foreground">
              Pending Sent Requests
            </CardTitle>
          </CardHeader>
          <CardContent class="space-y-2">
            <For each={outgoingRequests()}>
              {(request) => (
                <div class="flex items-center justify-between p-2 rounded-md bg-muted/30">
                  <div class="flex items-center gap-2">
                    <Clock class="h-4 w-4 text-muted-foreground" />
                    <span class="text-sm text-muted-foreground">
                      @{request.friend_username || request.friend_email}
                    </span>
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    class="h-7 px-2 text-xs text-destructive"
                    onClick={() => removeFriend.mutate(request.id)}
                  >
                    Cancel
                  </Button>
                </div>
              )}
            </For>
          </CardContent>
        </Card>
      </Show>

      {/* Outgoing Memory Requests */}
      <Show when={outgoingMemoryRequests().length > 0}>
        <Card>
          <CardHeader class="pb-3">
            <CardTitle class="text-base text-muted-foreground">
              Pending Memory Requests
            </CardTitle>
          </CardHeader>
          <CardContent class="space-y-2">
            <For each={outgoingMemoryRequests()}>
              {(request) => (
                <div class="flex items-center justify-between p-2 rounded-md bg-muted/30">
                  <div class="flex items-center gap-2">
                    <Brain class="h-4 w-4 text-muted-foreground" />
                    <span class="text-sm text-muted-foreground">
                      Waiting for @{request.targetUsername} to approve...
                    </span>
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    class="h-7 px-2 text-xs text-destructive"
                    onClick={() => revokeMemoryShare.mutate(request.id)}
                  >
                    Cancel
                  </Button>
                </div>
              )}
            </For>
          </CardContent>
        </Card>
      </Show>
    </div>
  )
}

export default FriendsTabContent
