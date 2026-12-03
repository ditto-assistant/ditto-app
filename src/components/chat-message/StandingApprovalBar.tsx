import { useQuery, useQueryClient } from "@tanstack/solid-query"
import { Check, Loader2, ShieldCheck } from "lucide-solid"
import {
  type Accessor,
  type Component,
  createEffect,
  createMemo,
  createSignal,
  Show,
  untrack,
} from "solid-js"
import {
  grantProposalStandingApproval,
  listStandingApprovals,
  type ProposalStandingKind,
  proposalStandingToolKey,
  revokeStandingApproval,
  type StandingApprovalGrant,
  standingApprovalsQueryKey,
  type StandingApprovalStatus,
} from "@/api/standingApprovals"
import { Button } from "@/components/ui/button"
import * as graphHooks from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { requestSettings } from "@/hooks/useHomeScreen"
import { msg, T, useT } from "@/i18n"
import { queryData } from "@/lib/queryData"
import type { Result } from "@/types/common"

function tryUseAuth() {
  try {
    return useAuth()
  } catch {
    return undefined
  }
}

function tryUseQueryClient() {
  try {
    return useQueryClient()
  } catch {
    return undefined
  }
}

function tryUseActiveGraphKgID(): () => string | undefined {
  try {
    return graphHooks.useActiveGraphKgID()
  } catch {
    return () => undefined
  }
}

/**
 * Post-approval "Always approve" control shown on settled approval cards.
 *
 * After a user approves an action once, this bar makes the narrow standing
 * scope (action type + concrete target) explicit and visible before granting,
 * and allows immediate inline revocation or opening Settings → Approvals.
 */
export const StandingApprovalBar: Component<{
  standing: Accessor<StandingApprovalStatus | undefined>
  onGrant: () => Promise<Result<StandingApprovalGrant>>
  onChanged?: () => void
  onManage?: () => void
}> = (props) => {
  const t = useT()
  const auth = tryUseAuth()
  const queryClient = tryUseQueryClient()
  const [busy, setBusy] = createSignal<"grant" | "revoke" | null>(null)
  const [error, setError] = createSignal("")
  const [localOverride, setLocalOverride] = createSignal<
    | {
        grantId: string | null
        baseline: StandingApprovalStatus | undefined
      }
    | undefined
  >(undefined)
  const [justRevoked, setJustRevoked] = createSignal(false)

  // Clear the optimistic override as soon as refreshed server status arrives
  // (including when the grant was revoked from Settings or another device).
  createEffect(
    () => props.standing(),
    (serverStanding) => {
      const current = untrack(localOverride)
      if (current && serverStanding !== current.baseline) {
        setLocalOverride(undefined)
        if (serverStanding?.active) {
          setJustRevoked(false)
        }
      }
    }
  )

  const activeGrantId = () => {
    const serverStanding = props.standing()
    const override = localOverride()
    if (override && serverStanding === override.baseline) {
      return override.grantId
    }
    return serverStanding?.active ? (serverStanding.grantId ?? null) : null
  }

  const isActive = () => {
    const serverStanding = props.standing()
    const override = localOverride()
    if (override && serverStanding === override.baseline) {
      return Boolean(override.grantId)
    }
    return Boolean(serverStanding?.active || activeGrantId())
  }
  const isVisible = () => {
    const s = props.standing()
    return Boolean(s && (s.eligible || s.active || isActive()))
  }

  const actionLabel = () => props.standing()?.actionLabel?.trim() || ""
  const targetLabel = () => props.standing()?.targetLabel?.trim() || ""
  const isHighImpact = () =>
    Boolean(props.standing()?.destructive || props.standing()?.outbound)

  const promptTitle = () => {
    const action = actionLabel() || t(msg("this action"))
    const target = targetLabel()
    if (target) {
      return t(msg("Always approve {{action}} for {{target}}?"), {
        action,
        target,
      })
    }
    return t(msg("Always approve {{action}}?"), { action })
  }

  const activeTitle = () => {
    const target = targetLabel()
    if (target) {
      return t(msg("Always approved · {{target}}"), { target })
    }
    return t(msg("Always approved for this action"))
  }

  const invalidate = () => {
    const uid = auth?.user()?.uid
    if (uid && queryClient) {
      void queryClient
        .invalidateQueries({ queryKey: standingApprovalsQueryKey(uid) })
        .catch(() => {})
    }
    props.onChanged?.()
  }

  const handleGrant = async () => {
    if (busy()) return
    setBusy("grant")
    setError("")
    setJustRevoked(false)
    let res: Result<StandingApprovalGrant>
    try {
      res = await props.onGrant()
    } catch (err) {
      setError(
        err instanceof Error && err.message
          ? err.message
          : t(msg("Couldn't save this standing approval. Try again."))
      )
      return
    } finally {
      setBusy(null)
    }
    if (res.err) {
      setError(
        res.err.message ||
          t(msg("Couldn't save this standing approval. Try again."))
      )
      return
    }
    setLocalOverride({ grantId: res.ok.id, baseline: props.standing() })
    invalidate()
  }

  const handleRevoke = async () => {
    const grantId = activeGrantId()
    if (!grantId || busy()) return
    setBusy("revoke")
    setError("")
    let res: Result<{ revoked: boolean; id: string }>
    try {
      res = await revokeStandingApproval(grantId)
    } catch (err) {
      setError(
        err instanceof Error && err.message
          ? err.message
          : t(msg("Couldn't revoke this standing approval. Try again."))
      )
      return
    } finally {
      setBusy(null)
    }
    if (res.err) {
      setError(
        res.err.message ||
          t(msg("Couldn't revoke this standing approval. Try again."))
      )
      return
    }
    setLocalOverride({ grantId: null, baseline: props.standing() })
    setJustRevoked(true)
    invalidate()
  }

  const handleManage = () => {
    if (props.onManage) {
      props.onManage()
      return
    }
    requestSettings("approvals")
  }

  return (
    <Show when={isVisible()}>
      <div
        class="mt-3 w-full min-w-0 max-w-full rounded-md border border-border bg-muted/30 px-3 py-2.5 text-xs"
        data-standing-approval-bar
      >
        <Show
          when={isActive()}
          fallback={
            <div class="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div class="min-w-0 space-y-0.5">
                <p class="font-medium text-foreground [overflow-wrap:anywhere]">
                  {promptTitle()}
                </p>
                <p class="text-muted-foreground [overflow-wrap:anywhere]">
                  <Show
                    when={isHighImpact()}
                    fallback={
                      <T>
                        Matching future actions will run without asking. You can
                        revoke this anytime in Settings.
                      </T>
                    }
                  >
                    <T>
                      Future matching actions will run automatically without a
                      new approval card. Other targets will still ask.
                    </T>
                  </Show>
                </p>
                <Show when={justRevoked()}>
                  <p class="text-muted-foreground" role="status">
                    <T>
                      Standing approval revoked. Future matching actions will
                      ask for approval again.
                    </T>
                  </p>
                </Show>
              </div>
              <div class="flex shrink-0 items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  class="min-h-9 sm:min-h-8"
                  disabled={busy() !== null}
                  onClick={() => void handleGrant()}
                  data-standing-approve-button
                >
                  <Show
                    when={busy() === "grant"}
                    fallback={
                      <>
                        <ShieldCheck size={14} aria-hidden="true" />{" "}
                        <T>Always approve</T>
                      </>
                    }
                  >
                    <Loader2
                      size={14}
                      class="animate-spin"
                      aria-hidden="true"
                    />{" "}
                    <T>Saving…</T>
                  </Show>
                </Button>
              </div>
            </div>
          }
        >
          <div class="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div class="flex min-w-0 items-start gap-1.5 text-foreground">
              <Check
                size={14}
                class="mt-0.5 shrink-0 text-primary"
                aria-hidden="true"
              />
              <div class="min-w-0">
                <p class="font-medium [overflow-wrap:anywhere]">
                  {activeTitle()}
                </p>
                <p class="text-muted-foreground [overflow-wrap:anywhere]">
                  <T>
                    Matching future actions will run without an approval card.
                  </T>
                </p>
              </div>
            </div>
            <div class="flex shrink-0 items-center gap-2">
              <Show when={activeGrantId()}>
                <Button
                  size="sm"
                  variant="outline"
                  class="min-h-9 sm:min-h-8"
                  disabled={busy() !== null}
                  onClick={() => void handleRevoke()}
                  data-standing-revoke-button
                >
                  <Show when={busy() === "revoke"} fallback={<T>Revoke</T>}>
                    <Loader2
                      size={14}
                      class="animate-spin"
                      aria-hidden="true"
                    />{" "}
                    <T>Revoking…</T>
                  </Show>
                </Button>
              </Show>
              <Button
                size="sm"
                variant="ghost"
                class="min-h-9 sm:min-h-8"
                onClick={handleManage}
                data-standing-manage-button
              >
                <T>Manage</T>
              </Button>
            </div>
          </div>
        </Show>

        <Show when={error()}>
          <p class="mt-2 text-xs text-destructive" role="alert">
            {error()}
          </p>
        </Show>
      </div>
    </Show>
  )
}

/**
 * Uniform two-click standing approval bar for native chat proposal cards
 * (feedback, feedback follow-up, settings, artifact delete, workflow run, and
 * workflow manage). Shares the cached `standingApprovalsQueryKey` list so
 * settled cards stay synced with Settings → Approvals without per-card fetches.
 */
export const ProposalStandingApprovalBar: Component<{
  eligible: Accessor<boolean>
  kind: ProposalStandingKind
  kgId?: Accessor<string | undefined>
  action?: Accessor<string | undefined>
  targetKind: string
  targetValue: Accessor<string>
  targetLabel: Accessor<string>
  actionLabel: Accessor<string>
  appName?: string
  proofId?: Accessor<string | undefined>
  destructive?: boolean
  outbound?: boolean
  onManage?: () => void
}> = (props) => {
  const auth = tryUseAuth()
  const queryClient = tryUseQueryClient()

  return (
    <Show when={Boolean(auth && queryClient && props.eligible())}>
      <ProposalStandingApprovalBarInner {...props} />
    </Show>
  )
}

const ProposalStandingApprovalBarInner: Component<{
  eligible: Accessor<boolean>
  kind: ProposalStandingKind
  kgId?: Accessor<string | undefined>
  action?: Accessor<string | undefined>
  targetKind: string
  targetValue: Accessor<string>
  targetLabel: Accessor<string>
  actionLabel: Accessor<string>
  appName?: string
  proofId?: Accessor<string | undefined>
  destructive?: boolean
  outbound?: boolean
  onManage?: () => void
}> = (props) => {
  const auth = useAuth()
  const queryClient = useQueryClient()
  const activeGraphKgID = tryUseActiveGraphKgID()

  const toolKey = () =>
    proposalStandingToolKey({
      kind: props.kind,
      action: props.action?.(),
      targetValue: props.targetValue(),
    })

  const normalizedKg = () => {
    const raw = (props.kgId ? props.kgId() : activeGraphKgID()) ?? ""
    const trimmed = raw.trim()
    const uid = auth.user()?.uid
    if (!trimmed || (uid && trimmed === `user_memories_${uid}`)) return ""
    return trimmed
  }

  const grantsQuery = useQuery(() => ({
    queryKey: standingApprovalsQueryKey(auth.user()?.uid),
    enabled: Boolean(auth.user()?.uid && props.eligible() && toolKey()),
    staleTime: 30_000,
    queryFn: async () => {
      const res = await listStandingApprovals()
      if (res.err) throw res.err
      return res.ok
    },
  }))

  const matchingGrant = createMemo(() => {
    const key = toolKey()
    if (!key) return undefined
    const kg = normalizedKg()
    const uid = auth.user()?.uid
    const list = queryData(grantsQuery) ?? []
    return list.find((g) => {
      if (g.toolKey !== key) return false
      const grantKg =
        g.kgId && uid && g.kgId === `user_memories_${uid}` ? "" : g.kgId
      return grantKg === kg || (!kg && !grantKg)
    })
  })

  const standing = createMemo<StandingApprovalStatus | undefined>(() => {
    if (!props.eligible() || !toolKey()) return undefined
    if (!grantsQuery.isSuccess && !grantsQuery.isRefetchError) return undefined
    const active = matchingGrant()
    return {
      eligible: true,
      active: Boolean(active),
      grantId: active?.id ?? null,
      actionLabel: props.actionLabel(),
      appName: props.appName ?? null,
      targetKind: props.targetKind,
      targetLabel: props.targetLabel(),
      destructive: Boolean(props.destructive),
      outbound: Boolean(props.outbound),
    }
  })

  return (
    <StandingApprovalBar
      standing={standing}
      onGrant={() =>
        grantProposalStandingApproval({
          kind: props.kind,
          kgId: normalizedKg(),
          action: props.action?.(),
          targetValue: props.targetValue(),
          targetLabel: props.targetLabel(),
          proofId: props.proofId?.(),
        })
      }
      onChanged={() => {
        const uid = auth.user()?.uid
        if (uid) {
          void queryClient
            .invalidateQueries({ queryKey: standingApprovalsQueryKey(uid) })
            .catch(() => {})
        }
      }}
      onManage={props.onManage}
    />
  )
}
