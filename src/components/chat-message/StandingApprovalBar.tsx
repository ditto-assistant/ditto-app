import { useQueryClient } from "@tanstack/solid-query"
import { Check, Loader2, ShieldCheck } from "lucide-solid"
import {
  type Accessor,
  type Component,
  createEffect,
  createSignal,
  Show,
} from "solid-js"
import {
  revokeStandingApproval,
  type StandingApprovalGrant,
  standingApprovalsQueryKey,
  type StandingApprovalStatus,
} from "@/api/standingApprovals"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/useAuth"
import { requestSettings } from "@/hooks/useHomeScreen"
import { msg, T, useT } from "@/i18n"
import type { Result } from "@/types/common"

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
  const auth = useAuth()
  const queryClient = useQueryClient()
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
      const current = localOverride()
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

  const isActive = () => Boolean(activeGrantId())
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
    const uid = auth.user()?.uid
    if (uid) {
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
        class="mt-3 rounded-md border border-border bg-muted/30 px-3 py-2.5 text-xs"
        data-standing-approval-bar
      >
        <Show
          when={isActive()}
          fallback={
            <div class="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div class="min-w-0 space-y-0.5">
                <p class="font-medium text-foreground">{promptTitle()}</p>
                <p class="text-muted-foreground">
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
          <div class="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div class="flex min-w-0 items-start gap-1.5 text-foreground">
              <Check
                size={14}
                class="mt-0.5 shrink-0 text-primary"
                aria-hidden="true"
              />
              <div class="min-w-0">
                <p class="font-medium">{activeTitle()}</p>
                <p class="text-muted-foreground">
                  <T>
                    Matching future actions will run without an approval card.
                  </T>
                </p>
              </div>
            </div>
            <div class="flex shrink-0 items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                class="min-h-9 sm:min-h-8"
                disabled={busy() !== null}
                onClick={() => void handleRevoke()}
                data-standing-revoke-button
              >
                <Show when={busy() === "revoke"} fallback={<T>Revoke</T>}>
                  <Loader2 size={14} class="animate-spin" aria-hidden="true" />{" "}
                  <T>Revoking…</T>
                </Show>
              </Button>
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
