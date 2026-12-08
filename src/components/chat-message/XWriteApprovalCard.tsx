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
import { Button } from "@/components/ui/button"
import { msg, T, useT } from "@/i18n"
import { xLocalAuthClient, type XLocalStatus } from "@/lib/xLocalAuth"
import {
  countXWeightedLength,
  executeXWriteAction,
  type ExecuteXWriteOptions,
  X_DM_MAX_LENGTH,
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

/**
 * Approval-gated card for device-local X writes (create post, reply, repost,
 * quote post, send DM) backed by Ditto Desktop's keychain-sealed `x.com`
 * session (`XLocalAuthManager` + `XWriteService`).
 *
 * Security invariants:
 * - Never auto-posts on render: execution occurs only when the user clicks the
 *   approval button (`approvedByUserClick: true`).
 * - Raw session cookies stay inside Electron main process and never cross IPC
 *   or touch Ditto cloud.
 * - DM drafts and PINs stay strictly in volatile component memory (never
 *   persisted to browser storage or sent to Ditto cloud).
 */
export const XWriteApprovalCard: Component<{
  proposal: XWriteProposal
  executeOptions?: ExecuteXWriteOptions
}> = (props) => {
  const t = useT()
  const reportOutcome = useCardOutcome()

  const spec = () => props.proposal.spec
  const isDM = () => spec().action === "send_dm"
  const isRepost = () => spec().action === "repost"

  // Draft text & PIN live in volatile reactive state only (never web storage).
  const [draftText, setDraftText] = createSignal(spec().text ?? "")
  const [localPin, setLocalPin] = createSignal("")
  const [pinPrompted, setPinPrompted] = createSignal(
    Boolean(spec().encryptedDm)
  )
  const [cardState, setCardState] = createSignal<
    "pending" | "submitting" | "sent" | "dismissed" | "error"
  >("pending")
  const [errorMsg, setErrorMsg] = createSignal("")
  const [receipt, setReceipt] = createSignal<XWriteExecutionReceipt | null>(
    null
  )
  const [status, setStatus] = createSignal<XLocalStatus>(DISCONNECTED_STATUS)
  const [statusLoaded, setStatusLoaded] = createSignal(false)

  let lastProposalId = spec().proposalId
  createEffect(
    () => spec().proposalId,
    (id) => {
      if (id !== lastProposalId) {
        lastProposalId = id
        setDraftText(spec().text ?? "")
        setLocalPin("")
        setPinPrompted(Boolean(spec().encryptedDm))
        setCardState("pending")
        setErrorMsg("")
        setReceipt(null)
      }
    }
  )

  const refreshStatus = async () => {
    try {
      if (props.executeOptions?.adapter) {
        const next = await props.executeOptions.adapter.getStatus()
        setStatus(next)
      } else {
        const res = await xLocalAuthClient.status()
        setStatus(res.ok ? res.value : DISCONNECTED_STATUS)
      }
    } catch {
      setStatus(DISCONNECTED_STATUS)
    } finally {
      setStatusLoaded(true)
    }
  }

  createEffect(
    () => props.executeOptions?.adapter ?? null,
    () => {
      let active = true
      void refreshStatus()

      const onFocus = () => {
        if (active) void refreshStatus()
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

  const maxLength = createMemo(() => {
    if (isDM()) return spec().maxLength ?? X_DM_MAX_LENGTH
    return spec().maxLength ?? X_STANDARD_POST_LIMIT
  })

  const currentLength = createMemo(() => {
    const text = draftText()
    return isDM() ? Array.from(text).length : countXWeightedLength(text)
  })

  const isOverLimit = createMemo(
    () => !isRepost() && currentLength() > maxLength()
  )
  const isEmptyText = createMemo(
    () => !isRepost() && draftText().trim().length === 0
  )
  const isConnected = createMemo(() => status().supported && status().connected)
  const needsPinInput = createMemo(
    () => isDM() && (Boolean(spec().encryptedDm) || pinPrompted())
  )
  const pinValid = createMemo(
    () => !needsPinInput() || /^[0-9]{4,16}$/.test(localPin().trim())
  )

  const canApprove = createMemo(
    () =>
      cardState() !== "submitting" &&
      cardState() !== "sent" &&
      cardState() !== "dismissed" &&
      isConnected() &&
      !isOverLimit() &&
      !isEmptyText() &&
      pinValid()
  )

  const safeOutcomeTitle = () => {
    const actionLabel = t(ACTION_TITLES[spec().action])
    if (isDM()) {
      return spec().recipientHandle
        ? `${actionLabel} (${spec().recipientHandle})`
        : actionLabel
    }
    return actionLabel
  }

  const onApprove = async () => {
    if (!canApprove()) return
    setCardState("submitting")
    setErrorMsg("")
    const pinSnapshot = needsPinInput() ? localPin().trim() : undefined
    try {
      const result = await executeXWriteAction(
        props.proposal,
        {
          approvedByUserClick: true,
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
      reportOutcome("approved", safeOutcomeTitle())
    } catch (err) {
      setLocalPin("")
      const code =
        err && typeof err === "object" && "code" in err
          ? String((err as { code?: unknown }).code)
          : ""
      if (code === "x_dm_pin_required") {
        setPinPrompted(true)
      }
      if (code === "not_connected" || code === "stopped") {
        void refreshStatus()
      }
      setCardState("error")
      setErrorMsg(
        err instanceof Error
          ? err.message
          : t(msg("Failed to complete X action"))
      )
    }
  }

  const onDismiss = () => {
    setLocalPin("")
    if (isDM()) {
      setDraftText("")
    }
    setCardState("dismissed")
    reportOutcome("dismissed", safeOutcomeTitle())
  }

  const canCollapse = createMemo(
    () => cardState() === "sent" || cardState() === "dismissed"
  )
  const collapse = createApprovalCollapse(
    canCollapse,
    () => `x-write:${spec().proposalId}`
  )

  const activeAccountHandle = createMemo(() => {
    const acct = status().account
    if (acct?.username) return `@${acct.username.replace(/^@/, "")}`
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
            <X size={16} class="text-muted-foreground" aria-hidden="true" />
          }
        >
          <Check size={16} class="text-muted-foreground" aria-hidden="true" />
        </Show>
      }
      title={safeOutcomeTitle()}
      outcome={
        <Show
          when={cardState() === "sent"}
          fallback={<T>Cancelled — nothing was sent to X</T>}
        >
          <Show when={isDM()} fallback={<T>Sent from this device via X</T>}>
            <T>DM sent from this device (content not stored in Ditto cloud)</T>
          </Show>
        </Show>
      }
    >
      <Show when={cardState() === "sent" && receipt()?.postUrl && !isDM()}>
        <a
          href={receipt()?.postUrl}
          target="_blank"
          rel="noopener noreferrer"
          class="inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:underline"
        >
          <ExternalLink size={12} aria-hidden="true" />
          <T>Open on X</T>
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
                  <T>Runs on Ditto Desktop · Session stays local</T>
                </p>
              </div>
              <div class="flex flex-wrap items-center gap-1.5">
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
                    <span class="font-medium text-foreground">
                      <Show when={spec().action === "reply_post"}>
                        <T>Replying to</T>{" "}
                      </Show>
                      <Show when={spec().action === "repost"}>
                        <T>Reposting</T>{" "}
                      </Show>
                      <Show when={spec().action === "quote_post"}>
                        <T>Quoting</T>{" "}
                      </Show>
                      {spec().targetAuthor || `post ${spec().targetPostId}`}
                    </span>
                    <Show when={spec().targetPostUrl}>
                      <a
                        href={spec().targetPostUrl}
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
                    <p class="font-medium text-foreground">
                      <T>Recipient:</T>{" "}
                      {spec().recipientHandle ||
                        (spec().recipientUserId
                          ? `User ${spec().recipientUserId}`
                          : `Conversation ${spec().dmConversationId}`)}
                    </p>
                    <p class="text-[11px] text-muted-foreground">
                      {spec().dmProtocolNotice ||
                        t(
                          msg(
                            "DM content stays on this device and is never stored in Ditto cloud or ingested into memory."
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
                    DM content was not stored in Ditto cloud. Type your message
                    below to send directly from this device.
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
                  disabled={cardState() === "submitting"}
                  onInput={(e) => setDraftText(e.currentTarget.value)}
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
                    {currentLength()} / {maxLength()}
                  </span>
                </div>
              </div>
            </Show>

            {/* Media attachment metadata preview */}
            <Show
              when={
                spec().mediaAttachments &&
                (spec().mediaAttachments?.length ?? 0) > 0
              }
            >
              <ul class="space-y-1 text-xs text-muted-foreground">
                <For each={spec().mediaAttachments}>
                  {(media) => (
                    <li class="flex flex-wrap items-center gap-1.5 rounded border border-border/60 bg-muted/20 px-2.5 py-1.5">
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
            </Show>

            {/* Local-only X DM PIN field when encrypted/PIN-gated */}
            <Show when={needsPinInput()}>
              <div class="space-y-1.5 rounded-md border border-border/70 bg-muted/20 p-3">
                <label
                  for={`x-dm-pin-${spec().proposalId}`}
                  class="block text-xs font-medium text-foreground"
                >
                  <T>X DM PIN (device-only, never sent to Ditto cloud)</T>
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

            {/* Approval-gated action buttons */}
            <div class="flex flex-wrap items-center gap-2 pt-1">
              <Button
                type="button"
                size="sm"
                data-testid="x-write-approve-button"
                disabled={!canApprove()}
                onClick={onApprove}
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
                onClick={onDismiss}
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
