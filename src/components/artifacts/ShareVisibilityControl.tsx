import {
  Check,
  Globe,
  Link2,
  Loader2,
  Lock,
  UserPlus,
  Users,
} from "lucide-solid"
import { createMemo, createSignal, For, Match, Show, Switch } from "solid-js"
import type {
  AgentArtifactShareState,
  ShareVisibility,
} from "@/api/artifactShares"
import { friendDisplayName, friendshipCounterpart } from "@/api/friends"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  useGrantShareAccess,
  useRevokeShareAccess,
  useShareAccessList,
} from "@/hooks/useAgentArtifacts"
import { useFriends } from "@/hooks/useFriends"
import { cn } from "@/lib/utils"

export interface ShareVisibilityControlProps {
  canPublish: boolean
  busy: boolean
  published: boolean
  /** Share visibility; "" on a legacy published share means public */
  visibility: string
  publicUrl: string
  shareId: string
  class?: string
  onPublish: (
    visibility: ShareVisibility
  ) => Promise<AgentArtifactShareState | null>
  onUnpublish: () => Promise<void> | void
  onCopyLink: (url: string) => void
}

const modeLabel = (props: ShareVisibilityControlProps) => {
  if (!props.published) return "Publish"
  if (props.visibility === "friends") return "Friends"
  if (props.visibility === "shared") return "Specific"
  return "Public"
}

/** A published share with empty/"public" visibility is public. */
const isPublicMode = (props: ShareVisibilityControlProps) =>
  props.published && (props.visibility === "" || props.visibility === "public")

function ModeIcon(props: ShareVisibilityControlProps) {
  const iconClass = () =>
    cn("h-4 w-4", props.published ? "text-emerald-500" : "text-primary")
  return (
    <Switch fallback={<Globe class={iconClass()} />}>
      <Match when={props.published && props.visibility === "friends"}>
        <Users class={iconClass()} />
      </Match>
      <Match when={props.published && props.visibility === "shared"}>
        <UserPlus class={iconClass()} />
      </Match>
    </Switch>
  )
}

export function ShareAccessDialog(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
  shareId: string
  publicUrl: string
  onCopyLink: (url: string) => void
}) {
  const friendsQuery = useFriends()
  const grantsQuery = useShareAccessList(
    () => props.shareId,
    () => props.open
  )
  const grantAccess = useGrantShareAccess()
  const revokeAccess = useRevokeShareAccess()

  const friends = createMemo(() =>
    friendsQuery.isLoading || friendsQuery.isPending
      ? []
      : (friendsQuery.data ?? [])
  )
  const grants = createMemo(() =>
    grantsQuery.isLoading || grantsQuery.isPending
      ? []
      : (grantsQuery.data ?? [])
  )
  const grantForUid = (uid: string) =>
    grants().find((grant) => grant.granted_to_user_id === uid)
  const accessBusy = () => grantAccess.isPending || revokeAccess.isPending

  const toggleFriend = (uid: string, username: string) => {
    const grant = grantForUid(uid)
    if (grant) {
      revokeAccess.mutate({ shareId: props.shareId, accessId: grant.id })
    } else {
      grantAccess.mutate({ shareId: props.shareId, username })
    }
  }

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent class="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Share with specific friends</DialogTitle>
          <DialogDescription>
            Only the friends you check below can open this link.
          </DialogDescription>
        </DialogHeader>
        <Switch>
          <Match when={friendsQuery.isLoading || friendsQuery.isPending}>
            <div
              class="flex items-center gap-2 text-sm text-muted-foreground"
              role="status"
            >
              <Loader2 class="h-4 w-4 animate-spin" />
              Loading friends…
            </div>
          </Match>
          <Match when={friends().length === 0}>
            <p class="text-sm text-muted-foreground">
              You have no friends yet. Add friends in Settings → Friends to
              share with them.
            </p>
          </Match>
          <Match when={friends().length > 0}>
            <ul class="max-h-56 space-y-1 overflow-y-auto" aria-label="Friends">
              <For each={friends()}>
                {(friendship) => {
                  const counterpart = () => friendshipCounterpart(friendship)
                  return (
                    <Show when={counterpart()}>
                      {(user) => (
                        <li>
                          <label class="flex min-h-11 cursor-pointer items-center gap-3 rounded-md px-2 py-1.5 text-sm hover:bg-muted/50">
                            <input
                              type="checkbox"
                              class="h-4 w-4 accent-primary"
                              checked={!!grantForUid(user().uid)}
                              disabled={accessBusy() || !user().username}
                              onChange={() =>
                                toggleFriend(user().uid, user().username ?? "")
                              }
                            />
                            <span class="min-w-0 flex-1 truncate">
                              {friendDisplayName(user())}
                              <Show when={user().username}>
                                <span class="text-muted-foreground">
                                  {" "}
                                  @{user().username}
                                </span>
                              </Show>
                            </span>
                          </label>
                        </li>
                      )}
                    </Show>
                  )
                }}
              </For>
            </ul>
          </Match>
        </Switch>
        <Show when={props.publicUrl}>
          <div class="flex items-center gap-2">
            <input
              readOnly
              value={props.publicUrl}
              aria-label="Share link"
              class="h-9 min-w-0 flex-1 rounded-md border border-border bg-muted px-3 text-xs text-muted-foreground"
              onFocus={(event) => event.currentTarget.select()}
            />
            <Button
              size="sm"
              variant="outline"
              onClick={() => props.onCopyLink(props.publicUrl)}
            >
              <Link2 class="h-4 w-4" />
              Copy
            </Button>
          </div>
        </Show>
      </DialogContent>
    </Dialog>
  )
}

/**
 * Google-Docs-style publish control: a dropdown that publishes an artifact as
 * public, visible to all friends, or shared with specific friends, plus
 * unpublish. Replaces the old publish/unpublish toggle button.
 */
export function ShareVisibilityControl(props: ShareVisibilityControlProps) {
  const [accessDialogOpen, setAccessDialogOpen] = createSignal(false)
  const [dialogShareId, setDialogShareId] = createSignal("")

  const activeShareId = () => dialogShareId() || props.shareId

  const publishAs = async (visibility: ShareVisibility) => {
    const share = await props.onPublish(visibility)
    if (visibility === "shared" && share?.shareId) {
      setDialogShareId(share.shareId)
      setAccessDialogOpen(true)
    }
  }

  const triggerContent = () => (
    <>
      <Show
        when={!props.busy}
        fallback={<Loader2 class="h-4 w-4 animate-spin" />}
      >
        <ModeIcon {...props} />
      </Show>
      <span class="hidden md:inline">{modeLabel(props)}</span>
    </>
  )

  const triggerClass = () =>
    cn(
      props.published && "border-primary/40 bg-primary/10 text-primary",
      props.class
    )

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          as={Button}
          size="sm"
          variant={props.published ? "outline" : "ghost"}
          class={triggerClass()}
          disabled={!props.canPublish || props.busy}
          aria-label={
            props.published
              ? `Sharing: ${modeLabel(props)}. Change visibility`
              : "Publish"
          }
        >
          {triggerContent()}
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem onSelect={() => void publishAs("public")}>
            <Globe class="h-4 w-4" />
            Public
            <Show when={isPublicMode(props)}>
              <Check class="ml-auto h-4 w-4" />
            </Show>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void publishAs("friends")}>
            <Users class="h-4 w-4" />
            All friends
            <Show when={props.published && props.visibility === "friends"}>
              <Check class="ml-auto h-4 w-4" />
            </Show>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void publishAs("shared")}>
            <UserPlus class="h-4 w-4" />
            Specific friends…
            <Show when={props.published && props.visibility === "shared"}>
              <Check class="ml-auto h-4 w-4" />
            </Show>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          {/* Private (unpublish) is always available so users can take a share
              back offline directly from the menu. Tinted amber to set it apart
              from the publish options; selecting it when already private is a
              no-op. */}
          <DropdownMenuItem
            class="text-amber-600 focus:text-amber-600 dark:text-amber-500 dark:focus:text-amber-500"
            onSelect={() => {
              if (props.published) void props.onUnpublish()
            }}
          >
            <Lock class="h-4 w-4" />
            Private
            <Show when={!props.published}>
              <Check class="ml-auto h-4 w-4" />
            </Show>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ShareAccessDialog
        open={accessDialogOpen()}
        onOpenChange={setAccessDialogOpen}
        shareId={activeShareId()}
        publicUrl={props.publicUrl}
        onCopyLink={props.onCopyLink}
      />
    </>
  )
}

export default ShareVisibilityControl
