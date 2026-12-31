import { queryData } from "@/lib/queryData"
import {
  Check,
  Globe,
  Link2,
  Loader2,
  Network,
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
  createDialogFailure,
  DialogFailure,
} from "@/components/ui/DialogFailure"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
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
import { Input } from "@/components/ui/input"
import {
  useGrantShareAccess,
  useRevokeShareAccess,
  useShareAccessList,
} from "@/hooks/useAgentArtifacts"
import { useFriends } from "@/hooks/useFriends"
import { useAccessibleKnowledgeGraphs } from "@/hooks/useAccessibleKnowledgeGraphs"
import { msg, T, useT, Var } from "@/i18n"
import { createCopyFeedback } from "@/lib/createCopyFeedback"
import { handleRefusalMessage } from "@/lib/errors"
import { cn } from "@/lib/utils"

export interface ShareVisibilityControlProps {
  canPublish: boolean
  busy: boolean
  published: boolean
  /** Share visibility; "" on a legacy published share means public */
  visibility: string
  publicUrl: string
  shareId: string
  ownerType?: string
  ownerName?: string
  canonicalHandle?: string
  customHandle?: string
  canManagePublicHandle?: boolean
  /**
   * Mobile behavior: when published, tapping the trigger copies the public
   * link instead of opening the visibility menu (matches the old toggle).
   */
  copyOnTrigger?: boolean
  class?: string
  /**
   * Resolves null after reporting a failure itself. When a handle is passed
   * it rejects with a handle refusal instead, so the identity dialog can say
   * why next to the field.
   */
  onPublish: (
    visibility: ShareVisibility,
    handle?: string
  ) => Promise<AgentArtifactShareState | null>
  onUnpublish: () => Promise<void> | void
  onCopyLink: (url: string) => void
}

const modeLabel = (props: ShareVisibilityControlProps) => {
  if (!props.published) return msg("Publish")
  if (props.visibility === "friends") return msg("Friends")
  if (props.visibility === "shared") return msg("Specific friends")
  if (props.visibility === "unlisted") return msg("Unlisted")
  return msg("Public")
}

function ModeIcon(props: ShareVisibilityControlProps) {
  const iconClass = () =>
    cn("h-4 w-4", props.published ? "text-emerald-500" : "text-primary")
  return (
    <Switch fallback={<Globe class={iconClass()} />}>
      <Match when={props.published && props.visibility === "unlisted"}>
        <Link2 class={iconClass()} />
      </Match>
      <Match when={props.published && props.visibility === "friends"}>
        <Users class={iconClass()} />
      </Match>
      <Match when={props.published && props.visibility === "shared"}>
        <UserPlus class={iconClass()} />
      </Match>
    </Switch>
  )
}

function ShareAccessDialog(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
  shareId: string
  publicUrl: string
}) {
  const t = useT()
  const friendsQuery = useFriends()
  const groupsQuery = useAccessibleKnowledgeGraphs()
  const grantsQuery = useShareAccessList(
    () => props.shareId,
    () => props.open
  )
  const failure = createDialogFailure(() => props.open && props.shareId)
  const linkCopy = createCopyFeedback()
  // One change at a time: the boxes are disabled while one is saving.
  let failed: ReturnType<typeof failure.begin> | undefined
  const grantAccess = useGrantShareAccess((...args) => failed?.(...args))
  const revokeAccess = useRevokeShareAccess((...args) => failed?.(...args))

  const friends = createMemo(() => queryData(friendsQuery) ?? [])
  const grants = createMemo(() => queryData(grantsQuery) ?? [])
  const groups = createMemo(() =>
    (queryData(groupsQuery)?.knowledgeGraphs ?? []).filter(
      (group) => !group.isMain && group.appID && group.canWrite
    )
  )
  const grantForUid = (uid: string) =>
    grants().find((grant) => grant.granted_to_user_id === uid)
  const grantForGroup = (appID: string, kgID: string) =>
    grants().find(
      (grant) =>
        grant.granted_to_group_id === appID ||
        grant.granted_to_group_id === kgID
    )
  const accessBusy = () => grantAccess.isPending || revokeAccess.isPending

  // Friends who never claimed a username are granted by uid (FB-153).
  const toggleFriend = (uid: string, username: string) => {
    const grant = grantForUid(uid)
    failed = failure.begin()
    if (grant) {
      revokeAccess.mutate({ shareId: props.shareId, accessId: grant.id })
    } else if (username) {
      grantAccess.mutate({ shareId: props.shareId, username })
    } else {
      grantAccess.mutate({ shareId: props.shareId, userId: uid })
    }
  }
  const toggleGroup = (appID: string, kgID: string) => {
    const grant = grantForGroup(appID, kgID)
    failed = failure.begin()
    if (grant) {
      revokeAccess.mutate({ shareId: props.shareId, accessId: grant.id })
    } else {
      grantAccess.mutate({ shareId: props.shareId, groupId: appID })
    }
  }

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent class="min-w-0 overflow-hidden sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            <T>Share with people and Spaces</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              Only the people you select and members of the Spaces you select
              can open this link.
            </T>
          </DialogDescription>
        </DialogHeader>
        <Switch>
          <Match when={friendsQuery.isLoading || friendsQuery.isPending}>
            <div
              class="flex items-center gap-2 text-sm text-muted-foreground"
              role="status"
            >
              <Loader2 class="h-4 w-4 animate-spin" />
              <T>Loading friends…</T>
            </div>
          </Match>
          <Match when={friends().length === 0}>
            <p class="text-sm text-muted-foreground">
              <T>
                You have no friends yet. Add friends in Settings → Friends to
                share with them.
              </T>
            </p>
          </Match>
          <Match when={friends().length > 0}>
            <ul
              class="min-w-0 max-h-56 space-y-1 overflow-y-auto"
              aria-label={t(msg("Friends"))}
            >
              <For each={friends()}>
                {(friendship) => {
                  const counterpart = () => friendshipCounterpart(friendship)
                  return (
                    <Show when={counterpart()}>
                      {(user) => (
                        <li class="min-w-0">
                          <label class="flex min-w-0 min-h-11 cursor-pointer items-center gap-3 rounded-md px-2 py-1.5 text-sm hover:bg-muted/50">
                            <input
                              type="checkbox"
                              class="h-4 w-4 accent-primary"
                              checked={!!grantForUid(user().uid)}
                              disabled={accessBusy()}
                              onChange={(event) => {
                                // The grants list owns this box: undo the
                                // browser's toggle until the server answers.
                                event.currentTarget.checked = !!grantForUid(
                                  user().uid
                                )
                                toggleFriend(user().uid, user().username ?? "")
                              }}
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
        <Show when={groups().length > 0}>
          <div class="space-y-1 border-t border-border/60 pt-3">
            <p class="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <Network class="h-3.5 w-3.5" /> <T>Spaces</T>
            </p>
            <ul
              class="min-w-0 max-h-40 space-y-1 overflow-y-auto"
              aria-label={t(msg("Spaces"))}
            >
              <For each={groups()}>
                {(group) => (
                  <li class="min-w-0">
                    <label class="flex min-w-0 min-h-11 cursor-pointer items-center gap-3 rounded-md px-2 py-1.5 text-sm hover:bg-muted/50">
                      <input
                        type="checkbox"
                        class="h-4 w-4 accent-primary"
                        checked={!!grantForGroup(group.appID, group.kgID)}
                        disabled={accessBusy()}
                        onChange={(event) => {
                          event.currentTarget.checked = !!grantForGroup(
                            group.appID,
                            group.kgID
                          )
                          toggleGroup(group.appID, group.kgID)
                        }}
                      />
                      <span
                        class="min-w-0 flex-1 truncate"
                        title={`${group.name || group.alias} @${group.alias}`}
                      >
                        {group.name || group.alias}
                        <span class="ml-1 text-muted-foreground">
                          @{group.alias}
                        </span>
                      </span>
                    </label>
                  </li>
                )}
              </For>
            </ul>
          </div>
        </Show>
        <Show when={props.publicUrl}>
          <div class="flex min-w-0 items-center gap-2">
            <input
              readonly
              value={props.publicUrl}
              aria-label={t(msg("Share link"))}
              class="h-9 min-w-0 flex-1 rounded-md border border-border bg-muted px-3 text-xs text-muted-foreground"
              onFocus={(event) => event.currentTarget.select()}
            />
            <Button
              size="sm"
              variant="outline"
              onClick={async () => {
                failure.clear()
                if (!(await linkCopy.copy(props.publicUrl)))
                  failure.show(t(msg("Failed to copy link")))
              }}
            >
              <Show
                when={linkCopy.copied()}
                fallback={<Link2 class="h-4 w-4" />}
              >
                <Check class="h-4 w-4" />
              </Show>
              <span aria-live="polite">
                {linkCopy.copied() ? t(msg("Copied")) : t(msg("Copy"))}
              </span>
            </Button>
          </div>
        </Show>
        <DialogFailure failure={failure.current()} />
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
  const t = useT()
  const [accessDialogOpen, setAccessDialogOpen] = createSignal(false)
  const [dialogShareId, setDialogShareId] = createSignal("")
  const [identityDialogOpen, setIdentityDialogOpen] = createSignal(false)
  const [identityHandle, setIdentityHandle] = createSignal("")
  const [identityVisibility, setIdentityVisibility] =
    createSignal<ShareVisibility>("public")
  const [identitySaving, setIdentitySaving] = createSignal(false)
  // Why the backend refused the last handle, shown under the field.
  const [identityError, setIdentityError] = createSignal("")

  const activeShareId = () => dialogShareId() || props.shareId
  const isDittoShare = () =>
    props.ownerType === "ditto" && !!props.canonicalHandle
  // An approved copy has no editable Space identity. The handle API
  // republishes the live file and cannot preserve unlisted access.
  const canEditIdentity = () =>
    isDittoShare() &&
    props.canManagePublicHandle &&
    props.visibility !== "unlisted"

  const openIdentityDialog = (visibility: ShareVisibility) => {
    setIdentityVisibility(visibility)
    setIdentityHandle(props.customHandle || props.canonicalHandle || "")
    setIdentityError("")
    setIdentityDialogOpen(true)
  }

  const finishPublish = async (
    visibility: ShareVisibility,
    handle?: string
  ) => {
    const share = await props.onPublish(visibility, handle)
    if (visibility === "shared" && share?.shareId) {
      setDialogShareId(share.shareId)
      setAccessDialogOpen(true)
    }
    return share
  }

  const publishAs = async (visibility: ShareVisibility) => {
    if (isDittoShare() && !props.published) {
      openIdentityDialog(visibility)
      return
    }
    await finishPublish(visibility)
  }

  const confirmIdentity = async () => {
    if (props.visibility === "unlisted") return
    setIdentitySaving(true)
    setIdentityError("")
    try {
      const share = await finishPublish(
        identityVisibility(),
        identityHandle().trim()
      )
      if (share) setIdentityDialogOpen(false)
    } catch (error) {
      const refusal = handleRefusalMessage(error, t)
      if (!refusal) throw error
      setIdentityError(refusal)
    } finally {
      setIdentitySaving(false)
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
      <span class="hidden md:inline">{t(modeLabel(props))}</span>
    </>
  )

  const triggerClass = () =>
    cn(
      props.published && "border-primary/40 bg-primary/10 text-primary",
      props.class
    )

  return (
    <>
      <Show
        when={!(props.copyOnTrigger && props.published && props.publicUrl)}
        fallback={
          <Button
            size="sm"
            variant="outline"
            class={triggerClass()}
            disabled={!props.canPublish || props.busy}
            onClick={() => props.onCopyLink(props.publicUrl)}
            aria-label={
              props.visibility === "unlisted"
                ? t(msg("Copy unlisted link"))
                : t(msg("Copy share link"))
            }
          >
            {triggerContent()}
          </Button>
        }
      >
        <DropdownMenu>
          <DropdownMenuTrigger
            as={Button}
            size="sm"
            variant={props.published ? "outline" : "ghost"}
            class={triggerClass()}
            disabled={!props.canPublish || props.busy}
            aria-label={
              props.published
                ? t(msg("Sharing: {{mode}}. Change visibility"), {
                    mode: t(modeLabel(props)),
                  })
                : t(msg("Publish"))
            }
          >
            {triggerContent()}
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuItem onSelect={() => void publishAs("public")}>
              <Globe class="h-4 w-4" />
              <Show
                when={props.visibility === "unlisted"}
                fallback={<T>Public</T>}
              >
                <T>Publish on my profile</T>
              </Show>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void publishAs("friends")}>
              <Users class="h-4 w-4" />
              <T>All friends</T>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void publishAs("shared")}>
              <UserPlus class="h-4 w-4" />
              <T>Specific friends…</T>
            </DropdownMenuItem>
            <Show when={props.published}>
              <DropdownMenuSeparator />
              <Show when={canEditIdentity()}>
                <DropdownMenuItem
                  onSelect={() =>
                    openIdentityDialog(
                      props.visibility === "friends" ||
                        props.visibility === "shared"
                        ? props.visibility
                        : "public"
                    )
                  }
                >
                  <Network class="h-4 w-4" />
                  <T>Public identity…</T>
                </DropdownMenuItem>
              </Show>
              <DropdownMenuItem
                variant="destructive"
                onSelect={() => void props.onUnpublish()}
              >
                <T>Unpublish</T>
              </DropdownMenuItem>
            </Show>
          </DropdownMenuContent>
        </DropdownMenu>
      </Show>
      <Dialog
        open={identityDialogOpen() && props.visibility !== "unlisted"}
        onOpenChange={setIdentityDialogOpen}
      >
        <DialogContent class="w-[calc(100vw-2rem)] sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              <T>Publish as this Space</T>
            </DialogTitle>
            <DialogDescription>
              <T>
                This link belongs to{" "}
                <Var>{props.ownerName || t(msg("this Space"))}</Var>, not your
                personal profile.
              </T>
            </DialogDescription>
          </DialogHeader>
          <div class="space-y-3">
            <div class="rounded-md border border-border/70 bg-muted/30 px-3 py-2 text-sm">
              <span class="text-muted-foreground">
                <T>Default identity</T>{" "}
              </span>
              <span class="font-medium">@{props.canonicalHandle}</span>
            </div>
            <label class="block space-y-1.5 text-sm font-medium">
              <span>
                <T>Public handle</T>
              </span>
              <div class="relative">
                <span class="pointer-events-none absolute inset-y-0 left-3 flex items-center text-muted-foreground">
                  @
                </span>
                <Input
                  class="h-11 pl-7"
                  value={identityHandle()}
                  readonly={!props.canManagePublicHandle}
                  aria-invalid={identityError() ? "true" : undefined}
                  aria-describedby={
                    identityError()
                      ? "ditto-public-handle-error"
                      : "ditto-public-handle-help"
                  }
                  onInput={(event) => {
                    setIdentityHandle(event.currentTarget.value)
                    setIdentityError("")
                  }}
                />
              </div>
            </label>
            <Show when={identityError()}>
              {(message) => (
                <p
                  id="ditto-public-handle-error"
                  role="alert"
                  class="text-xs text-destructive"
                  data-testid="ditto-public-handle-error"
                >
                  {message()}
                </p>
              )}
            </Show>
            <p
              id="ditto-public-handle-help"
              class="text-xs leading-5 text-muted-foreground"
            >
              <Show
                when={props.canManagePublicHandle}
                fallback={
                  <T>
                    A Space owner or company manager can choose a shorter public
                    handle.
                  </T>
                }
              >
                <T>
                  Keep @<Var>{props.canonicalHandle}</Var>, or claim a shorter
                  unique handle such as @ditto. This changes only the public
                  identity.
                </T>
              </Show>
            </p>
          </div>
          <DialogFooter class="gap-2 sm:gap-0">
            <Button
              variant="outline"
              class="min-h-11"
              disabled={identitySaving()}
              onClick={() => setIdentityDialogOpen(false)}
            >
              <T>Cancel</T>
            </Button>
            <Button
              class="min-h-11"
              disabled={identitySaving() || !identityHandle().trim()}
              onClick={() => void confirmIdentity()}
            >
              <Show
                when={!identitySaving()}
                fallback={<Loader2 class="h-4 w-4 animate-spin" />}
              >
                {props.published ? <T>Save identity</T> : <T>Publish</T>}
              </Show>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ShareAccessDialog
        open={accessDialogOpen()}
        onOpenChange={setAccessDialogOpen}
        shareId={activeShareId()}
        publicUrl={props.publicUrl}
      />
    </>
  )
}

export default ShareVisibilityControl
