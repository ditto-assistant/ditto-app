import { useWaiting } from "@/components/pixel3d/waiting"
import { FLAG_LOCAL_COMPUTERS } from "@/api/features"
import { useFeature } from "@/hooks/useFeatures"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { DESKTOP_MEDIA_QUERY } from "@/lib/shell"
import { dockedBrowserOpen, openDockedBrowser } from "@/lib/dockedBrowserState"
import {
  Check,
  ExternalLink,
  Fingerprint,
  Loader2,
  Lock,
  MessageSquare,
  Paperclip,
  Quote,
  Repeat2,
  Send,
  ShieldAlert,
  X,
} from "lucide-solid"
import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  Show,
} from "solid-js"
import { getChatCardStatus, setChatCardStatus } from "@/api/recipes"
import { Button } from "@/components/ui/button"
import * as authHooks from "@/hooks/useAuth"
import { msg, T, useT } from "@/i18n"
import { getErrorStatus } from "@/types/errors"
import { formatXAccountLabel, type XLocalStatus } from "@/lib/xLocalAuth"
import {
  countDmRecipientIdentifiers,
  countXWeightedLength,
  defaultDesktopXWriteAdapter,
  executeXWriteAction,
  type ExecuteXWriteOptions,
  isSafeXWebUrl,
  X_DM_MAX_LENGTH,
  X_LONG_POST_LIMIT,
  X_STANDARD_POST_LIMIT,
  type XWriteAction,
  type XWriteExecutionReceipt,
  type XWriteProposal,
} from "@/lib/xWriteClient"
import { useCardOutcome } from "./cardOutcome"
import {
  createApprovalCollapse,
  DecidedApprovalShell,
} from "./CollapsibleApprovalCard"
import { isRecoverableXReplyError } from "./xWriteApprovalCardProtocol"

const ACTION_TITLES: Readonly<Record<XWriteAction, string>> = {
  create_post: msg("Post to X"),
  reply_post: msg("Reply on X"),
  repost: msg("Repost on X"),
  quote_post: msg("Quote post on X"),
  send_dm: msg("Send X DM"),
}

const ACTION_BUTTON_LABELS: Readonly<Record<XWriteAction, string>> = {
  create_post: msg("Post"),
  reply_post: msg("Reply"),
  repost: msg("Repost"),
  quote_post: msg("Quote post"),
  send_dm: msg("Send DM"),
}

const formatSize = (bytes: number): string => {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

const XActionIcon: Component<{ action: XWriteAction }> = (props) => {
  switch (props.action) {
    case "repost":
      return <Repeat2 size={18} class="mt-0.5 shrink-0 text-muted-foreground" />
    case "quote_post":
      return <Quote size={18} class="mt-0.5 shrink-0 text-muted-foreground" />
    case "send_dm":
      return (
        <MessageSquare
          size={18}
          class="mt-0.5 shrink-0 text-muted-foreground"
        />
      )
    default:
      return <Send size={18} class="mt-0.5 shrink-0 text-muted-foreground" />
  }
}

const DISCONNECTED_STATUS: XLocalStatus = {
  supported: false,
  platform: "unsupported",
  connected: false,
  vaultAvailable: false,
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
  | "sent"
  | "uncertain"
  | "dismissed"
  | "error"

function initialStateForProposalStatus(status: string): CardState {
  switch (status) {
    case "applied":
    case "approved":
    case "sent":
      return "sent"
    case "dismissed":
    case "rejected":
    case "cancelled":
    case "superseded":
      return "dismissed"
    default:
      return "pending"
  }
}

function useOptionalUserId(): () => string | undefined {
  try {
    const auth = authHooks.useAuth()
    return () => auth?.user()?.uid
  } catch {
    return () => undefined
  }
}

export interface XWriteCardPersistDecision {
  status: "pending" | "applying" | "applied" | "failed" | "dismissed"
  outcome?: "posted" | "cancelled" | "failed" | "unknown" | "executing"
  postId?: string
  postUrl?: string
  targetPostId?: string
  error?: string
  errorCode?: string
  proposalId?: string
  idempotencyKey?: string
  action?: string
  toolName?: string
  releaseApplying?: boolean
  claimToken?: string
}

export interface XWriteCardPersistResult {
  conflict?: boolean
  claimError?: boolean
  status?: string
  outcome?: string
  conflictCardId?: string
  claimToken?: string
  postId?: string
  postUrl?: string
}

const STALE_APPLYING_RECOVERY_MS = 10 * 60_000
const DEFAULT_POLL_INTERVAL_MS = 3_000

export type XWriteCardLoadedStatus =
  | "pending"
  | "applying"
  | "applied"
  | "failed"
  | "unknown"
  | "dismissed"
  | {
      status: string
      outcome?: string
      error?: string
      errorCode?: string
      postId?: string
      postUrl?: string
    }

export interface XWriteCardPersistence {
  loadStatus?: (toolCallId: string) => Promise<XWriteCardLoadedStatus>
  saveStatus?: (
    toolCallId: string,
    decision: XWriteCardPersistDecision
  ) => Promise<void | XWriteCardPersistResult>
}

/**
 * Approval-gated card for device-local X writes (create post, reply, repost,
 * quote post, send DM) backed by Ditto Desktop's keychain-sealed `x.com`
 * session (`XLocalAuthManager` + `XWriteService`).
 *
 * Security invariants:
 * - Never auto-posts on render: execution occurs only when the user clicks the
 *   approval button, and under `always_ask` Electron main process displays a
 *   native confirmation dialog with the resolved target and exact text.
 * - Raw session cookies stay inside Electron main process and never cross IPC
 *   or touch Ditto cloud.
 * - Settled decisions persist durably in both Electron main process (keyed by
 *   `proposalId`) and backend `chat_card_sources` (keyed by `toolCallId`), so
 *   remounts and reloads never re-arm an already-sent action.
 */
export const XWriteApprovalCard: Component<{
  proposal: XWriteProposal
  toolCallId?: string
  executeOptions?: ExecuteXWriteOptions
  persistence?: XWriteCardPersistence
  staleApplyingRecoveryMs?: number
  pollIntervalMs?: number
}> = (props) => {
  const t = useT()
  const reportOutcome = useCardOutcome({ repeatable: true })
  const getUserId = useOptionalUserId()

  const spec = () => props.proposal.spec
  const resolvedToolCallId = () =>
    (props.toolCallId ?? spec().toolCallId ?? "").trim()
  const isDM = () => spec().action === "send_dm"
  const isRepost = () => spec().action === "repost"
  const adapter = () =>
    props.executeOptions?.adapter ?? defaultDesktopXWriteAdapter()

  // Draft text & PIN live in volatile reactive state only (never web storage).
  const [draftText, setDraftText] = createSignal(spec().text ?? "")
  const [localPin, setLocalPin] = createSignal("")
  const [pinPrompted, setPinPrompted] = createSignal(false)
  const [browserReplySupported, setBrowserReplySupported] = createSignal(false)
  const [encryptedDmSupported, setEncryptedDmSupported] = createSignal(false)
  const [cardState, setCardState] = createSignal<CardState>(
    initialStateForProposalStatus(props.proposal.status)
  )
  const [errorMsg, setErrorMsg] = createSignal("")
  const [receipt, setReceipt] = createSignal<XWriteExecutionReceipt | null>(
    null
  )
  const [status, setStatus] = createSignal<XLocalStatus>(DISCONNECTED_STATUS)
  const [chosenSender, setChosenSender] = createSignal<string>()
  const senders = createMemo(() => {
    const current = status()
    return (
      current.accounts ??
      (current.account ? [{ ...current.account, policy: current.policy }] : [])
    )
  })
  const sender = createMemo(() => {
    const chosen = chosenSender()
    if (chosen) return senders().find((item) => item.id === chosen)
    const target = spec().targetAccount?.replace(/^@/, "").toLowerCase()
    return senders().find((item) =>
      target
        ? item.username.replace(/^@/, "").toLowerCase() === target
        : item.id === status().account?.id
    )
  })
  const senderPolicy = () => sender()?.policy ?? status().policy
  const [statusLoaded, setStatusLoaded] = createSignal(false)
  const [settledProposalId, setSettledProposalId] = createSignal<string | null>(
    null
  )
  const [pendingServerSync, setPendingServerSync] = createSignal<{
    proposalId: string
    decision: XWriteCardPersistDecision
    outcomeDecision?: "approved" | "failed" | "unknown"
    outcomeTitle: string
  } | null>(null)
  let localExecuting = false
  let applyingObservedSinceMs: number | null = null
  let reconcilingSync = false

  let lastProposalId = spec().proposalId
  // Solid 2 createEffect(compute, effect) tracks proposalId changes cleanly.
  createEffect(
    () => spec().proposalId,
    (id) => {
      if (id !== lastProposalId) {
        lastProposalId = id
        setChosenSender(undefined)
        applyingObservedSinceMs = null
        setPendingServerSync(null)
        setDraftText(spec().text ?? "")
        setLocalPin("")
        setPinPrompted(false)
        setCardState(initialStateForProposalStatus(props.proposal.status))
        setSettledProposalId(null)
        setErrorMsg("")
        setReceipt(null)
      }
    }
  )

  const refreshStatusAndSettlement = async () => {
    const activeAdapter = adapter()
    const currentProposalId = spec().proposalId
    const currentToolCallId = resolvedToolCallId()

    try {
      try {
        const next = await activeAdapter.getStatus()
        if (spec().proposalId === currentProposalId) {
          setStatus(next)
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

      // Check Desktop capabilities (whether local encrypted DM executor exists).
      try {
        if (activeAdapter.getCapabilities) {
          const capRes = await activeAdapter.getCapabilities()
          if (capRes.ok && spec().proposalId === currentProposalId) {
            setBrowserReplySupported(
              capRes.capabilities.browserReplySupported === true
            )
            setEncryptedDmSupported(capRes.capabilities.encryptedDmSupported)
          }
        }
      } catch {
        if (spec().proposalId === currentProposalId) {
          setBrowserReplySupported(false)
          setEncryptedDmSupported(false)
        }
      }

      // Check main-process durable proposal ledger first (authoritative on device).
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
              setCardState("sent")
              if (wasPollingApplying) {
                const r = ledgerRes.status.receipt
                void persistSettledAndReport(
                  {
                    status: "applied",
                    outcome: "posted",
                    ...(r?.postId ? { postId: r.postId } : {}),
                    ...(!isDM() && r?.postUrl ? { postUrl: r.postUrl } : {}),
                    ...(r?.targetPostId
                      ? { targetPostId: r.targetPostId }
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
                      msg("Outcome unknown. Check X directly before retrying.")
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
        // Best-effort; fall through to backend status check.
      }

      // Check backend persisted chat-card decision so reloads & second surfaces
      // never re-arm an already-applied, dismissed, or superseded card.
      if (
        currentToolCallId &&
        (cardState() === "pending" || cardState() === "submitting")
      ) {
        try {
          let loaded: XWriteCardLoadedStatus
          if (props.persistence?.loadStatus) {
            loaded = await props.persistence.loadStatus(currentToolCallId)
          } else {
            const uid = getUserId()
            if (!uid) return
            const res = await getChatCardStatus(uid, currentToolCallId)
            if (!res.ok) return
            loaded = {
              status: res.ok.status,
              outcome: res.ok.outcome,
              error: res.ok.error,
              errorCode: res.ok.errorCode,
              postId: res.ok.postId,
              postUrl: res.ok.postUrl,
            }
          }
          const loadedObj =
            typeof loaded === "string" ? { status: loaded } : loaded
          if (spec().proposalId === currentProposalId) {
            if (loadedObj.status === "applied") {
              applyingObservedSinceMs = null
              if (loadedObj.postId || loadedObj.postUrl) {
                setReceipt({
                  action: spec().action,
                  ...(loadedObj.postId ? { postId: loadedObj.postId } : {}),
                  ...(loadedObj.postUrl ? { postUrl: loadedObj.postUrl } : {}),
                })
              }
              setCardState("sent")
            } else if (
              loadedObj.status === "unknown" ||
              (loadedObj.status === "failed" && loadedObj.outcome === "unknown")
            ) {
              applyingObservedSinceMs = null
              setCardState("uncertain")
            } else if (
              loadedObj.status === "failed" &&
              loadedObj.outcome === "failed" &&
              spec().action === "reply_post" &&
              loadedObj.errorCode === "x_api_error" &&
              isRecoverableXReplyError(loadedObj.error) &&
              !localExecuting
            ) {
              applyingObservedSinceMs = null
              setCardState("error")
              setErrorMsg(loadedObj.error)
            } else if (loadedObj.status === "applying") {
              setCardState("submitting")
              if (!localExecuting) {
                const now = Date.now()
                if (applyingObservedSinceMs === null) {
                  applyingObservedSinceMs = now
                }
                const staleMs =
                  props.staleApplyingRecoveryMs ?? STALE_APPLYING_RECOVERY_MS
                if (now - applyingObservedSinceMs >= staleMs) {
                  let recheckSucceeded = false
                  let recheckOutcome: string | undefined
                  let recheckReceipt: XWriteExecutionReceipt | undefined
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
                      setCardState("sent")
                      await persistSettledAndReport(
                        {
                          status: "applied",
                          outcome: "posted",
                          ...(recheckReceipt?.postId
                            ? { postId: recheckReceipt.postId }
                            : {}),
                          ...(!isDM() && recheckReceipt?.postUrl
                            ? { postUrl: recheckReceipt.postUrl }
                            : {}),
                          ...(recheckReceipt?.targetPostId
                            ? { targetPostId: recheckReceipt.targetPostId }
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
                              "Outcome unknown. Check X directly before retrying."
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
                            setCardState("sent")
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
          // Best-effort; main-process ledger still guards execution.
        }
      }
    } finally {
      if (spec().proposalId === currentProposalId) {
        setSettledProposalId(currentProposalId)
      }
    }
  }

  // Solid 2 createEffect(compute, effect): effect returns cleanup directly.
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
      if (typeof window !== "undefined") {
        window.addEventListener("focus", onFocus)
      }
      return () => {
        active = false
        if (typeof window !== "undefined") {
          window.removeEventListener("focus", onFocus)
        }
        setLocalPin("")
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
    ...(spec().targetPostId ? { targetPostId: spec().targetPostId } : {}),
  })

  const persistCardDecision = async (
    decision: XWriteCardPersistDecision
  ): Promise<XWriteCardPersistResult> => {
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
        kind: "x_write_proposal",
        ...(decision.outcome ? { outcome: decision.outcome } : {}),
        ...(decision.postId ? { postId: decision.postId } : {}),
        ...(decision.postUrl ? { postUrl: decision.postUrl } : {}),
        ...(decision.targetPostId
          ? { targetPostId: decision.targetPostId }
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
      }
    } catch {
      // Best-effort; Desktop ledger already guards executed proposals locally.
      return { claimError: true }
    }
  }

  const persistSettledAndReport = async (
    decision: XWriteCardPersistDecision,
    outcomeDecision: "approved" | "failed" | "unknown" | undefined,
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
    if (outcomeDecision) {
      reportOutcome(outcomeDecision, outcomeTitle)
    }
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

  const maxLength = createMemo(() => {
    if (isDM()) return spec().maxLength ?? X_DM_MAX_LENGTH
    return spec().maxLength ?? X_STANDARD_POST_LIMIT
  })

  const currentLength = createMemo(() => {
    const text = draftText()
    return isDM() ? Array.from(text).length : countXWeightedLength(text)
  })

  // `maxLength` is X's standard limit. A post above it goes out as an X Premium
  // long post, so the card says so instead of leaving the button disabled.
  const isLongPost = createMemo(
    () => !isDM() && !isRepost() && currentLength() > maxLength()
  )
  const isOverLimit = createMemo(
    () =>
      !isRepost() &&
      currentLength() > (isDM() ? maxLength() : X_LONG_POST_LIMIT)
  )
  const isEmptyText = createMemo(
    () => !isRepost() && draftText().trim().length === 0
  )
  const isConnected = createMemo(() => status().supported && status().connected)
  const dmRecipientCount = createMemo(() =>
    isDM() ? countDmRecipientIdentifiers(spec()) : 1
  )
  const hasAmbiguousDmRecipient = createMemo(
    () => isDM() && dmRecipientCount() !== 1
  )
  const hasUnuploadedMedia = createMemo(
    () => (spec().mediaAttachments?.length ?? 0) > 0
  )
  const isEncryptedDmUnsupported = createMemo(
    () => isDM() && Boolean(spec().encryptedDm) && !encryptedDmSupported()
  )
  const needsPinInput = createMemo(
    () =>
      isDM() &&
      encryptedDmSupported() &&
      (Boolean(spec().encryptedDm) || pinPrompted())
  )
  const pinValid = createMemo(
    () => !needsPinInput() || /^[0-9]{4,16}$/.test(localPin().trim())
  )

  const canPrepare = createMemo(
    () =>
      settledProposalId() === spec().proposalId &&
      cardState() !== "submitting" &&
      cardState() !== "sent" &&
      cardState() !== "uncertain" &&
      cardState() !== "dismissed" &&
      isConnected() &&
      Boolean(sender()) &&
      !hasAmbiguousDmRecipient() &&
      !hasUnuploadedMedia() &&
      !isEncryptedDmUnsupported() &&
      !isOverLimit() &&
      !isEmptyText() &&
      pinValid()
  )

  const canApprove = createMemo(
    () => props.proposal.status === "awaiting_confirmation" && canPrepare()
  )
  const replyIntent = createMemo(() => {
    const target = spec().targetPostId
    if (
      cardState() !== "error" ||
      !isRecoverableXReplyError(errorMsg()) ||
      spec().action !== "reply_post" ||
      !target ||
      !/^[1-9][0-9]{0,19}$/.test(target) ||
      spec().mediaAttachments?.length ||
      !canPrepare()
    )
      return undefined
    const url = new URL("https://x.com/intent/post")
    url.searchParams.set("in_reply_to", target)
    url.searchParams.set("text", draftText())
    return url.href
  })

  const localComputers = useFeature(FLAG_LOCAL_COMPUTERS)
  const wide = useMediaQuery(DESKTOP_MEDIA_QUERY)
  const [browserFailed, setBrowserFailed] = createSignal(false)
  const openComposer = async () => {
    const url = replyIntent()
    const browser = window.dittoDesktop?.localBrowser
    if (!url || !browser) return
    setBrowserFailed(false)
    try {
      if (dockedBrowserOpen()) {
        if ((await browser.dockNewTab?.(url))?.ok) return
      } else {
        const dock = await browser.dockStatus?.()
        if (dock?.ok && dock.value.dockEnabled && url === replyIntent()) {
          openDockedBrowser(url)
          return
        }
      }
    } catch {
      // The external link remains available if the local browser is unavailable.
    }
    setBrowserFailed(true)
  }
  const dmRecipientDisplay = createMemo(() => {
    if (spec().recipientHandle) return spec().recipientHandle!
    if (spec().recipientUserId) return `User ID ${spec().recipientUserId}`
    if (spec().dmConversationId)
      return `Conversation ${spec().dmConversationId}`
    return ""
  })

  const safeTargetPostUrl = createMemo(() => {
    const url = spec().targetPostUrl
    return isSafeXWebUrl(url) ? url : undefined
  })

  const safeReceiptPostUrl = createMemo(() => {
    const url = receipt()?.postUrl
    return isSafeXWebUrl(url) ? url : undefined
  })

  const safeOutcomeTitle = () => {
    const actionLabel = t(ACTION_TITLES[spec().action])
    if (isDM() && dmRecipientDisplay()) {
      return `${actionLabel} (${dmRecipientDisplay()})`
    }
    return actionLabel
  }

  const onApprove = async () => {
    if (!canApprove()) return
    const senderAccountId = sender()?.id
    if (!senderAccountId) return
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
        setLocalPin("")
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
        setLocalPin("")
        if (claim.status === "applied") {
          if (claim.postId || claim.postUrl) {
            setReceipt({
              action: spec().action,
              ...(claim.postId ? { postId: claim.postId } : {}),
              ...(claim.postUrl ? { postUrl: claim.postUrl } : {}),
            })
          }
          setCardState("sent")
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
          t(msg("An approval for this X action is already executing."))
        )
        return
      }
      const releaseMeta = claim.claimToken
        ? { ...baseMeta, claimToken: claim.claimToken }
        : baseMeta
      const pinSnapshot = needsPinInput() ? localPin().trim() : undefined
      try {
        const result = await executeXWriteAction(
          props.proposal,
          {
            approvedByUserClick: true,
            senderAccountId,
            editedText: spec().editable ? draftText() : undefined,
            localDmPin: pinSnapshot,
          },
          props.executeOptions
        )
        setLocalPin("")
        if (isDM()) {
          setDraftText("")
        }
        setReceipt(result)
        setCardState("sent")
        // Report only non-secret decision & safe action label; never cookies/PIN/DM text.
        await persistSettledAndReport(
          {
            status: "applied",
            outcome: "posted",
            ...(result.postId ? { postId: result.postId } : {}),
            ...(!isDM() && result.postUrl ? { postUrl: result.postUrl } : {}),
            ...(result.targetPostId
              ? { targetPostId: result.targetPostId }
              : {}),
            ...baseMeta,
          },
          "approved",
          safeOutcomeTitle()
        )
      } catch (err) {
        setLocalPin("")
        const code =
          err && typeof err === "object" && "code" in err
            ? String((err as { code?: unknown }).code)
            : ""
        const exactMessage =
          err instanceof Error
            ? err.message
            : t(msg("Failed to complete X action"))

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
        let ledgerReceipt: XWriteExecutionReceipt | undefined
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
          // Dispatched with unconfirmed outcome: block re-sending, never claim
          // "Sent" or persist `applied`, and record outcome="unknown" so the agent
          // receives the unknown status without retrying.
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
          setCardState("sent")
          await persistSettledAndReport(
            {
              status: "applied",
              outcome: "posted",
              ...(ledgerReceipt?.postId
                ? { postId: ledgerReceipt.postId }
                : {}),
              ...(!isDM() && ledgerReceipt?.postUrl
                ? { postUrl: ledgerReceipt.postUrl }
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
          // Only mark "sent" and persist `applied` if main confirms the receipt;
          // otherwise surface uncertain outcome.
          if (ledgerOutcome === "confirmed" || ledgerReceipt) {
            if (ledgerReceipt) setReceipt(ledgerReceipt)
            setCardState("sent")
            await persistSettledAndReport(
              {
                status: "applied",
                outcome: "posted",
                ...(ledgerReceipt?.postId
                  ? { postId: ledgerReceipt.postId }
                  : {}),
                ...(!isDM() && ledgerReceipt?.postUrl
                  ? { postUrl: ledgerReceipt.postUrl }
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
        if (code === "x_dm_pin_required" && encryptedDmSupported()) {
          setPinPrompted(true)
        }
        if (code === "not_connected" || code === "stopped") {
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
          !(code === "x_dm_pin_required" && encryptedDmSupported())
            ? "failed"
            : undefined,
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
        t(msg("Could not save this dismissal. Try again in a moment."))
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
    setLocalPin("")
    if (isDM()) {
      setDraftText("")
    }
    setCardState("dismissed")
    reportOutcome("dismissed", safeOutcomeTitle())
  }

  useWaiting(() => cardState() === "pending")
  const canCollapse = createMemo(
    () =>
      cardState() === "sent" ||
      cardState() === "uncertain" ||
      cardState() === "dismissed"
  )
  const collapse = createApprovalCollapse(
    canCollapse,
    () => `x-write:${spec().proposalId}`
  )

  const activeAccountHandle = createMemo(() => {
    const acct = sender()
    if (acct?.username) return formatXAccountLabel(acct.username, t)
    return spec().targetAccount
  })

  const decidedView = () => (
    <DecidedApprovalShell
      expanded={collapse.expanded}
      onToggle={collapse.toggle}
      icon={
        <Show
          when={cardState() === "sent"}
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
          when={cardState() === "sent"}
          fallback={
            <Show
              when={cardState() === "uncertain"}
              fallback={<T>Cancelled — nothing was sent to X</T>}
            >
              <span data-testid="x-write-uncertain-outcome">
                <T>Outcome unknown — check X before retrying</T>
              </span>
            </Show>
          }
        >
          <Show when={isDM()} fallback={<T>Sent from this device via X</T>}>
            <T>DM sent from this device via X</T>
          </Show>
        </Show>
      }
    >
      <Show when={cardState() === "sent" && safeReceiptPostUrl() && !isDM()}>
        <a
          href={safeReceiptPostUrl()}
          target="_blank"
          rel="noopener noreferrer"
          class="inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:underline"
        >
          <ExternalLink size={12} aria-hidden="true" />
          <T>Open on X</T>
        </a>
      </Show>
      <Show when={cardState() === "uncertain"}>
        <a
          href={isDM() ? "https://x.com/messages" : "https://x.com"}
          target="_blank"
          rel="noopener noreferrer"
          class="inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:underline"
        >
          <ExternalLink size={12} aria-hidden="true" />
          <T>Check on X</T>
        </a>
      </Show>
    </DecidedApprovalShell>
  )

  return (
    <Show when={!collapse.collapsible()} fallback={decidedView()}>
      <div
        class="not-prose my-2 w-full min-w-0 max-w-full overflow-hidden rounded-lg border border-border bg-card p-4"
        data-testid="x-write-approval-card"
      >
        <div class="flex min-w-0 items-start gap-3">
          <XActionIcon action={spec().action} />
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
                  <Show
                    when={
                      browserReplySupported() &&
                      spec().action === "reply_post" &&
                      !spec().mediaAttachments?.length &&
                      senderPolicy().writeApprovalMode === "always_ask"
                    }
                    fallback={
                      <T>Runs on Ditto Desktop · Session stays local</T>
                    }
                  >
                    <T>
                      Ditto Browser will switch to this account if needed and
                      send after confirmation.
                    </T>
                  </Show>
                </p>
              </div>
              <div class="flex flex-wrap items-center gap-1.5">
                <Show when={senderPolicy().requireUserPresence}>
                  <span class="inline-flex items-center gap-1 rounded-full border border-border bg-muted/50 px-2 py-0.5 text-[11px] text-muted-foreground">
                    <Fingerprint size={11} aria-hidden="true" />
                    <T>Touch ID</T>
                  </span>
                </Show>
                <span class="inline-flex items-center gap-1 rounded-full border border-border bg-muted/50 px-2 py-0.5 text-[11px] text-muted-foreground">
                  <Lock size={11} aria-hidden="true" />
                  <Show
                    when={
                      senderPolicy().writeApprovalMode === "allow_autonomous"
                    }
                    fallback={<T>Approval required</T>}
                  >
                    <T>Autonomous mode enabled</T>
                  </Show>
                </span>
              </div>
            </div>

            <Show
              when={
                isConnected() &&
                (senders().length > 1 || !sender() || chosenSender()) &&
                !canCollapse()
              }
            >
              <label class="flex items-center gap-2 text-sm">
                <T>Send from</T>
                <select
                  class="min-w-0 rounded-lg border border-border bg-background px-2 py-1.5"
                  value={sender()?.id ?? ""}
                  disabled={cardState() === "submitting"}
                  onChange={(event) => {
                    setChosenSender(event.currentTarget.value)
                    setLocalPin("")
                    setErrorMsg("")
                  }}
                >
                  <Show when={!sender()}>
                    <option value="" disabled>
                      <T>Choose a connected X account</T>
                    </option>
                  </Show>
                  <For each={senders()}>
                    {(account) => (
                      <option value={account.id}>
                        {formatXAccountLabel(account.username, t)}
                      </option>
                    )}
                  </For>
                </select>
              </label>
            </Show>
            {/* Target summary for reply, repost, quote, or DM */}
            <Show
              when={
                spec().targetPostId ||
                spec().recipientHandle ||
                spec().recipientUserId ||
                spec().dmConversationId
              }
            >
              <div class="rounded-md border border-border/70 bg-muted/30 px-3 py-2 text-xs">
                <Show when={spec().targetPostId}>
                  <div class="flex flex-wrap items-center justify-between gap-1">
                    <span
                      class="font-medium text-foreground"
                      data-testid="x-write-target-post"
                    >
                      <Show when={spec().action === "reply_post"}>
                        <T>Replying to</T>{" "}
                      </Show>
                      <Show when={spec().action === "repost"}>
                        <T>Reposting</T>{" "}
                      </Show>
                      <Show when={spec().action === "quote_post"}>
                        <T>Quoting</T>{" "}
                      </Show>
                      {`Post #${spec().targetPostId}`}
                    </span>
                    <Show when={safeTargetPostUrl()}>
                      <a
                        href={safeTargetPostUrl()}
                        target="_blank"
                        rel="noopener noreferrer"
                        class="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground hover:underline"
                      >
                        <ExternalLink size={11} aria-hidden="true" />
                        <T>View on X</T>
                      </a>
                    </Show>
                  </div>
                  <Show when={spec().targetPreview}>
                    <p class="mt-1 text-muted-foreground wrap-break-word">
                      {spec().targetPreview}
                    </p>
                  </Show>
                </Show>

                <Show when={isDM()}>
                  <div class="space-y-1">
                    <Show
                      when={!hasAmbiguousDmRecipient()}
                      fallback={
                        <p
                          class="font-medium text-destructive"
                          data-testid="x-dm-ambiguous-recipient"
                        >
                          <T>
                            Blocked: this DM proposal lists multiple recipient
                            identifiers and cannot be sent safely.
                          </T>
                        </p>
                      }
                    >
                      <p
                        class="font-medium text-foreground"
                        data-testid="x-dm-recipient-target"
                      >
                        <T>Recipient:</T> {dmRecipientDisplay()}
                      </p>
                    </Show>
                    <p class="text-[11px] text-muted-foreground">
                      {spec().dmProtocolNotice ||
                        t(
                          msg(
                            "Sent directly from Ditto Desktop through your local x.com session. Ditto redacts DM draft text from X tool records and skips memory embeddings for DM turns."
                          )
                        )}
                    </p>
                  </div>
                </Show>
              </div>
            </Show>

            {/* Editable tweet / reply / quote / DM text area */}
            <Show when={!isRepost()}>
              <Show when={spec().contentRedacted && draftText().length === 0}>
                <div class="rounded-md border border-border/70 bg-muted/20 px-3 py-2 text-xs text-muted-foreground">
                  <T>
                    DM draft text was redacted from X tool records. Type your
                    message below to send directly from this device.
                  </T>
                </div>
              </Show>
              <div class="space-y-1">
                <label class="sr-only" for={`x-draft-${spec().proposalId}`}>
                  <T>Draft message text</T>
                </label>
                <textarea
                  id={`x-draft-${spec().proposalId}`}
                  data-testid="x-write-draft-textarea"
                  aria-label={t(msg("Draft message text"))}
                  class="min-h-24 w-full resize-y rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-60"
                  value={draftText()}
                  readonly={!spec().editable}
                  disabled={cardState() === "submitting"}
                  onInput={(e) => {
                    if (spec().editable) {
                      setDraftText(e.currentTarget.value)
                    }
                  }}
                />
                <div class="flex items-center justify-between text-xs">
                  <span class="text-muted-foreground">
                    <Show when={spec().replySettings}>
                      <T>Replies:</T> {spec().replySettings}
                    </Show>
                  </span>
                  <span
                    data-testid="x-write-char-count"
                    class={
                      isOverLimit()
                        ? "font-medium text-destructive"
                        : "text-muted-foreground"
                    }
                  >
                    {currentLength()} /{" "}
                    {isLongPost() ? X_LONG_POST_LIMIT : maxLength()}
                  </span>
                </div>
                <Show when={isLongPost() && !isOverLimit()}>
                  <p
                    class="text-xs text-muted-foreground"
                    data-testid="x-write-long-post-notice"
                  >
                    <T>
                      This is a long post. X only accepts it from accounts with
                      X Premium.
                    </T>
                  </p>
                </Show>
              </div>
            </Show>

            {/* Media attachment metadata preview — blocks approval until upload is wired */}
            <Show when={hasUnuploadedMedia()}>
              <div
                class="space-y-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs"
                data-testid="x-write-unuploaded-media-notice"
              >
                <ul class="space-y-1 text-muted-foreground">
                  <For each={spec().mediaAttachments}>
                    {(media) => (
                      <li class="flex flex-wrap items-center gap-1.5 rounded border border-border/60 bg-background/60 px-2.5 py-1.5">
                        <Paperclip size={12} aria-hidden="true" />
                        <span class="font-medium text-foreground">
                          {media.name}
                        </span>
                        <span>({media.mimeType})</span>
                        <Show when={media.sizeBytes !== undefined}>
                          <span>· {formatSize(media.sizeBytes ?? 0)}</span>
                        </Show>
                        <Show when={media.altText}>
                          <span class="w-full text-[11px]">
                            <T>Alt:</T> {media.altText}
                          </span>
                        </Show>
                      </li>
                    )}
                  </For>
                </ul>
                <p class="flex items-start gap-1.5 text-foreground">
                  <ShieldAlert
                    size={13}
                    class="mt-0.5 shrink-0 text-amber-600 dark:text-amber-400"
                    aria-hidden="true"
                  />
                  <span>
                    <T>
                      Media attachments aren’t uploaded from this card yet.
                      Sending is disabled so this post does not go out
                      text-only.
                    </T>
                  </span>
                </p>
              </div>
            </Show>

            {/* Encrypted DM unsupported notice — avoids collecting a PIN unnecessarily */}
            <Show when={isEncryptedDmUnsupported()}>
              <div
                class="flex flex-wrap items-start justify-between gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-foreground"
                data-testid="x-dm-encrypted-unsupported"
                role="status"
              >
                <div class="flex items-start gap-2">
                  <ShieldAlert
                    size={14}
                    class="mt-0.5 shrink-0 text-amber-600 dark:text-amber-400"
                    aria-hidden="true"
                  />
                  <span>
                    <T>
                      Encrypted X DMs require X’s native end-to-end encrypted
                      session and cannot be sent from this card (Ditto never
                      downgrades encrypted DMs to plaintext).
                    </T>
                  </span>
                </div>
                <a
                  href="https://x.com/messages"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                >
                  <ExternalLink size={12} aria-hidden="true" />
                  <T>Open X Messages</T>
                </a>
              </div>
            </Show>

            {/* Local-only X DM PIN field shown ONLY when encrypted DM executor is available */}
            <Show when={needsPinInput()}>
              <div class="space-y-1.5 rounded-md border border-border/70 bg-muted/20 p-3">
                <label
                  for={`x-dm-pin-${spec().proposalId}`}
                  class="block text-xs font-medium text-foreground"
                >
                  <T>X DM PIN (stays in device memory only)</T>
                </label>
                <input
                  id={`x-dm-pin-${spec().proposalId}`}
                  data-testid="x-dm-pin-input"
                  type="password"
                  inputmode="numeric"
                  autocomplete="off"
                  placeholder={t(msg("Enter your X DM PIN"))}
                  class="w-full rounded-md border border-input bg-background px-3 py-1.5 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                  value={localPin()}
                  disabled={cardState() === "submitting"}
                  onInput={(e) => setLocalPin(e.currentTarget.value)}
                />
              </div>
            </Show>

            {/* Local X connection status warning */}
            <Show when={statusLoaded() && !isConnected()}>
              <div
                class="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-foreground"
                role="status"
              >
                <ShieldAlert
                  size={14}
                  class="mt-0.5 shrink-0 text-amber-600 dark:text-amber-400"
                  aria-hidden="true"
                />
                <span>
                  <Show
                    when={status().supported}
                    fallback={
                      <T>
                        Open Ditto Desktop to approve and send X actions using
                        your local x.com session.
                      </T>
                    }
                  >
                    <T>
                      Connect your X account in Settings → Apps on Ditto Desktop
                      to approve and send. Session cookies stay in your device
                      keychain.
                    </T>
                  </Show>
                </span>
              </div>
            </Show>

            {/* Execution error banner */}
            <Show when={errorMsg()}>
              <div
                class="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
                role="alert"
              >
                <ShieldAlert
                  size={14}
                  class="mt-0.5 shrink-0"
                  aria-hidden="true"
                />
                <span>{errorMsg()}</span>
              </div>
            </Show>

            <Show when={replyIntent()}>
              {(url) => (
                <div class="space-y-2 rounded-lg border border-border p-3 text-sm">
                  <p>
                    <T>
                      Check the draft, original post and account on X before
                      sending. Your browser may be signed in to a different
                      account.
                    </T>
                  </p>
                  <p>
                    <T>Intended sender</T> {activeAccountHandle()}
                  </p>
                  <Show
                    when={
                      localComputers() &&
                      wide() &&
                      window.dittoDesktop?.localBrowser?.dockOpen
                    }
                  >
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => void openComposer()}
                    >
                      <T>Open in Ditto Browser</T>
                    </Button>
                    <Show when={browserFailed()}>
                      <p>
                        <T>
                          Ditto Browser is unavailable. Use Finish on X instead.
                        </T>
                      </p>
                    </Show>
                  </Show>
                  <a
                    href={url()}
                    target="_blank"
                    rel="noopener noreferrer"
                    class="inline-flex items-center gap-1.5 font-medium text-primary hover:underline"
                  >
                    <T>Finish on X</T>
                    <ExternalLink size={14} aria-hidden="true" />
                  </a>
                </div>
              )}
            </Show>
            {/* Approval-gated action buttons */}
            <div class="flex flex-wrap items-center gap-2 pt-1">
              <Button
                type="button"
                size="sm"
                data-testid="x-write-approve-button"
                disabled={!canApprove()}
                onClick={() => void onApprove()}
              >
                <Show when={cardState() === "submitting"}>
                  <Loader2
                    size={14}
                    class="mr-1.5 animate-spin"
                    aria-hidden="true"
                  />
                </Show>
                {t(ACTION_BUTTON_LABELS[spec().action])}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-testid="x-write-cancel-button"
                disabled={cardState() === "submitting"}
                onClick={() => void onDismiss()}
              >
                <T>Cancel</T>
              </Button>
            </div>
          </div>
        </div>
      </div>
    </Show>
  )
}
