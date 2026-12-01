import { createSignal, For, Show } from "solid-js"
import { useQuery, useQueryClient } from "@tanstack/solid-query"
import {
  listStandingApprovals,
  revokeStandingApproval,
  type StandingApprovalGrant,
  standingApprovalsQueryKey,
  standingTargetKindLabel,
} from "@/api/standingApprovals"
import {
  SettingsGroup,
  SettingsIntro,
  SettingsPage,
  SettingsRow,
} from "@/components/shell/SettingsPrimitives"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { useAuth } from "@/hooks/useAuth"
import { msg, T, useT } from "@/i18n"
import { queryData } from "@/lib/queryData"
import { toast } from "@/lib/toast"
import { Loader2, ShieldCheck, Trash2 } from "@/components/shell/AppIcons"

function formatGrantDate(iso?: string | null): string {
  if (!iso) return ""
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ""
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  })
}

export default function StandingApprovalsTabContent() {
  const t = useT()
  const auth = useAuth()
  const queryClient = useQueryClient()
  const [revokingId, setRevokingId] = createSignal<string | null>(null)
  const [actionError, setActionError] = createSignal("")

  const grantsQuery = useQuery(() => ({
    queryKey: standingApprovalsQueryKey(auth.user()?.uid),
    enabled: !!auth.user()?.uid,
    staleTime: 0,
    queryFn: async () => {
      const res = await listStandingApprovals()
      if (res.err) throw res.err
      return res.ok
    },
  }))

  const grants = () => queryData(grantsQuery) ?? []

  const handleRevoke = async (grant: StandingApprovalGrant) => {
    if (revokingId()) return
    const uid = auth.user()?.uid
    setRevokingId(grant.id)
    setActionError("")
    let res: Awaited<ReturnType<typeof revokeStandingApproval>>
    try {
      res = await revokeStandingApproval(grant.id)
    } catch (err) {
      setActionError(
        err instanceof Error && err.message
          ? err.message
          : t(msg("Couldn't revoke this standing approval. Try again."))
      )
      if (uid) {
        void queryClient
          .invalidateQueries({ queryKey: standingApprovalsQueryKey(uid) })
          .catch(() => {})
      }
      return
    } finally {
      setRevokingId(null)
    }
    if (res.err) {
      setActionError(
        res.err.message ||
          t(msg("Couldn't revoke this standing approval. Try again."))
      )
      if (uid) {
        void queryClient
          .invalidateQueries({ queryKey: standingApprovalsQueryKey(uid) })
          .catch(() => {})
      }
      return
    }
    if (uid) {
      queryClient.setQueryData<StandingApprovalGrant[]>(
        standingApprovalsQueryKey(uid),
        (prev) => (prev ?? []).filter((item) => item.id !== grant.id)
      )
      void queryClient
        .invalidateQueries({ queryKey: standingApprovalsQueryKey(uid) })
        .catch(() => {})
    }
    toast.success(
      t(
        msg(
          "Standing approval revoked. Future matching actions will ask for approval again."
        )
      )
    )
  }

  return (
    <SettingsPage>
      <SettingsIntro
        title={<T>Standing approvals</T>}
        description={
          <T>
            Actions you chose to always approve after approving them once. Each
            approval is scoped narrowly to one action type and target, and
            revoking takes effect immediately.
          </T>
        }
      />

      <Show when={actionError()}>
        <p class="text-sm text-destructive" role="alert">
          {actionError()}
        </p>
      </Show>

      <SettingsGroup title={<T>Active standing approvals</T>}>
        <Show
          when={!grantsQuery.isPending}
          fallback={
            <div class="space-y-2 p-4" data-testid="standing-approvals-loading">
              <Skeleton class="h-12 w-full" />
              <Skeleton class="h-12 w-full" />
            </div>
          }
        >
          <Show
            when={!grantsQuery.isError}
            fallback={
              <div class="flex items-center justify-between gap-3 p-4">
                <p class="text-sm text-muted-foreground">
                  <T>Couldn't load your standing approvals.</T>
                </p>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void grantsQuery.refetch()}
                >
                  <T>Try again</T>
                </Button>
              </div>
            }
          >
            <Show
              when={grants().length > 0}
              fallback={
                <div
                  class="flex flex-col items-start gap-1.5 p-4 text-sm text-muted-foreground"
                  data-testid="standing-approvals-empty"
                >
                  <div class="flex items-center gap-2 font-medium text-foreground">
                    <ShieldCheck size={16} aria-hidden="true" />
                    <T>No standing approvals yet</T>
                  </div>
                  <p>
                    <T>
                      When you approve an action card in chat and choose Always
                      approve, it appears here so you can review or revoke it at
                      any time.
                    </T>
                  </p>
                </div>
              }
            >
              <For each={grants()}>
                {(grant) => {
                  const targetDisplay = () => {
                    const label =
                      grant.targetLabel?.trim() ||
                      grant.targetValue?.trim() ||
                      ""
                    if (!label) return ""
                    return `${standingTargetKindLabel(grant.targetKind)}: ${label}`
                  }
                  const metaLine = () => {
                    const parts: string[] = []
                    const created = formatGrantDate(grant.createdAt)
                    if (created) {
                      parts.push(t(msg("Granted {{date}}"), { date: created }))
                    }
                    if (grant.useCount > 0) {
                      parts.push(
                        grant.useCount === 1
                          ? t(msg("Used once"))
                          : t(msg("Used {{count}} times"), {
                              count: grant.useCount,
                            })
                      )
                    }
                    return parts.join(" · ")
                  }
                  const isBusy = () => revokingId() === grant.id

                  return (
                    <SettingsRow
                      data-standing-grant-id={grant.id}
                      title={
                        <span class="flex flex-wrap items-center gap-2">
                          <span>{grant.actionLabel}</span>
                          <Show when={grant.appName}>
                            {(app) => (
                              <Badge variant="secondary" class="text-[11px]">
                                {app()}
                              </Badge>
                            )}
                          </Show>
                          <Show when={grant.destructive}>
                            <Badge variant="destructive" class="text-[11px]">
                              <T>Destructive</T>
                            </Badge>
                          </Show>
                          <Show when={grant.outbound}>
                            <Badge variant="outline" class="text-[11px]">
                              <T>Outbound</T>
                            </Badge>
                          </Show>
                        </span>
                      }
                      description={
                        <span class="block space-y-0.5">
                          <Show when={targetDisplay()}>
                            {(target) => (
                              <span class="block font-medium text-foreground/90">
                                {target()}
                              </span>
                            )}
                          </Show>
                          <Show when={metaLine()}>
                            {(meta) => (
                              <span class="block text-xs text-muted-foreground">
                                {meta()}
                              </span>
                            )}
                          </Show>
                        </span>
                      }
                      action={
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={revokingId() !== null}
                          onClick={() => void handleRevoke(grant)}
                          data-revoke-grant={grant.id}
                        >
                          <Show
                            when={isBusy()}
                            fallback={
                              <>
                                <Trash2 size={14} aria-hidden="true" />{" "}
                                <T>Revoke</T>
                              </>
                            }
                          >
                            <Loader2
                              size={14}
                              class="animate-spin"
                              aria-hidden="true"
                            />{" "}
                            <T>Revoking…</T>
                          </Show>
                        </Button>
                      }
                    />
                  )
                }}
              </For>
            </Show>
          </Show>
        </Show>
      </SettingsGroup>
    </SettingsPage>
  )
}
