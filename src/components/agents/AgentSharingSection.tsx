import { type Component, createMemo, createSignal, For, Show } from "solid-js"
import { Mail, UserPlus, Users, X } from "lucide-solid"
import {
  type AgentShare,
  type AgentShareInvite,
  getSharedAgentForThread,
} from "@/api/agentShares"
import { FLAG_SHARED_AGENTS } from "@/api/features"
import { Button } from "@/components/ui/button"
import {
  createDialogFailure,
  DialogFailure,
} from "@/components/ui/DialogFailure"
import {
  useAgentShares,
  useShareAgentMutation,
  useUnshareAgentMutation,
} from "@/hooks/useAgentShares"
import { useFeature } from "@/hooks/useFeatures"
import { msg, T, useT } from "@/i18n"
import { queryData } from "@/lib/queryData"
import { isComposingKey } from "@/lib/isComposingKey"
import { hasErrorStatus } from "@/types/errors"

const inputClass =
  "w-full min-w-0 rounded-xl border border-input bg-background px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-ring"

/**
 * Owner share-management section inside the Edit agent modal.
 * Lets the owner share a personal agent with specific people by @handle or
 * email (storing a pending invite when the email has no account yet), view
 * everyone with access, and revoke access immediately.
 */
export const AgentSharingSection: Component<{
  agentId: string
  kgId?: string
}> = (props) => {
  const t = useT()
  const sharedAgentsEnabled = useFeature(FLAG_SHARED_AGENTS)

  const canShare = createMemo(
    () =>
      sharedAgentsEnabled() &&
      !!props.agentId &&
      props.agentId !== "main" &&
      !(props.kgId ?? "").trim() &&
      !getSharedAgentForThread(props.agentId)
  )

  const sharesQuery = useAgentShares(
    () => props.agentId,
    () => canShare()
  )
  const showSection = createMemo(() => canShare() && !sharesQuery.isError)
  const shareMutation = useShareAgentMutation()
  const unshareMutation = useUnshareAgentMutation()

  const [target, setTarget] = createSignal("")
  // Shown here because notifications wait until the window closes.
  const shareResult = createDialogFailure(() => props.agentId)
  const revokeResult = createDialogFailure(() => props.agentId)
  const [revokingId, setRevokingId] = createSignal<string | null>(null)

  const shares = createMemo<AgentShare[]>(
    () => queryData(sharesQuery)?.shares ?? []
  )
  const invites = createMemo<AgentShareInvite[]>(
    () => queryData(sharesQuery)?.invites ?? []
  )

  const handleShare = async () => {
    const value = target().trim()
    const agentId = props.agentId
    if (!value || !agentId || shareMutation.isPending) return
    revokeResult.clear()
    const report = shareResult.begin()
    try {
      const res = await shareMutation.mutate({ agentId, target: value })
      setTarget("")
      if (res.invite) {
        report.done(
          t(msg("Invited {{email}} to this agent"), { email: res.invite.email })
        )
      } else if (res.share) {
        const who = res.share.username
          ? `@${res.share.username}`
          : res.share.displayName || value
        report.done(t(msg("Shared agent with {{who}}"), { who }))
      } else {
        report.done(t(msg("Shared agent with {{who}}"), { who: value }))
      }
    } catch (error) {
      report(error, {
        operation: t(msg("Couldn't share this agent")),
        // A 400 means the text isn't a name or address, or is the owner's own.
        message: hasErrorStatus(error, 400)
          ? t(msg("Enter another person's @username or email address."))
          : undefined,
      })
    }
  }

  const handleRevoke = async (id: string, label: string) => {
    const agentId = props.agentId
    if (revokingId() || !agentId) return
    setRevokingId(id)
    shareResult.clear()
    const report = revokeResult.begin()
    try {
      await unshareMutation.mutate({ agentId, shareId: id })
      report.done(t(msg("Removed {{label}} from this agent"), { label }))
    } catch (error) {
      report(error, {
        operation: t(msg("Couldn't revoke access to this agent")),
      })
    } finally {
      setRevokingId(null)
    }
  }

  return (
    <Show when={showSection()}>
      <section
        class="space-y-3 rounded-xl border border-border/70 bg-muted/20 p-4"
        aria-labelledby="agent-sharing-heading"
        data-testid="agent-sharing-section"
      >
        <div class="flex items-start gap-2.5">
          <Users class="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <div class="min-w-0 flex-1 space-y-0.5">
            <h3
              id="agent-sharing-heading"
              class="text-sm font-medium text-foreground"
            >
              <T>Share with specific people</T>
            </h3>
            <p class="text-xs text-muted-foreground">
              <T>
                Everyone here talks to this agent in one shared chat using your
                attached tools. Only you can manage access or edit tools.
              </T>
            </p>
          </div>
        </div>

        {/* Sharing is independent of the surrounding Edit agent form. */}
        <div class="flex items-center gap-2">
          <input
            type="text"
            value={target()}
            onInput={(e) => {
              setTarget(e.currentTarget.value)
              shareResult.clear()
            }}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.isComposing) return
              // IME confirmation can clear isComposing before keydown.
              // Cancel implicit editor submission without sharing.
              event.preventDefault()
              if (!isComposingKey(event)) void handleShare()
            }}
            placeholder={t(msg("@username or email"))}
            aria-label={t(msg("Person's @username or email"))}
            class={inputClass}
            disabled={shareMutation.isPending}
          />
          <Button
            type="button"
            onClick={() => void handleShare()}
            size="sm"
            disabled={!target().trim() || shareMutation.isPending}
            class="shrink-0 gap-1.5"
          >
            <UserPlus class="size-3.5" />
            <T>Share</T>
          </Button>
        </div>

        <DialogFailure failure={shareResult.current()} />

        <Show when={shares().length > 0 || invites().length > 0}>
          <ul class="divide-y divide-border/60 rounded-lg border border-border/60 bg-background">
            <For each={shares()} keyed={(item) => item.id}>
              {(item) => {
                const label = () =>
                  item().username
                    ? `@${item().username}`
                    : item().displayName || item().email || item().userUid
                return (
                  <li
                    class="flex items-center justify-between gap-3 px-3 py-2 text-sm"
                    data-testid="agent-share-row"
                  >
                    <div class="min-w-0 flex-1">
                      <div class="truncate font-medium text-foreground">
                        {label()}
                      </div>
                      <Show
                        when={
                          item().displayName &&
                          item().username &&
                          item().displayName !== `@${item().username}`
                        }
                      >
                        <div class="truncate text-xs text-muted-foreground">
                          {item().displayName}
                        </div>
                      </Show>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-label={t(msg("Revoke access for {{who}}"), {
                        who: label(),
                      })}
                      class="h-7 shrink-0 gap-1 px-2 text-xs text-muted-foreground hover:text-destructive"
                      disabled={revokingId() !== null}
                      onClick={() => void handleRevoke(item().id, label())}
                    >
                      <X class="size-3.5" />
                      <T>Revoke</T>
                    </Button>
                  </li>
                )
              }}
            </For>
            <For each={invites()} keyed={(inv) => inv.id}>
              {(inv) => (
                <li
                  class="flex items-center justify-between gap-3 px-3 py-2 text-sm"
                  data-testid="agent-share-invite-row"
                >
                  <div class="flex min-w-0 flex-1 items-center gap-2">
                    <Mail class="size-3.5 shrink-0 text-muted-foreground" />
                    <div class="min-w-0">
                      <div class="truncate font-medium text-foreground">
                        {inv().email}
                      </div>
                      <div class="text-xs text-muted-foreground">
                        <T>Pending invite</T>
                      </div>
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-label={t(msg("Revoke pending invite for {{email}}"), {
                      email: inv().email,
                    })}
                    class="h-7 shrink-0 gap-1 px-2 text-xs text-muted-foreground hover:text-destructive"
                    disabled={revokingId() !== null}
                    onClick={() => void handleRevoke(inv().id, inv().email)}
                  >
                    <X class="size-3.5" />
                    <T>Revoke</T>
                  </Button>
                </li>
              )}
            </For>
          </ul>
        </Show>
        <DialogFailure failure={revokeResult.current()} />
      </section>
    </Show>
  )
}
