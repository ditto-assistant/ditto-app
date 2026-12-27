import { useQuery, useQueryClient } from "@tanstack/solid-query"
import { Check, Loader2, ShieldAlert, ShieldCheck } from "lucide-solid"
import {
  type Accessor,
  type Component,
  createEffect,
  createMemo,
  createSignal,
  flush,
  For,
  Show,
  untrack,
} from "solid-js"
import { FLAG_MULTI_LEVEL_ALWAYS_APPROVE } from "@/api/features"
import {
  filterFiniteStandingTtls,
  formatStandingExpiry,
  formatStandingTargetLabel,
  grantProposalStandingApproval,
  type GrantToolStandingOptions,
  isOpaqueRawTargetId,
  listStandingApprovals,
  parseStandingTtl,
  type ProposalStandingKind,
  proposalStandingToolKey,
  revokeStandingApproval,
  type StandingApprovalGrant,
  standingApprovalsQueryKey,
  type StandingApprovalStatus,
  type StandingScopeOption,
} from "@/api/standingApprovals"
import { Button } from "@/components/ui/button"
import * as graphHooks from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { useCachedFeature } from "@/hooks/useFeatures"
import { requestSettings } from "@/hooks/useHomeScreen"
import { msg, T, useT } from "@/i18n"
import { queryData } from "@/lib/queryData"
import { withCachedQueryData } from "@/lib/untrackedQueryData"
import { cn } from "@/lib/utils"
import type { Result } from "@/types/common"
import { useDecidedApprovalShell } from "./CollapsibleApprovalCard"

function tryUseMultiLevelFeature(): Accessor<boolean> {
  try {
    return useCachedFeature(FLAG_MULTI_LEVEL_ALWAYS_APPROVE)
  } catch {
    return () => false
  }
}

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
 *
 * On a collapsed card it is one slim line. A narrow, low-impact scope can be
 * granted from that line; anything that needs a choice or a warning first
 * opens the card instead.
 */
export const StandingApprovalBar: Component<{
  standing: Accessor<StandingApprovalStatus | undefined>
  onGrant: (
    options?: GrantToolStandingOptions
  ) => Promise<Result<StandingApprovalGrant>>
  onChanged?: () => void
  onManage?: () => void
}> = (props) => {
  const t = useT()
  const auth = tryUseAuth()
  const queryClient = tryUseQueryClient()
  const multiLevelFlag = tryUseMultiLevelFeature()
  const shell = useDecidedApprovalShell()
  const compact = () => Boolean(shell?.collapsed())
  let barRef: HTMLDivElement | undefined
  const [busy, setBusy] = createSignal<"grant" | "revoke" | null>(null)
  const [error, setError] = createSignal("")
  const [localOverride, setLocalOverride] = createSignal<
    | {
        grantId: string | null
        scopeSummary?: string | null
        expiresAt?: string | null
        targetLabel?: string | null
        baseline: StandingApprovalStatus | undefined
      }
    | undefined
  >(undefined)
  const [justRevoked, setJustRevoked] = createSignal(false)
  const [selectedKey, setSelectedKey] = createSignal<string>("")
  const [selectedTtl, setSelectedTtl] = createSignal<string>("24h")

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

  const multiLevelActive = () =>
    Boolean(multiLevelFlag() && props.standing()?.multiLevelEnabled)

  const unlockedOptions = createMemo<StandingScopeOption[]>(() => {
    if (!multiLevelActive()) return []
    return (props.standing()?.options ?? []).filter(
      (opt) => !opt.locked && opt.level !== "once" && Boolean(opt.key)
    )
  })

  createEffect(
    () => unlockedOptions(),
    (opts) => {
      if (opts.length === 0) return
      const current = untrack(selectedKey)
      if (!opts.some((o) => o.key === current)) {
        const rec = opts.find((o) => o.recommended) ?? opts[0]
        setSelectedKey(rec?.key ?? "")
        if (rec?.defaultTtl && rec.defaultTtl !== "always") {
          setSelectedTtl(rec.defaultTtl)
        }
      }
    }
  )

  const allowedToolTtls = createMemo<string[]>(() =>
    filterFiniteStandingTtls(props.standing()?.allowedTtls)
  )

  const effectiveToolTtl = createMemo<string>(() => {
    const allowed = allowedToolTtls()
    const current = selectedTtl().trim()
    if (
      current &&
      current.toLowerCase() !== "always" &&
      allowed.includes(current)
    ) {
      return current
    }
    return allowed[0] ?? "24h"
  })

  const formatLocalizedTtl = (ttl: string): string => {
    const parsed = parseStandingTtl(ttl)
    if (parsed.kind === "always") return t(msg("until revoked"))
    if (parsed.kind === "hours") {
      return parsed.count === 1
        ? t(msg("1 hour"))
        : t(msg("{{count}} hours"), { count: parsed.count })
    }
    if (parsed.kind === "days") {
      return parsed.count === 1
        ? t(msg("1 day"))
        : t(msg("{{count}} days"), { count: parsed.count })
    }
    return parsed.raw
  }

  const selectedOption = createMemo<StandingScopeOption | undefined>(() => {
    const opts = unlockedOptions()
    if (opts.length === 0) return undefined
    return opts.find((o) => o.key === selectedKey()) ?? opts[0]
  })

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

  // Multi-level ladders exclude by category. Outside them the server excludes
  // only with a reason to show: a chat app's sending permission decides the
  // send, so no Always allow is offered (DITTO-3839). An active grant keeps
  // its own UI, so it can still be revoked while the permission pauses it.
  const isExcluded = () => {
    const s = props.standing()
    return Boolean(
      s?.excluded &&
      !isActive() &&
      (multiLevelActive() || s.excludedReason?.trim())
    )
  }

  const isVisible = () => {
    const s = props.standing()
    // The notice that an action can't be always approved offers nothing to do,
    // so it waits inside the card.
    if (compact() && isExcluded()) return false
    return Boolean(s && (s.eligible || s.active || isActive() || isExcluded()))
  }

  const actionLabel = () => props.standing()?.actionLabel?.trim() || ""
  const targetLabel = () => {
    const s = props.standing()
    const override = localOverride()
    const raw =
      override && s === override.baseline && override.targetLabel !== undefined
        ? override.targetLabel
        : s?.targetLabel
    if (!raw?.trim()) return ""
    return formatStandingTargetLabel({
      targetKind: s?.targetKind,
      targetLabel: raw,
      appName: s?.appName,
    })
  }
  const activeScopeSummary = () => {
    const s = props.standing()
    const override = localOverride()
    const raw =
      override && s === override.baseline && override.scopeSummary !== undefined
        ? override.scopeSummary
        : s?.scopeSummary
    const trimmed = raw?.trim() || ""
    return trimmed && !isOpaqueRawTargetId(trimmed) ? trimmed : ""
  }
  const activeExpiresAt = () => {
    const s = props.standing()
    const override = localOverride()
    if (
      override &&
      s === override.baseline &&
      override.expiresAt !== undefined
    ) {
      return override.expiresAt
    }
    return s?.expiresAt ?? null
  }
  const isHighImpact = () =>
    Boolean(props.standing()?.destructive || props.standing()?.outbound)

  const needsReview = () =>
    isHighImpact() || (multiLevelActive() && unlockedOptions().length > 0)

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

  const activeSubtitle = () => {
    const summary = activeScopeSummary()
    const exp = activeExpiresAt()
    if (summary) {
      return t(
        msg(
          "Matching future actions ({{summary}}) will run without an approval card."
        ),
        { summary }
      )
    }
    if (exp) {
      return t(
        msg(
          "Matching future actions will run without an approval card ({{expiry}})."
        ),
        { expiry: formatStandingExpiry(exp) }
      )
    }
    return t(
      msg(
        "Matching future actions will run without an approval card, until revoked."
      )
    )
  }

  const selectedPreviewLine = () => {
    const opt = selectedOption()
    if (!opt) return ""
    const action =
      opt.actionLabel?.trim() || actionLabel() || t(msg("This action"))
    if (opt.level === "tool") {
      const durationLabel = formatLocalizedTtl(effectiveToolTtl())
      return t(
        msg(
          "Auto-approves {{action}} for all targets, for {{duration}}, then expires."
        ),
        { action, duration: durationLabel }
      )
    }
    if (opt.level === "category") {
      const cat = opt.categoryLabel?.trim() || t(msg("matching actions"))
      const agent = props.standing()?.agentLabel?.trim() || t(msg("this agent"))
      return t(
        msg("Auto-approves all {{category}} for {{agent}}, until revoked."),
        { category: cat, agent }
      )
    }
    const target = formatStandingTargetLabel({
      targetKind: opt.targetKind,
      targetLabel: opt.targetLabel,
      appName: opt.appName ?? props.standing()?.appName,
      actionKey: opt.actionKey,
    })
    return t(msg("Auto-approves {{action}} for {{target}}, until revoked."), {
      action,
      target,
    })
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
      const opt = selectedOption()
      if (multiLevelActive() && opt?.key) {
        const ttl =
          opt.requiresTtl || opt.level === "tool"
            ? effectiveToolTtl()
            : "always"
        res = await props.onGrant({ scopeKey: opt.key, ttl })
      } else {
        res = await props.onGrant()
      }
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
    setLocalOverride({
      grantId: res.ok.id,
      scopeSummary: res.ok.scopeSummary ?? null,
      expiresAt: res.ok.expiresAt ?? null,
      targetLabel: res.ok.targetLabel ?? null,
      baseline: props.standing(),
    })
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

  const handleCompactApprove = () => {
    if (!needsReview()) {
      void handleGrant()
      return
    }
    shell?.expand()
    flush()
    barRef
      ?.querySelector<HTMLButtonElement>("[data-standing-approve-button]")
      ?.focus()
  }

  const handleManage = () => {
    if (props.onManage) {
      props.onManage()
      return
    }
    requestSettings("approvals")
  }

  const compactRow = () => (
    <div
      class="flex min-w-0 items-center justify-between gap-2"
      data-standing-compact
    >
      <span
        class="min-w-0 text-muted-foreground [overflow-wrap:anywhere]"
        aria-live="polite"
      >
        {isActive() ? activeTitle() : promptTitle()}
      </span>
      <Show
        when={isActive()}
        fallback={
          <Button
            size="sm"
            variant="outline"
            class="min-h-9 shrink-0 text-xs sm:h-7 sm:min-h-7"
            disabled={busy() !== null}
            onClick={handleCompactApprove}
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
              <Loader2 size={14} class="animate-spin" aria-hidden="true" />{" "}
              <T>Saving…</T>
            </Show>
          </Button>
        }
      >
        <Show when={activeGrantId()}>
          <Button
            size="sm"
            variant="ghost"
            class="min-h-9 shrink-0 text-xs sm:h-7 sm:min-h-7"
            disabled={busy() !== null}
            onClick={() => void handleRevoke()}
            data-standing-revoke-button
          >
            <Show when={busy() === "revoke"} fallback={<T>Revoke</T>}>
              <Loader2 size={14} class="animate-spin" aria-hidden="true" />{" "}
              <T>Revoking…</T>
            </Show>
          </Button>
        </Show>
      </Show>
    </div>
  )

  return (
    <Show when={isVisible()}>
      <div
        ref={(el) => (barRef = el)}
        class={cn(
          "w-full min-w-0 max-w-full text-xs",
          !compact() &&
            "mt-3 rounded-md border border-border bg-muted/30 px-3 py-2.5"
        )}
        data-standing-approval-bar
      >
        <Show when={!compact()} fallback={compactRow()}>
          <Show
            when={!isExcluded()}
            fallback={
              <div
                class="flex items-start gap-1.5 text-muted-foreground"
                data-standing-excluded-notice
              >
                <ShieldAlert
                  size={14}
                  class="mt-0.5 shrink-0"
                  aria-hidden="true"
                />
                <p class="min-w-0 [overflow-wrap:anywhere]">
                  {props.standing()?.excludedReason?.trim() ||
                    t(msg("This action always requires a tap."))}
                </p>
              </div>
            }
          >
            <Show
              when={isActive()}
              fallback={
                <Show
                  when={multiLevelActive() && unlockedOptions().length > 0}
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
                                Matching future actions will run without asking,
                                until revoked in Settings.
                              </T>
                            }
                          >
                            <T>
                              Future matching actions will run automatically
                              without a new approval card, until revoked. Other
                              targets will still ask.
                            </T>
                          </Show>
                        </p>
                        <Show when={justRevoked()}>
                          <p class="text-muted-foreground" role="status">
                            <T>
                              Standing approval revoked. Future matching actions
                              will ask for approval again.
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
                  <div class="space-y-2.5" data-standing-multilevel-picker>
                    <p class="font-medium text-foreground">
                      <T>Choose an always-approve rule</T>
                    </p>
                    <div
                      class="flex flex-col gap-1.5"
                      role="radiogroup"
                      aria-label={t(msg("Always approve scope"))}
                    >
                      <For each={unlockedOptions()}>
                        {(opt, index) => {
                          const isSelected = () =>
                            selectedOption()?.key === opt.key
                          const handleRadioKeyDown = (e: KeyboardEvent) => {
                            const opts = unlockedOptions()
                            if (opts.length <= 1) return
                            let nextIdx: number | null = null
                            switch (e.key) {
                              case "ArrowDown":
                              case "ArrowRight":
                                nextIdx = (index() + 1) % opts.length
                                break
                              case "ArrowUp":
                              case "ArrowLeft":
                                nextIdx =
                                  (index() - 1 + opts.length) % opts.length
                                break
                              case "Home":
                                nextIdx = 0
                                break
                              case "End":
                                nextIdx = opts.length - 1
                                break
                              default:
                                return
                            }
                            e.preventDefault()
                            const nextOpt = opts[nextIdx]
                            if (!nextOpt?.key) return
                            setSelectedKey(nextOpt.key)
                            const group = (
                              e.currentTarget as HTMLElement
                            ).closest('[role="radiogroup"]')
                            const radios =
                              group?.querySelectorAll<HTMLButtonElement>(
                                '[role="radio"]'
                              )
                            radios?.[nextIdx]?.focus()
                          }
                          return (
                            <button
                              type="button"
                              role="radio"
                              aria-checked={isSelected() ? "true" : "false"}
                              tabindex={isSelected() ? 0 : -1}
                              data-standing-option-level={opt.level}
                              class={`flex w-full items-start gap-2 rounded-md border px-2.5 py-2 text-left transition-colors ${
                                isSelected()
                                  ? "border-primary bg-primary/5 text-foreground"
                                  : "border-border bg-background/60 text-muted-foreground hover:text-foreground"
                              }`}
                              onClick={() => setSelectedKey(opt.key ?? "")}
                              onKeyDown={handleRadioKeyDown}
                            >
                              <span class="min-w-0 flex-1 space-y-0.5">
                                <span class="block font-medium text-foreground [overflow-wrap:anywhere]">
                                  {opt.label}
                                </span>
                                <Show when={opt.description}>
                                  {(desc) => (
                                    <span class="block text-[11px] text-muted-foreground [overflow-wrap:anywhere]">
                                      {desc()}
                                    </span>
                                  )}
                                </Show>
                              </span>
                            </button>
                          )
                        }}
                      </For>
                    </div>

                    <Show
                      when={
                        selectedOption()?.requiresTtl ||
                        selectedOption()?.level === "tool"
                      }
                    >
                      <div
                        class="flex flex-wrap items-center gap-1.5"
                        data-standing-ttl-picker
                      >
                        <span class="text-muted-foreground">
                          <T>Duration:</T>
                        </span>
                        <For each={allowedToolTtls()}>
                          {(ttlOpt) => (
                            <button
                              type="button"
                              data-standing-ttl-option={ttlOpt}
                              aria-pressed={
                                effectiveToolTtl() === ttlOpt ? "true" : "false"
                              }
                              class={`rounded-md border px-2 py-1 text-[11px] font-medium ${
                                effectiveToolTtl() === ttlOpt
                                  ? "border-primary bg-primary/10 text-foreground"
                                  : "border-border text-muted-foreground hover:text-foreground"
                              }`}
                              onClick={() => setSelectedTtl(ttlOpt)}
                            >
                              {formatLocalizedTtl(ttlOpt)}
                            </button>
                          )}
                        </For>
                      </div>
                    </Show>

                    <div class="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                      <p
                        class="min-w-0 text-muted-foreground [overflow-wrap:anywhere]"
                        data-standing-scope-preview
                      >
                        {selectedPreviewLine()}
                      </p>
                      <Button
                        size="sm"
                        variant="outline"
                        class="min-h-9 shrink-0 sm:min-h-8"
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
                </Show>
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
                    <p
                      class="text-muted-foreground [overflow-wrap:anywhere]"
                      data-standing-active-summary
                    >
                      {activeSubtitle()}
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
          </Show>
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

  const grantsQueryKey = () => standingApprovalsQueryKey(auth.user()?.uid)
  const rawGrantsQuery = useQuery(() => ({
    queryKey: grantsQueryKey(),
    enabled: Boolean(auth.user()?.uid && props.eligible() && toolKey()),
    staleTime: 30_000,
    queryFn: async () => {
      const res = await listStandingApprovals()
      if (res.err) throw res.err
      return res.ok
    },
  }))
  const grantsQuery = withCachedQueryData(rawGrantsQuery, grantsQueryKey)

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
