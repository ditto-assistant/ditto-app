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

export interface InstagramWriteCardPersistence {
  loadStatus?: (
    toolCallId: string
  ) => Promise<"pending" | "applied" | "dismissed">
  saveStatus?: (
    toolCallId: string,
    decision: {
      status: "applied" | "dismissed"
      postId?: string
      scheduledPostId?: string
    }
  ) => Promise<void>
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
}> = (props) => {
  const t = useT()
  const reportOutcome = useCardOutcome()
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

      try {
        if (activeAdapter.getProposalStatus) {
          const ledgerRes =
            await activeAdapter.getProposalStatus(currentProposalId)
          if (ledgerRes.ok && spec().proposalId === currentProposalId) {
            if (
              ledgerRes.status.outcome === "confirmed" ||
              (ledgerRes.status.outcome === undefined &&
                ledgerRes.status.executed)
            ) {
              if (ledgerRes.status.receipt) {
                setReceipt(ledgerRes.status.receipt)
              }
              setCardState("completed")
              return
            }
            if (ledgerRes.status.outcome === "uncertain") {
              setCardState("uncertain")
              return
            }
          }
        }
      } catch {
        // Fall through to backend status check.
      }

      if (currentToolCallId && cardState() === "pending") {
        try {
          let persistedStatus: "pending" | "applied" | "dismissed" = "pending"
          if (props.persistence?.loadStatus) {
            persistedStatus =
              await props.persistence.loadStatus(currentToolCallId)
          } else {
            const uid = getUserId()
            if (uid) {
              const res = await getChatCardStatus(uid, currentToolCallId)
              if (res.ok) {
                if (res.ok.status === "applied") persistedStatus = "applied"
                else if (
                  res.ok.status === "dismissed" ||
                  res.ok.status === "superseded"
                ) {
                  persistedStatus = "dismissed"
                }
              }
            }
          }
          if (spec().proposalId === currentProposalId) {
            if (persistedStatus === "applied") {
              setCardState("completed")
            } else if (persistedStatus === "dismissed") {
              setCardState("dismissed")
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

  const persistCardDecision = async (decision: {
    status: "applied" | "dismissed"
    postId?: string
    scheduledPostId?: string
  }) => {
    const currentToolCallId = resolvedToolCallId()
    if (!currentToolCallId) return
    try {
      if (props.persistence?.saveStatus) {
        await props.persistence.saveStatus(currentToolCallId, decision)
        return
      }
      const uid = getUserId()
      if (!uid) return
      await setChatCardStatus(uid, currentToolCallId, {
        status: decision.status,
        kind: "instagram_write_proposal",
        ...(decision.postId ? { postId: decision.postId } : {}),
        ...(decision.scheduledPostId
          ? { scheduledPostId: decision.scheduledPostId }
          : {}),
      })
    } catch {
      // Best-effort; Desktop ledger already recorded executed proposals locally.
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
    setCardState("submitting")
    setErrorMsg("")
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
      void persistCardDecision({
        status: "applied",
        ...(result.postId ? { postId: result.postId } : {}),
        ...(result.scheduledPostId
          ? { scheduledPostId: result.scheduledPostId }
          : {}),
      })
      reportOutcome("approved", safeOutcomeTitle())
    } catch (err) {
      const code =
        err && typeof err === "object" && "code" in err
          ? String((err as { code?: unknown }).code)
          : ""
      if (code === "outcome_uncertain") {
        setCardState("uncertain")
        return
      }
      if (code === "already_executed") {
        setCardState("completed")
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
      setErrorMsg(
        err instanceof Error
          ? err.message
          : t(msg("Failed to complete Instagram action"))
      )
    }
  }

  const onDismiss = () => {
    setCardState("dismissed")
    void persistCardDecision({ status: "dismissed" })
    reportOutcome("dismissed", safeOutcomeTitle())
  }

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
                onClick={onDismiss}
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
