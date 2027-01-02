import { removesListItem } from "@/lib/doubleClick"
import { useWaiting } from "@/components/pixel3d/waiting"
import {
  ArrowDown,
  ArrowUp,
  CalendarClock,
  Check,
  ExternalLink,
  Fingerprint,
  ImagePlus,
  Loader2,
  Lock,
  Send,
  ShieldAlert,
  Trash2,
  X,
} from "lucide-solid"
import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  Match,
  Show,
  Switch,
} from "solid-js"
import { getChatCardStatus, setChatCardStatus } from "@/api/recipes"
import { Button } from "@/components/ui/button"
import * as authHooks from "@/hooks/useAuth"
import { msg, T, useT } from "@/i18n"
import { getAPIBaseURL } from "@/lib/apiBase"
import { getErrorStatus } from "@/types/errors"
import { type InstagramLocalStatus } from "@/lib/instagramLocalAuth"
import {
  defaultDesktopInstagramWriteAdapter,
  executeInstagramWriteAction,
  type ExecuteInstagramWriteOptions,
  INSTAGRAM_CAPTION_MAX_LENGTH,
  INSTAGRAM_MAX_CAROUSEL_ITEMS,
  type InstagramSelectedMediaSlide,
  type InstagramWriteAction,
  type InstagramWriteExecutionReceipt,
  type InstagramWriteProposal,
  isSafeInstagramWebUrl,
  resolveInstagramAttachmentArtifactRef,
} from "@/lib/instagramWriteClient"
import { useCardOutcome } from "./cardOutcome"
import {
  createApprovalCollapse,
  DecidedApprovalShell,
} from "./CollapsibleApprovalCard"

const getCurrentTimeMs = () => Date.now()

const ACTION_TITLES: Readonly<Record<InstagramWriteAction, string>> = {
  create_post: msg("Post to Instagram"),
  schedule_post: msg("Schedule Instagram post"),
  cancel_scheduled_post: msg("Cancel scheduled Instagram post"),
}

const ACTION_BUTTON_LABELS: Readonly<Record<InstagramWriteAction, string>> = {
  create_post: msg("Post"),
  schedule_post: msg("Schedule"),
  cancel_scheduled_post: msg("Cancel scheduled post"),
}

const formatSize = (bytes: number): string => {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function toDatetimeLocalValue(iso?: string): string {
  if (!iso) return ""
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ""
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function fromDatetimeLocalValue(localVal: string): string {
  const trimmed = localVal.trim()
  if (!trimmed) return ""
  const d = new Date(trimmed)
  return Number.isNaN(d.getTime()) ? "" : d.toISOString()
}

const DISCONNECTED_STATUS: InstagramLocalStatus = {
  supported: false,
  platform: "unsupported",
  connected: false,
  browserAvailable: false,
  storageBackend: "requires_desktop",
  pendingAuth: false,
  userPresenceSupported: false,
  account: null,
  connectedAt: null,
  policy: {
    requireUserPresence: false,
    writeApprovalMode: "always_ask",
  },
}

type CardState =
  | "pending"
  | "submitting"
  | "completed"
  | "uncertain"
  | "dismissed"
  | "error"

function initialStateForProposalStatus(status: string): CardState {
  switch (status) {
    case "applied":
    case "approved":
    case "sent":
    case "scheduled":
      return "completed"
    case "dismissed":
    case "rejected":
    case "cancelled":
    case "superseded":
      return "dismissed"
    default:
      return "pending"
  }
}

function useOptionalAuthAccess(): {
  readonly getUserId: () => string | undefined
  readonly getAuthToken: () => Promise<string | undefined>
} {
  try {
    const auth = authHooks.useAuth()
    return {
      getUserId: () => auth?.user()?.uid,
      getAuthToken: async () => {
        const currentUser = auth?.user()
        if (currentUser && typeof currentUser.getIdToken === "function") {
          return currentUser.getIdToken()
        }
        return undefined
      },
    }
  } catch {
    return {
      getUserId: () => undefined,
      getAuthToken: async () => undefined,
    }
  }
}

export interface InstagramWriteCardPersistDecision {
  status: "pending" | "applying" | "applied" | "failed" | "dismissed"
  outcome?:
    | "posted"
    | "scheduled"
    | "cancelled"
    | "failed"
    | "unknown"
    | "executing"
  postId?: string
  postUrl?: string
  profileUrl?: string
  scheduledPostId?: string
  scheduledFor?: string
  error?: string
  errorCode?: string
  proposalId?: string
  idempotencyKey?: string
  action?: string
  toolName?: string
  releaseApplying?: boolean
  claimToken?: string
}

export interface InstagramWriteCardPersistResult {
  conflict?: boolean
  claimError?: boolean
  status?: string
  outcome?: string
  conflictCardId?: string
  claimToken?: string
  postId?: string
  postUrl?: string
  profileUrl?: string
  scheduledPostId?: string
}

const STALE_APPLYING_RECOVERY_MS = 10 * 60_000
const DEFAULT_POLL_INTERVAL_MS = 3_000

export type InstagramWriteCardLoadedStatus =
  | "pending"
  | "applying"
  | "applied"
  | "failed"
  | "unknown"
  | "dismissed"
  | {
      status: string
      outcome?: string
      postId?: string
      postUrl?: string
      profileUrl?: string
      scheduledPostId?: string
    }

export interface InstagramWriteCardPersistence {
  loadStatus?: (toolCallId: string) => Promise<InstagramWriteCardLoadedStatus>
  saveStatus?: (
    toolCallId: string,
    decision: InstagramWriteCardPersistDecision
  ) => Promise<void | InstagramWriteCardPersistResult>
}

/**
 * Approval-gated card for device-local Instagram posts (single image or
 * carousel 2-10 images, with caption) and scheduled publishing through Ditto
 * Desktop's dedicated local Chrome session (DITTO-3681).
 */
export const InstagramWriteApprovalCard: Component<{
  proposal: InstagramWriteProposal
  toolCallId?: string
  /** `instagram_native_schedule`; only changes the schedule explainer copy. */
  nativeScheduleEnabled?: boolean
  executeOptions?: ExecuteInstagramWriteOptions
  persistence?: InstagramWriteCardPersistence
  initialMediaSlides?: readonly InstagramSelectedMediaSlide[]
  getAuthToken?: () => Promise<string | undefined>
  apiBaseUrl?: string
  staleApplyingRecoveryMs?: number
  pollIntervalMs?: number
}> = (props) => {
  const t = useT()
  const reportOutcome = useCardOutcome({ repeatable: true })
  const optionalAuth = useOptionalAuthAccess()
  const getUserId = optionalAuth.getUserId
  const resolveAuthToken = () =>
    props.getAuthToken ? props.getAuthToken() : optionalAuth.getAuthToken()

  const spec = () => props.proposal.spec
  const resolvedToolCallId = () =>
    (props.toolCallId ?? spec().toolCallId ?? "").trim()
  const isCancel = () => spec().action === "cancel_scheduled_post"
  const isSchedule = () => spec().action === "schedule_post"
  const nativeScheduleEnabled = () => props.nativeScheduleEnabled === true
  const adapter = () =>
    props.executeOptions?.adapter ?? defaultDesktopInstagramWriteAdapter()

  const [draftCaption, setDraftCaption] = createSignal(spec().caption ?? "")
  const [scheduledForIso, setScheduledForIso] = createSignal(
    spec().scheduledFor ?? ""
  )
  const [scheduleDraft, setScheduleDraft] = createSignal(
    toDatetimeLocalValue(spec().scheduledFor)
  )
  const [mediaSlides, setMediaSlides] = createSignal<
    InstagramSelectedMediaSlide[]
  >([...(props.initialMediaSlides ?? [])])
  const [pickingMedia, setPickingMedia] = createSignal(false)
  const [stagingArtifacts, setStagingArtifacts] = createSignal(false)
  const [stagedProposalId, setStagedProposalId] = createSignal<string | null>(
    null
  )
  const [cardState, setCardState] = createSignal<CardState>(
    initialStateForProposalStatus(props.proposal.status)
  )
  const [pendingServerSync, setPendingServerSync] = createSignal<{
    proposalId: string
    decision: InstagramWriteCardPersistDecision
    outcomeDecision?: "approved" | "failed" | "unknown"
    outcomeTitle: string
  } | null>(null)
  let localExecuting = false
  let applyingObservedSinceMs: number | null = null
  let reconcilingSync = false
  const [errorMsg, setErrorMsg] = createSignal("")
  const [receipt, setReceipt] =
    createSignal<InstagramWriteExecutionReceipt | null>(null)
  const [status, setStatus] =
    createSignal<InstagramLocalStatus>(DISCONNECTED_STATUS)
  const [statusLoaded, setStatusLoaded] = createSignal(false)
  const [settledProposalId, setSettledProposalId] = createSignal<string | null>(
    null
  )

  let lastProposalId = spec().proposalId
  createEffect(
    () => spec().proposalId,
    (id) => {
      if (id !== lastProposalId) {
        lastProposalId = id
        setDraftCaption(spec().caption ?? "")
        setScheduledForIso(spec().scheduledFor ?? "")
        setScheduleDraft(toDatetimeLocalValue(spec().scheduledFor))
        setMediaSlides([...(props.initialMediaSlides ?? [])])
        setStagedProposalId(null)
        setStagingArtifacts(false)
        setCardState(initialStateForProposalStatus(props.proposal.status))
        setSettledProposalId(null)
        setErrorMsg("")
        setReceipt(null)
      }
    }
  )

  const stageProposedArtifacts = async (
    currentProposalId: string,
    activeAdapter: ReturnType<typeof adapter>,
    supported: boolean
  ) => {
    if (
      !supported ||
      isCancel() ||
      !activeAdapter.stageArtifactMedia ||
      (props.initialMediaSlides?.length ?? 0) > 0 ||
      mediaSlides().length > 0 ||
      stagedProposalId() === currentProposalId ||
      stagingArtifacts()
    ) {
      return
    }
    const rawAttachments = spec().mediaAttachments ?? []
    const artifactItems = rawAttachments
      .map((att) => {
        const ref = resolveInstagramAttachmentArtifactRef(att)
        if (!ref) return null
        return {
          agentId: ref.agentId,
          artifactId: ref.artifactId,
          ...(ref.kg ? { kg: ref.kg } : {}),
          ...(att.name ? { name: att.name } : {}),
          ...(att.altText ? { altText: att.altText } : {}),
        }
      })
      .filter((item): item is NonNullable<typeof item> => item !== null)
      .slice(0, INSTAGRAM_MAX_CAROUSEL_ITEMS)

    if (artifactItems.length === 0) {
      return
    }

    setStagingArtifacts(true)
    setErrorMsg("")
    try {
      const bearerToken = await resolveAuthToken()
      if (spec().proposalId !== currentProposalId) return
      if (!bearerToken) {
        setErrorMsg(
          t(msg("Sign in to Ditto to load attached images automatically."))
        )
        return
      }
      const res = await activeAdapter.stageArtifactMedia({
        apiBaseUrl: props.apiBaseUrl ?? getAPIBaseURL(),
        bearerToken,
        items: artifactItems,
      })
      if (spec().proposalId !== currentProposalId) return
      // Record the attempt whether or not it worked, so a failure is not
      // retried (and up to 10 images re-downloaded) on every window focus.
      setStagedProposalId(currentProposalId)
      if (!res.ok) {
        setErrorMsg(
          res.message ||
            t(msg("Could not load attached Ditto images automatically."))
        )
        return
      }
      if (res.files.length > 0) {
        setMediaSlides(
          res.files.slice(0, INSTAGRAM_MAX_CAROUSEL_ITEMS).map((f) => ({
            filePath: f.filePath,
            fileName: f.fileName,
            mimeType: f.mimeType,
            sizeBytes: f.sizeBytes,
            ...(f.altText ? { altText: f.altText } : {}),
          }))
        )
      }
    } catch (err) {
      // Technical detail stays in the console; the card shows fixed copy.
      console.warn("[InstagramWriteApprovalCard] artifact staging failed", err)
      if (spec().proposalId === currentProposalId) {
        setStagedProposalId(currentProposalId)
        setErrorMsg(
          t(msg("Could not load attached Ditto images automatically."))
        )
      }
    } finally {
      if (spec().proposalId === currentProposalId) {
        setStagingArtifacts(false)
      }
    }
  }

  const refreshStatusAndSettlement = async () => {
    setNowMs(getCurrentTimeMs())
    const activeAdapter = adapter()
    const currentProposalId = spec().proposalId
    const currentToolCallId = resolvedToolCallId()

    try {
      let desktopSupported = false
      try {
        const next = await activeAdapter.getStatus()
        if (spec().proposalId === currentProposalId) {
          setStatus(next)
          desktopSupported = next.supported
        }
      } catch {
        if (spec().proposalId === currentProposalId) {
          setStatus(DISCONNECTED_STATUS)
        }
      } finally {
        if (spec().proposalId === currentProposalId) {
          setStatusLoaded(true)
        }
      }

      let ledgerOutcome: string | undefined
      try {
        if (activeAdapter.getProposalStatus) {
          const ledgerRes =
            await activeAdapter.getProposalStatus(currentProposalId)
          if (ledgerRes.ok && spec().proposalId === currentProposalId) {
            ledgerOutcome = ledgerRes.status.outcome
            if (
              ledgerRes.status.outcome === "confirmed" ||
              (ledgerRes.status.outcome === undefined &&
                ledgerRes.status.executed)
            ) {
              const wasPollingApplying = applyingObservedSinceMs !== null
              applyingObservedSinceMs = null
              if (ledgerRes.status.receipt) {
                setReceipt(ledgerRes.status.receipt)
              }
              setCardState("completed")
              if (wasPollingApplying) {
                const r = ledgerRes.status.receipt
                void persistSettledAndReport(
                  {
                    status: "applied",
                    outcome: r
                      ? outcomeForReceipt(r)
                      : isCancel()
                        ? "cancelled"
                        : isSchedule()
                          ? "scheduled"
                          : "posted",
                    ...(r?.postId ? { postId: r.postId } : {}),
                    ...(r?.postUrl ? { postUrl: r.postUrl } : {}),
                    ...(r?.profileUrl ? { profileUrl: r.profileUrl } : {}),
                    ...(r?.scheduledPostId
                      ? { scheduledPostId: r.scheduledPostId }
                      : {}),
                    ...currentBaseMeta(),
                  },
                  "approved",
                  safeOutcomeTitle()
                )
              }
              return
            }
            if (ledgerRes.status.outcome === "in_flight") {
              setCardState("submitting")
              return
            }
            if (ledgerRes.status.outcome === "uncertain") {
              const wasPollingApplying = applyingObservedSinceMs !== null
              applyingObservedSinceMs = null
              setCardState("uncertain")
              if (wasPollingApplying) {
                void persistSettledAndReport(
                  {
                    status: "failed",
                    outcome: "unknown",
                    error: t(
                      msg("Outcome unknown. Check Instagram before retrying.")
                    ),
                    errorCode: "outcome_uncertain",
                    ...currentBaseMeta(),
                  },
                  "unknown",
                  safeOutcomeTitle()
                )
              }
              return
            }
          }
        }
      } catch {
        // Fall through to backend status check.
      }

      if (
        currentToolCallId &&
        (cardState() === "pending" || cardState() === "submitting")
      ) {
        try {
          let loaded: InstagramWriteCardLoadedStatus | null = null
          if (props.persistence?.loadStatus) {
            loaded = await props.persistence.loadStatus(currentToolCallId)
          } else {
            const uid = getUserId()
            if (uid) {
              const res = await getChatCardStatus(uid, currentToolCallId)
              if (res.ok) {
                loaded = {
                  status: res.ok.status,
                  outcome: res.ok.outcome,
                  postId: res.ok.postId,
                  postUrl: res.ok.postUrl,
                  profileUrl: res.ok.profileUrl,
                  scheduledPostId: res.ok.scheduledPostId,
                }
              }
            }
          }
          if (loaded !== null && spec().proposalId === currentProposalId) {
            const loadedObj =
              typeof loaded === "string" ? { status: loaded } : loaded
            if (loadedObj.status === "applied") {
              applyingObservedSinceMs = null
              if (
                loadedObj.postId ||
                loadedObj.postUrl ||
                loadedObj.profileUrl ||
                loadedObj.scheduledPostId
              ) {
                setReceipt({
                  action: spec().action,
                  ...(loadedObj.postId ? { postId: loadedObj.postId } : {}),
                  ...(loadedObj.postUrl ? { postUrl: loadedObj.postUrl } : {}),
                  ...(loadedObj.profileUrl
                    ? { profileUrl: loadedObj.profileUrl }
                    : {}),
                  ...(loadedObj.scheduledPostId
                    ? { scheduledPostId: loadedObj.scheduledPostId }
                    : {}),
                })
              }
              setCardState("completed")
            } else if (
              loadedObj.status === "unknown" ||
              (loadedObj.status === "failed" && loadedObj.outcome === "unknown")
            ) {
              applyingObservedSinceMs = null
              setCardState("uncertain")
            } else if (loadedObj.status === "applying") {
              setCardState("submitting")
              if (!localExecuting) {
                const now = getCurrentTimeMs()
                if (applyingObservedSinceMs === null) {
                  applyingObservedSinceMs = now
                }
                const staleMs =
                  props.staleApplyingRecoveryMs ?? STALE_APPLYING_RECOVERY_MS
                if (now - applyingObservedSinceMs >= staleMs) {
                  let recheckSucceeded = false
                  let recheckOutcome: string | undefined
                  let recheckReceipt: InstagramWriteExecutionReceipt | undefined
                  if (activeAdapter.getProposalStatus) {
                    const recheck = await activeAdapter
                      .getProposalStatus(currentProposalId)
                      .catch(() => null)
                    if (recheck?.ok) {
                      recheckSucceeded = true
                      recheckOutcome = recheck.status.outcome
                      recheckReceipt = recheck.status.receipt
                    }
                  }
                  if (spec().proposalId === currentProposalId) {
                    if (!recheckSucceeded) {
                      applyingObservedSinceMs = now
                    } else if (recheckOutcome === "confirmed") {
                      applyingObservedSinceMs = null
                      if (recheckReceipt) setReceipt(recheckReceipt)
                      setCardState("completed")
                      await persistSettledAndReport(
                        {
                          status: "applied",
                          outcome: recheckReceipt
                            ? outcomeForReceipt(recheckReceipt)
                            : isCancel()
                              ? "cancelled"
                              : isSchedule()
                                ? "scheduled"
                                : "posted",
                          ...(recheckReceipt?.postId
                            ? { postId: recheckReceipt.postId }
                            : {}),
                          ...(recheckReceipt?.postUrl
                            ? { postUrl: recheckReceipt.postUrl }
                            : {}),
                          ...(recheckReceipt?.profileUrl
                            ? { profileUrl: recheckReceipt.profileUrl }
                            : {}),
                          ...(recheckReceipt?.scheduledPostId
                            ? {
                                scheduledPostId: recheckReceipt.scheduledPostId,
                              }
                            : {}),
                          ...currentBaseMeta(),
                        },
                        "approved",
                        safeOutcomeTitle()
                      )
                    } else if (recheckOutcome === "uncertain") {
                      applyingObservedSinceMs = null
                      setCardState("uncertain")
                      await persistSettledAndReport(
                        {
                          status: "failed",
                          outcome: "unknown",
                          error: t(
                            msg(
                              "Outcome unknown. Check Instagram before retrying."
                            )
                          ),
                          errorCode: "outcome_uncertain",
                          ...currentBaseMeta(),
                        },
                        "unknown",
                        safeOutcomeTitle()
                      )
                    } else if (recheckOutcome === "in_flight") {
                      applyingObservedSinceMs = now
                    } else {
                      const rel = await persistCardDecision({
                        status: "pending",
                        releaseApplying: true,
                        ...currentBaseMeta(),
                      })
                      if (spec().proposalId === currentProposalId) {
                        if (!rel.claimError) {
                          if (rel.status === "applied") {
                            applyingObservedSinceMs = null
                            setCardState("completed")
                          } else if (
                            rel.status === "unknown" ||
                            rel.outcome === "unknown"
                          ) {
                            applyingObservedSinceMs = null
                            setCardState("uncertain")
                          } else if (
                            rel.status === "dismissed" ||
                            rel.status === "superseded"
                          ) {
                            applyingObservedSinceMs = null
                            setCardState("dismissed")
                          } else if (rel.status === "applying") {
                            applyingObservedSinceMs = now
                          } else {
                            applyingObservedSinceMs = null
                            setCardState("pending")
                          }
                        } else {
                          applyingObservedSinceMs = now
                        }
                      }
                    }
                  }
                }
              }
            } else if (
              loadedObj.status === "dismissed" ||
              loadedObj.status === "superseded"
            ) {
              applyingObservedSinceMs = null
              setCardState("dismissed")
            } else if (
              cardState() === "submitting" &&
              ledgerOutcome !== "in_flight" &&
              (loadedObj.status === "pending" ||
                (loadedObj.status === "failed" &&
                  loadedObj.outcome !== "unknown"))
            ) {
              applyingObservedSinceMs = null
              setCardState("pending")
            } else {
              applyingObservedSinceMs = null
            }
          }
        } catch {
          // Best-effort; Desktop ledger still guards execution.
        }
      }

      if (
        spec().proposalId === currentProposalId &&
        cardState() === "pending"
      ) {
        await stageProposedArtifacts(
          currentProposalId,
          activeAdapter,
          desktopSupported
        )
      }
    } finally {
      if (spec().proposalId === currentProposalId) {
        setSettledProposalId(currentProposalId)
      }
    }
  }

  createEffect(
    () => [props.executeOptions?.adapter ?? null, spec().proposalId] as const,
    () => {
      let active = true
      void refreshStatusAndSettlement()
      const onFocus = () => {
        if (active) {
          void flushPendingServerSync()
          void refreshStatusAndSettlement()
        }
      }
      let clockTimer: number | undefined
      if (typeof window !== "undefined") {
        window.addEventListener("focus", onFocus)
        clockTimer = window.setInterval(() => {
          if (active) setNowMs(getCurrentTimeMs())
        }, 30_000)
      }
      return () => {
        active = false
        if (typeof window !== "undefined") {
          window.removeEventListener("focus", onFocus)
          if (clockTimer !== undefined) window.clearInterval(clockTimer)
        }
      }
    }
  )

  createEffect(
    () => [cardState(), spec().proposalId] as const,
    ([state]) => {
      if (state !== "submitting" || typeof window === "undefined") return
      const timer = window.setInterval(() => {
        void refreshStatusAndSettlement()
      }, props.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS)
      return () => window.clearInterval(timer)
    }
  )

  createEffect(
    () => [pendingServerSync(), spec().proposalId] as const,
    ([pending, id]) => {
      if (
        !pending ||
        pending.proposalId !== id ||
        typeof window === "undefined"
      )
        return
      let attempts = 0
      let timer: number | undefined
      let cancelled = false
      const scheduleRetry = () => {
        if (cancelled || attempts >= 8) return
        const delay = Math.min(
          60_000,
          (props.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS) * 2 ** attempts
        )
        timer = window.setTimeout(() => {
          attempts += 1
          void flushPendingServerSync().finally(() => {
            if (!cancelled && pendingServerSync() === pending) {
              scheduleRetry()
            }
          })
        }, delay)
      }
      scheduleRetry()
      return () => {
        cancelled = true
        if (timer !== undefined) window.clearTimeout(timer)
      }
    }
  )

  const currentBaseMeta = () => ({
    proposalId: spec().proposalId,
    ...(spec().idempotencyKey ? { idempotencyKey: spec().idempotencyKey } : {}),
    action: spec().action,
    toolName: spec().toolName,
  })

  const outcomeForReceipt = (
    r: InstagramWriteExecutionReceipt
  ): "posted" | "scheduled" | "cancelled" => {
    if (isCancel()) return "cancelled"
    if (isSchedule() && !r.publishedNow) return "scheduled"
    return "posted"
  }

  const persistCardDecision = async (
    decision: InstagramWriteCardPersistDecision
  ): Promise<InstagramWriteCardPersistResult> => {
    const currentToolCallId = resolvedToolCallId()
    if (!currentToolCallId) return {}
    try {
      if (props.persistence?.saveStatus) {
        const res = await props.persistence.saveStatus(
          currentToolCallId,
          decision
        )
        return res ?? {}
      }
      const uid = getUserId()
      if (!uid) return {}
      const res = await setChatCardStatus(uid, currentToolCallId, {
        status: decision.status,
        kind: "instagram_write_proposal",
        ...(decision.outcome ? { outcome: decision.outcome } : {}),
        ...(decision.postId ? { postId: decision.postId } : {}),
        ...(decision.postUrl ? { postUrl: decision.postUrl } : {}),
        ...(decision.profileUrl ? { profileUrl: decision.profileUrl } : {}),
        ...(decision.scheduledPostId
          ? { scheduledPostId: decision.scheduledPostId }
          : {}),
        ...(decision.scheduledFor
          ? { scheduledFor: decision.scheduledFor }
          : {}),
        ...(decision.error ? { error: decision.error } : {}),
        ...(decision.errorCode ? { errorCode: decision.errorCode } : {}),
        ...(decision.proposalId ? { proposalId: decision.proposalId } : {}),
        ...(decision.idempotencyKey
          ? { idempotencyKey: decision.idempotencyKey }
          : {}),
        ...(decision.action ? { action: decision.action } : {}),
        ...(decision.toolName ? { toolName: decision.toolName } : {}),
        ...(decision.releaseApplying ? { releaseApplying: true } : {}),
        ...(decision.claimToken ? { claimToken: decision.claimToken } : {}),
      })
      if (res.err) {
        if (getErrorStatus(res.err) === 409) {
          const current = await getChatCardStatus(uid, currentToolCallId).catch(
            () => null
          )
          if (current?.ok) {
            return {
              conflict: true,
              status: current.ok.status,
              outcome: current.ok.outcome,
              conflictCardId: current.ok.conflictCardId,
              postId: current.ok.postId,
              postUrl: current.ok.postUrl,
              profileUrl: current.ok.profileUrl,
              scheduledPostId: current.ok.scheduledPostId,
            }
          }
          return { conflict: true }
        }
        return { claimError: true }
      }
      return {
        status: res.ok.status,
        outcome: res.ok.outcome,
        conflictCardId: res.ok.conflictCardId,
        claimToken: res.ok.claimToken,
        postId: res.ok.postId,
        postUrl: res.ok.postUrl,
        profileUrl: res.ok.profileUrl,
        scheduledPostId: res.ok.scheduledPostId,
      }
    } catch {
      // Best-effort; Desktop ledger already guards executed proposals locally.
      return { claimError: true }
    }
  }

  const persistSettledAndReport = async (
    decision: InstagramWriteCardPersistDecision,
    outcomeDecision: "approved" | "failed" | "unknown",
    outcomeTitle: string
  ): Promise<void> => {
    const res = await persistCardDecision(decision)
    if (res.claimError) {
      setPendingServerSync({
        proposalId: spec().proposalId,
        decision,
        outcomeDecision,
        outcomeTitle,
      })
      return
    }
    setPendingServerSync(null)
    reportOutcome(outcomeDecision, outcomeTitle)
  }

  const flushPendingServerSync = async (): Promise<void> => {
    const pending = pendingServerSync()
    if (!pending || pending.proposalId !== spec().proposalId || reconcilingSync)
      return
    reconcilingSync = true
    try {
      const res = await persistCardDecision(pending.decision)
      if (!res.claimError && pendingServerSync() === pending) {
        setPendingServerSync(null)
        if (pending.outcomeDecision) {
          reportOutcome(pending.outcomeDecision, pending.outcomeTitle)
        }
      }
    } finally {
      reconcilingSync = false
    }
  }

  const maxLength = createMemo(
    () => spec().maxCaptionLength ?? INSTAGRAM_CAPTION_MAX_LENGTH
  )
  const currentLength = createMemo(() => Array.from(draftCaption()).length)
  const isOverLimit = createMemo(
    () => !isCancel() && currentLength() > maxLength()
  )
  const isConnected = createMemo(() => status().supported && status().connected)
  const hasReadyMedia = createMemo(() => {
    if (isCancel()) return true
    const minSlides = spec().postKind === "carousel" ? 2 : 1
    return (
      mediaSlides().length >= minSlides &&
      mediaSlides().length <= INSTAGRAM_MAX_CAROUSEL_ITEMS
    )
  })
  const [nowMs, setNowMs] = createSignal(0)
  const isCarousel = createMemo(() => mediaSlides().length >= 2)
  const hasValidSchedule = createMemo(() => {
    if (!isSchedule()) return true
    const ms = Date.parse(scheduledForIso())
    return Number.isFinite(ms) && ms > nowMs() + 60_000
  })

  const canApprove = createMemo(
    () =>
      props.proposal.status === "awaiting_confirmation" &&
      settledProposalId() === spec().proposalId &&
      cardState() !== "submitting" &&
      cardState() !== "completed" &&
      cardState() !== "uncertain" &&
      cardState() !== "dismissed" &&
      isConnected() &&
      !stagingArtifacts() &&
      hasReadyMedia() &&
      hasValidSchedule() &&
      !isOverLimit()
  )

  const handlePickMedia = async () => {
    const activeAdapter = adapter()
    if (!activeAdapter.pickMediaFiles) return
    setPickingMedia(true)
    setErrorMsg("")
    try {
      const res = await activeAdapter.pickMediaFiles()
      if (!res.ok) {
        setErrorMsg(
          res.message || t(msg("Could not open image picker on this computer."))
        )
        return
      }
      if (res.files.length > 0) {
        setMediaSlides((prev) => {
          const combined = [
            ...prev,
            ...res.files.map((f) => ({
              filePath: f.filePath,
              fileName: f.fileName,
              mimeType: f.mimeType,
              sizeBytes: f.sizeBytes,
            })),
          ]
          return combined.slice(0, INSTAGRAM_MAX_CAROUSEL_ITEMS)
        })
      }
    } finally {
      setPickingMedia(false)
    }
  }

  const moveSlide = (index: number, delta: -1 | 1) => {
    setMediaSlides((prev) => {
      const target = index + delta
      if (target < 0 || target >= prev.length) return prev
      const copy = [...prev]
      const [item] = copy.splice(index, 1)
      copy.splice(target, 0, item)
      return copy
    })
  }

  const removeSlide = (index: number) => {
    setMediaSlides((prev) => prev.filter((_, i) => i !== index))
  }

  const safeOutcomeTitle = () => t(ACTION_TITLES[spec().action])

  const onApprove = async () => {
    if (!canApprove()) return
    localExecuting = true
    setCardState("submitting")
    setErrorMsg("")
    const baseMeta = currentBaseMeta()
    try {
      const claim = await persistCardDecision({
        status: "applying",
        outcome: "executing",
        ...baseMeta,
      })
      if (claim.claimError) {
        setCardState("error")
        setErrorMsg(
          t(
            msg(
              "Could not reserve this approval on the server. Try again in a moment."
            )
          )
        )
        return
      }
      if (claim.conflict || (claim.status && claim.status !== "applying")) {
        if (claim.status === "applied") {
          if (
            claim.postId ||
            claim.postUrl ||
            claim.profileUrl ||
            claim.scheduledPostId
          ) {
            setReceipt({
              action: spec().action,
              ...(claim.postId ? { postId: claim.postId } : {}),
              ...(claim.postUrl ? { postUrl: claim.postUrl } : {}),
              ...(claim.profileUrl ? { profileUrl: claim.profileUrl } : {}),
              ...(claim.scheduledPostId
                ? { scheduledPostId: claim.scheduledPostId }
                : {}),
            })
          }
          setCardState("completed")
          return
        }
        if (claim.status === "unknown" || claim.outcome === "unknown") {
          setCardState("uncertain")
          return
        }
        if (claim.status === "dismissed" || claim.status === "superseded") {
          setCardState("dismissed")
          return
        }
        if (
          !claim.conflictCardId &&
          (claim.status === "pending" ||
            (claim.status === "failed" && claim.outcome !== "unknown"))
        ) {
          setCardState("pending")
          return
        }
        setCardState("error")
        setErrorMsg(
          t(msg("An approval for this Instagram post is already executing."))
        )
        return
      }
      const releaseMeta = claim.claimToken
        ? { ...baseMeta, claimToken: claim.claimToken }
        : baseMeta
      try {
        const result = await executeInstagramWriteAction(
          props.proposal,
          {
            approvedByUserClick: true,
            editedCaption: spec().editable ? draftCaption() : undefined,
            editedScheduledFor: isSchedule() ? scheduledForIso() : undefined,
            editedTimezone: spec().timezone,
            mediaSlides: mediaSlides(),
          },
          props.executeOptions
        )
        setReceipt(result)
        setCardState("completed")
        await persistSettledAndReport(
          {
            status: "applied",
            outcome: outcomeForReceipt(result),
            ...(result.postId ? { postId: result.postId } : {}),
            ...(result.postUrl ? { postUrl: result.postUrl } : {}),
            ...(result.profileUrl ? { profileUrl: result.profileUrl } : {}),
            ...(result.scheduledPostId
              ? { scheduledPostId: result.scheduledPostId }
              : {}),
            ...(result.scheduledFor
              ? { scheduledFor: result.scheduledFor }
              : {}),
            ...baseMeta,
          },
          "approved",
          safeOutcomeTitle()
        )
      } catch (err) {
        const code =
          err && typeof err === "object" && "code" in err
            ? String((err as { code?: unknown }).code)
            : ""
        const exactMessage =
          err instanceof Error
            ? err.message
            : t(msg("Failed to complete Instagram action"))

        if (code === "duplicate_in_flight") {
          await persistCardDecision({
            status: "pending",
            releaseApplying: true,
            ...releaseMeta,
          })
          setCardState("error")
          setErrorMsg(exactMessage)
          return
        }

        const activeAdapter = adapter()
        let ledgerOutcome: string | undefined
        let ledgerReceipt: InstagramWriteExecutionReceipt | undefined
        if (
          code !== "approval_required" &&
          code !== "user_presence_denied" &&
          activeAdapter.getProposalStatus
        ) {
          const check = await activeAdapter
            .getProposalStatus(spec().proposalId)
            .catch(() => null)
          if (check?.ok) {
            ledgerOutcome = check.status.outcome
            ledgerReceipt = check.status.receipt
          }
        }

        if (code === "outcome_uncertain" || ledgerOutcome === "uncertain") {
          setCardState("uncertain")
          await persistSettledAndReport(
            {
              status: "failed",
              outcome: "unknown",
              error: exactMessage,
              errorCode: "outcome_uncertain",
              ...baseMeta,
            },
            "unknown",
            safeOutcomeTitle()
          )
          return
        }
        if (ledgerOutcome === "confirmed" && code !== "already_executed") {
          if (ledgerReceipt) setReceipt(ledgerReceipt)
          setCardState("completed")
          await persistSettledAndReport(
            {
              status: "applied",
              outcome: ledgerReceipt
                ? outcomeForReceipt(ledgerReceipt)
                : isCancel()
                  ? "cancelled"
                  : isSchedule()
                    ? "scheduled"
                    : "posted",
              ...(ledgerReceipt?.postId
                ? { postId: ledgerReceipt.postId }
                : {}),
              ...(ledgerReceipt?.postUrl
                ? { postUrl: ledgerReceipt.postUrl }
                : {}),
              ...(ledgerReceipt?.profileUrl
                ? { profileUrl: ledgerReceipt.profileUrl }
                : {}),
              ...(ledgerReceipt?.scheduledPostId
                ? { scheduledPostId: ledgerReceipt.scheduledPostId }
                : {}),
              ...baseMeta,
            },
            "approved",
            safeOutcomeTitle()
          )
          return
        }
        if (code === "already_executed") {
          if (ledgerOutcome === "in_flight") {
            await persistCardDecision({
              status: "pending",
              releaseApplying: true,
              ...releaseMeta,
            })
            setCardState("error")
            setErrorMsg(exactMessage)
            return
          }
          if (
            isCancel() &&
            (exactMessage === "This Instagram post was already published." ||
              exactMessage ===
                "Instagram is holding this post. Cancel it from your scheduled content in the Instagram app." ||
              exactMessage ===
                "This scheduled Instagram post is currently publishing; wait for it to finish before cancelling.")
          ) {
            setCardState("error")
            setErrorMsg(exactMessage)
            await persistSettledAndReport(
              {
                status: "failed",
                outcome: "failed",
                error: exactMessage,
                errorCode: code || "already_executed",
                ...baseMeta,
              },
              "failed",
              safeOutcomeTitle()
            )
            return
          }
          if (
            isCancel() &&
            exactMessage === "Scheduled post is already cancelled."
          ) {
            setReceipt({ action: "cancel_scheduled_post", cancelled: true })
            setCardState("completed")
            await persistSettledAndReport(
              {
                status: "applied",
                outcome: "cancelled",
                ...baseMeta,
              },
              "approved",
              safeOutcomeTitle()
            )
            return
          }
          if (ledgerOutcome === "confirmed" || ledgerReceipt) {
            if (ledgerReceipt) setReceipt(ledgerReceipt)
            setCardState("completed")
            await persistSettledAndReport(
              {
                status: "applied",
                outcome: ledgerReceipt
                  ? outcomeForReceipt(ledgerReceipt)
                  : isCancel()
                    ? "cancelled"
                    : isSchedule()
                      ? "scheduled"
                      : "posted",
                ...(ledgerReceipt?.postId
                  ? { postId: ledgerReceipt.postId }
                  : {}),
                ...(ledgerReceipt?.postUrl
                  ? { postUrl: ledgerReceipt.postUrl }
                  : {}),
                ...(ledgerReceipt?.profileUrl
                  ? { profileUrl: ledgerReceipt.profileUrl }
                  : {}),
                ...(ledgerReceipt?.scheduledPostId
                  ? { scheduledPostId: ledgerReceipt.scheduledPostId }
                  : {}),
                ...baseMeta,
              },
              "approved",
              safeOutcomeTitle()
            )
            return
          }
          setCardState("uncertain")
          await persistSettledAndReport(
            {
              status: "failed",
              outcome: "unknown",
              error: exactMessage,
              errorCode: "outcome_uncertain",
              ...baseMeta,
            },
            "unknown",
            safeOutcomeTitle()
          )
          return
        }
        if (code === "approval_required" || code === "user_presence_denied") {
          await persistCardDecision({
            status: "pending",
            releaseApplying: true,
            ...releaseMeta,
          })
          setCardState("error")
          setErrorMsg(exactMessage)
          return
        }
        if (
          code === "not_connected" ||
          code === "session_expired" ||
          code === "stopped"
        ) {
          void refreshStatusAndSettlement()
        }
        setCardState("error")
        setErrorMsg(exactMessage)
        await persistSettledAndReport(
          {
            status: "failed",
            outcome: "failed",
            error: exactMessage,
            errorCode: code || "failed",
            ...baseMeta,
          },
          "failed",
          safeOutcomeTitle()
        )
      }
    } finally {
      localExecuting = false
    }
  }

  const onDismiss = async () => {
    const res = await persistCardDecision({
      status: "dismissed",
      outcome: "cancelled",
      proposalId: spec().proposalId,
      ...(spec().idempotencyKey
        ? { idempotencyKey: spec().idempotencyKey }
        : {}),
      action: spec().action,
      toolName: spec().toolName,
    })
    if (res.claimError) {
      setCardState("error")
      setErrorMsg(
        t(msg("Could not record the dismissal. Try again in a moment."))
      )
      return
    }
    if (
      res.conflict ||
      res.status === "applied" ||
      res.status === "applying" ||
      res.status === "unknown" ||
      res.outcome === "unknown"
    ) {
      await refreshStatusAndSettlement()
      return
    }
    setCardState("dismissed")
    reportOutcome("dismissed", safeOutcomeTitle())
  }

  useWaiting(() => cardState() === "pending")
  const canCollapse = createMemo(
    () =>
      cardState() === "completed" ||
      cardState() === "uncertain" ||
      cardState() === "dismissed"
  )
  const collapse = createApprovalCollapse(
    canCollapse,
    () => `instagram-write:${spec().proposalId}`
  )

  const activeAccountHandle = createMemo(() => {
    const acct = status().account
    if (acct?.username) return `@${acct.username.replace(/^@/, "")}`
    return spec().targetAccount
  })

  const safeReceiptUrl = createMemo(() => {
    const url = receipt()?.postUrl ?? receipt()?.profileUrl
    return isSafeInstagramWebUrl(url) ? url : undefined
  })

  const decidedView = () => (
    <DecidedApprovalShell
      expanded={collapse.expanded}
      onToggle={collapse.toggle}
      icon={
        <Show
          when={cardState() === "completed"}
          fallback={
            <Show
              when={cardState() === "uncertain"}
              fallback={
                <X size={16} class="text-muted-foreground" aria-hidden="true" />
              }
            >
              <ShieldAlert
                size={16}
                class="text-amber-600 dark:text-amber-400"
                aria-hidden="true"
              />
            </Show>
          }
        >
          <Check size={16} class="text-muted-foreground" aria-hidden="true" />
        </Show>
      }
      title={safeOutcomeTitle()}
      outcome={
        <Show
          when={cardState() === "completed"}
          fallback={
            <Show
              when={cardState() === "uncertain"}
              fallback={<T>Cancelled — nothing was posted to Instagram</T>}
            >
              <span data-testid="instagram-write-uncertain-outcome">
                <T>Outcome unknown — check Instagram before retrying</T>
              </span>
            </Show>
          }
        >
          <Show
            when={isSchedule()}
            fallback={
              <Show
                when={isCancel()}
                fallback={
                  <T>Published to Instagram from Ditto Desktop Chrome</T>
                }
              >
                <T>Scheduled Instagram post cancelled</T>
              </Show>
            }
          >
            <Switch
              fallback={
                <T>Scheduled on Ditto Desktop for local Instagram publishing</T>
              }
            >
              <Match when={receipt()?.publishedNow === true}>
                <span data-testid="instagram-write-published-now">
                  <T>
                    Instagram published this right away instead of scheduling it
                  </T>
                </span>
              </Match>
              <Match when={receipt()?.heldBy === "instagram"}>
                <span data-testid="instagram-write-held-by-instagram">
                  <T>
                    Scheduled on Instagram. It publishes even if this computer
                    is off.
                  </T>
                </span>
              </Match>
            </Switch>
          </Show>
        </Show>
      }
    >
      <Show when={cardState() === "completed" && safeReceiptUrl()}>
        <a
          href={safeReceiptUrl()}
          target="_blank"
          rel="noopener noreferrer"
          class="inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:underline"
        >
          <ExternalLink size={12} aria-hidden="true" />
          <T>Open on Instagram</T>
        </a>
      </Show>
      <Show when={cardState() === "uncertain"}>
        <a
          href="https://www.instagram.com/"
          target="_blank"
          rel="noopener noreferrer"
          class="inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:underline"
        >
          <ExternalLink size={12} aria-hidden="true" />
          <T>Check on Instagram</T>
        </a>
      </Show>
    </DecidedApprovalShell>
  )

  return (
    <Show when={!collapse.collapsible()} fallback={decidedView()}>
      <div
        class="not-prose my-2 w-full min-w-0 max-w-full overflow-hidden rounded-lg border border-border bg-card p-4"
        data-testid="instagram-write-approval-card"
      >
        <div class="flex min-w-0 items-start gap-3">
          <Show
            when={isSchedule()}
            fallback={
              <Send
                size={18}
                class="mt-0.5 shrink-0 text-muted-foreground"
                aria-hidden="true"
              />
            }
          >
            <CalendarClock
              size={18}
              class="mt-0.5 shrink-0 text-muted-foreground"
              aria-hidden="true"
            />
          </Show>
          <div class="min-w-0 flex-1 space-y-3">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="min-w-0">
                <p class="text-sm font-medium text-foreground">
                  {t(ACTION_TITLES[spec().action])}
                </p>
                <p class="text-xs text-muted-foreground">
                  <Show when={activeAccountHandle()}>
                    <span>{activeAccountHandle()} · </span>
                  </Show>
                  <T>
                    Runs in Ditto Desktop Chrome · Credentials stay in local
                    profile
                  </T>
                </p>
              </div>
              <div class="flex flex-wrap items-center gap-1.5">
                <Show when={!isCancel()}>
                  <span
                    class="inline-flex items-center gap-1 rounded-full border border-border bg-muted/50 px-2 py-0.5 text-[11px] text-muted-foreground"
                    data-testid="instagram-post-kind-badge"
                  >
                    {isCarousel()
                      ? t(msg("Carousel ({{count}} images)"), {
                          count: mediaSlides().length,
                        })
                      : t(msg("Single image"))}
                  </span>
                </Show>
                <Show when={status().policy.requireUserPresence}>
                  <span class="inline-flex items-center gap-1 rounded-full border border-border bg-muted/50 px-2 py-0.5 text-[11px] text-muted-foreground">
                    <Fingerprint size={11} aria-hidden="true" />
                    <T>Touch ID</T>
                  </span>
                </Show>
                <span class="inline-flex items-center gap-1 rounded-full border border-border bg-muted/50 px-2 py-0.5 text-[11px] text-muted-foreground">
                  <Lock size={11} aria-hidden="true" />
                  <Show
                    when={
                      status().policy.writeApprovalMode === "allow_autonomous"
                    }
                    fallback={<T>Approval required</T>}
                  >
                    <T>Autonomous mode enabled</T>
                  </Show>
                </span>
              </div>
            </div>

            <Show when={isCancel()}>
              <div class="rounded-md border border-border/70 bg-muted/30 px-3 py-2 text-xs">
                <p class="font-medium text-foreground">
                  {t(msg("Scheduled post ID: {{id}}"), {
                    id: spec().scheduledPostId ?? "",
                  })}
                </p>
                <Show when={spec().captionPreview}>
                  <p class="mt-1 text-muted-foreground">
                    {spec().captionPreview}
                  </p>
                </Show>
              </div>
            </Show>

            <Show when={!isCancel()}>
              {/* Media slide selector (1 image = single, 2-10 = carousel) */}
              <div class="space-y-2 rounded-md border border-border/70 bg-muted/20 p-3 text-xs">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <span class="font-medium text-foreground">
                    <T>Images (1 for post, 2–10 for carousel)</T>
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    class="h-7 gap-1.5 text-xs"
                    disabled={
                      pickingMedia() ||
                      cardState() === "submitting" ||
                      !status().supported ||
                      mediaSlides().length >= INSTAGRAM_MAX_CAROUSEL_ITEMS
                    }
                    onClick={() => void handlePickMedia()}
                    data-testid="instagram-pick-media-btn"
                  >
                    <ImagePlus size={13} aria-hidden="true" />
                    <T>Add images</T>
                  </Button>
                </div>

                <Show when={stagingArtifacts()}>
                  <p
                    class="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground"
                    data-testid="instagram-staging-media-hint"
                  >
                    <Loader2 size={12} class="animate-spin" />
                    <T>Preparing attached Ditto images...</T>
                  </p>
                </Show>

                <Show
                  when={
                    !stagingArtifacts() &&
                    (spec().mediaAttachments?.length ?? 0) > 0 &&
                    mediaSlides().length === 0
                  }
                >
                  <p class="text-[11px] text-amber-700 dark:text-amber-300">
                    <T>
                      Select the local image files on this computer to attach
                      for Instagram upload:
                    </T>{" "}
                    {spec()
                      .mediaAttachments!.map((m) => m.name)
                      .join(", ")}
                  </p>
                </Show>

                <Show
                  when={mediaSlides().length > 0}
                  fallback={
                    <p
                      class="text-muted-foreground"
                      data-testid="instagram-media-required-hint"
                    >
                      <T>
                        Attach at least 1 JPG, PNG, or WebP image (up to 10 for
                        a carousel) before posting or scheduling.
                      </T>
                    </p>
                  }
                >
                  <ul class="space-y-1.5" data-testid="instagram-slides-list">
                    <For each={mediaSlides()}>
                      {(slide, idx) => (
                        <li class="flex items-center justify-between gap-2 rounded border border-border/70 bg-background px-2.5 py-1.5">
                          <div class="min-w-0 flex-1 truncate">
                            <span class="mr-1.5 font-medium text-muted-foreground">
                              {idx() + 1}.
                            </span>
                            <span class="font-medium text-foreground">
                              {slide.fileName ||
                                slide.filePath.split(/[\\/]/).pop() ||
                                slide.filePath}
                            </span>
                            <Show
                              when={
                                typeof slide.sizeBytes === "number" &&
                                Number.isFinite(slide.sizeBytes) &&
                                slide.sizeBytes > 0
                              }
                            >
                              <span class="ml-1.5 text-muted-foreground">
                                ({formatSize(slide.sizeBytes)})
                              </span>
                            </Show>
                          </div>
                          <div class="flex shrink-0 items-center gap-1">
                            <Show when={mediaSlides().length > 1}>
                              <button
                                type="button"
                                class="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40"
                                aria-label={t(msg("Move slide up"))}
                                disabled={idx() === 0}
                                onClick={() => moveSlide(idx(), -1)}
                              >
                                <ArrowUp size={12} />
                              </button>
                              <button
                                type="button"
                                class="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40"
                                aria-label={t(msg("Move slide down"))}
                                disabled={idx() === mediaSlides().length - 1}
                                onClick={() => moveSlide(idx(), 1)}
                              >
                                <ArrowDown size={12} />
                              </button>
                            </Show>
                            <button
                              ref={removesListItem}
                              type="button"
                              class="rounded p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                              aria-label={t(msg("Remove image"))}
                              onClick={() => removeSlide(idx())}
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        </li>
                      )}
                    </For>
                  </ul>
                </Show>
              </div>

              {/* Schedule time picker */}
              <Show when={isSchedule()}>
                <div class="space-y-1 text-xs">
                  <label
                    class="font-medium text-foreground"
                    for={`ig-sched-${spec().proposalId}`}
                  >
                    <T>Publish time</T>
                  </label>
                  <input
                    id={`ig-sched-${spec().proposalId}`}
                    data-testid="instagram-schedule-time-input"
                    type="datetime-local"
                    class="w-full rounded-md border border-input bg-background px-3 py-1.5 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                    value={scheduleDraft()}
                    disabled={cardState() === "submitting"}
                    onInput={(e) => {
                      setNowMs(getCurrentTimeMs())
                      const raw = e.currentTarget.value
                      setScheduleDraft(raw)
                      setScheduledForIso(fromDatetimeLocalValue(raw))
                    }}
                  />
                  <Show when={!hasValidSchedule()}>
                    <p class="text-[11px] text-destructive">
                      <T>Choose a future time at least 1 minute from now.</T>
                    </p>
                  </Show>
                  <p class="text-[11px] text-muted-foreground">
                    <Show
                      when={nativeScheduleEnabled()}
                      fallback={
                        <T>
                          Scheduled posts stay on this computer only. Ditto
                          Desktop must remain running and signed in at publish
                          time.
                        </T>
                      }
                    >
                      <T>
                        Ditto asks Instagram to hold the post. If your account
                        can't schedule, it stays on this computer, and Ditto
                        Desktop must be running at publish time.
                      </T>
                    </Show>
                  </p>
                </div>
              </Show>

              {/* Caption editor */}
              <div class="space-y-1">
                <label class="sr-only" for={`ig-caption-${spec().proposalId}`}>
                  <T>Instagram caption</T>
                </label>
                <textarea
                  id={`ig-caption-${spec().proposalId}`}
                  data-testid="instagram-write-caption-textarea"
                  aria-label={t(msg("Instagram caption"))}
                  class="min-h-24 w-full resize-y rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-60"
                  value={draftCaption()}
                  readonly={!spec().editable}
                  disabled={cardState() === "submitting"}
                  onInput={(e) => {
                    if (spec().editable) {
                      setDraftCaption(e.currentTarget.value)
                    }
                  }}
                />
                <div class="flex items-center justify-between text-xs">
                  <span class="text-muted-foreground">
                    <Show when={spec().location}>
                      <T>Location:</T> {spec().location}
                    </Show>
                  </span>
                  <span
                    data-testid="instagram-write-char-count"
                    class={
                      isOverLimit()
                        ? "font-medium text-destructive"
                        : "text-muted-foreground"
                    }
                  >
                    {currentLength()} / {maxLength()}
                  </span>
                </div>
              </div>
            </Show>

            <Show when={statusLoaded() && !isConnected()}>
              <div
                class="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200"
                data-testid="instagram-not-connected-banner"
              >
                <Show
                  when={status().supported}
                  fallback={
                    <T>
                      Open Ditto Desktop on your computer to post or schedule on
                      Instagram through your local Chrome session.
                    </T>
                  }
                >
                  <T>
                    Connect Instagram in Ditto Desktop Settings → Apps first so
                    you can sign in to instagram.com inside Ditto&apos;s Chrome
                    profile.
                  </T>
                </Show>
              </div>
            </Show>

            <Show when={errorMsg()}>
              <div
                class="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
                role="alert"
                data-testid="instagram-write-error"
              >
                {errorMsg()}
              </div>
            </Show>

            <div class="flex flex-wrap items-center justify-end gap-2 pt-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={cardState() === "submitting"}
                onClick={() => void onDismiss()}
                data-testid="instagram-write-cancel-btn"
              >
                <T>Cancel</T>
              </Button>
              <Button
                type="button"
                variant="default"
                size="sm"
                class="gap-1.5"
                disabled={!canApprove()}
                onClick={() => void onApprove()}
                data-testid="instagram-write-approve-btn"
              >
                <Show when={cardState() === "submitting"}>
                  <Loader2 size={14} class="animate-spin" />
                </Show>
                {t(ACTION_BUTTON_LABELS[spec().action])}
              </Button>
            </div>
          </div>
        </div>
      </div>
    </Show>
  )
}
