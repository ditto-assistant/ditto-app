import {
  Check,
  Copy,
  CornerUpLeft,
  ExternalLink,
  FileText,
  Film,
  Image as ImageIcon,
  Info,
  Loader2,
  Lock,
  Mail,
  Paperclip,
  Quote,
  Repeat2,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Subtitles,
  X,
} from "lucide-solid"
import {
  type Accessor,
  type Component,
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  Show,
  untrack,
} from "solid-js"
import { useAuth } from "@/hooks/useAuth"
import type { SendPresentation } from "@/api/sendPresentation"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { Button } from "@/components/ui/button"
import { msg, T, useT } from "@/i18n"
import { isComposingKey } from "@/lib/isComposingKey"
import {
  deriveTweetCardStatus,
  formatMediaSize,
  isXWriteProposalResult,
  mediaCaptionFileNameOf,
  mediaKindOf,
  normalizeXHandle,
  sanitizeMediaPreviewUrl,
  type TweetActionKind,
  type TweetApprovalLifecycleState,
  type TweetCardStatus,
  type TweetDraftCardProposal,
  type TweetMediaItem,
  tweetSendConfirmed,
  validateTweetDraft,
  X_DEFAULT_MAX_CHARS,
  X_DM_MAX_CHARS,
} from "@/lib/tweetCardState"
import { cn } from "@/lib/utils"
import type { XLocalStatus, XWriteApprovalMode } from "@/lib/xLocalAuth"
import {
  openXLink,
  preferredXHref,
  type ResolvedXLink,
  resolveXLink,
} from "@/lib/xLinks"
import {
  createApprovalCollapse,
  DecidedApprovalShell,
} from "./CollapsibleApprovalCard"

/**
 * First-class Tweet Card for chat (desktop, mobile, and web), matching Ditto's
 * connected chat app approval cards (`ChatSendApproval` / `EmailSendApproval`).
 *
 * Holds draft text, attached media (images, GIFs, videos, SRT captions), target
 * X account, optional reply/quote/repost/DM target context, and explicit status
 * (`draft`, `pending_approval`, `sending`, `sent`, `failed`, `discarded`,
 * `expired`).
 *
 * Security invariants:
 * - Never auto-posts (`data-tap-only="true"`). Every publish requires an
 *   explicit tap on the card's primary action button.
 * - Never renders an "Always allow" standing approval control.
 * - Never holds, renders, logs, or transmits OAuth tokens, refresh tokens,
 *   cookies, passkeys, or session secrets.
 * - Uses strictly view-only deep links (`twitter://status?id=...` +
 *   `https://x.com/...`) matching the shared "Open in <App>" pattern.
 */

const OpenInXButton: Component<{
  target: Accessor<ResolvedXLink | null | undefined>
  label?: string
  compact?: boolean
  class?: string
}> = (props) => {
  const t = useT()

  return (
    <Show when={props.target()}>
      {(resolved) => (
        <a
          href={preferredXHref(resolved())}
          target="_blank"
          rel="noopener noreferrer"
          data-open-in-app="x"
          data-deep-link={resolved().deepLink}
          data-web-url={resolved().webUrl}
          onClick={(event) => {
            event.preventDefault()
            event.stopPropagation()
            void openXLink(resolved())
          }}
          class={cn(
            "relative z-10 inline-flex shrink-0 items-center gap-1.5 rounded-md border border-border bg-background font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            props.compact
              ? "min-h-8 px-2.5 text-xs"
              : "min-h-9 px-3 text-xs sm:min-h-8",
            props.class
          )}
        >
          <ExternalLink size={12} class="shrink-0" aria-hidden="true" />
          <span>{props.label ?? t(msg("Open in X"))}</span>
        </a>
      )}
    </Show>
  )
}

const MediaKindBadgeIcon: Component<{
  kind: "image" | "gif" | "video" | "caption" | "file"
}> = (props) => (
  <>
    <Show when={props.kind === "image" || props.kind === "gif"}>
      <ImageIcon size={14} class="shrink-0" aria-hidden="true" />
    </Show>
    <Show when={props.kind === "video"}>
      <Film size={14} class="shrink-0" aria-hidden="true" />
    </Show>
    <Show when={props.kind === "caption"}>
      <Subtitles size={14} class="shrink-0" aria-hidden="true" />
    </Show>
    <Show when={props.kind === "file"}>
      <FileText size={14} class="shrink-0" aria-hidden="true" />
    </Show>
  </>
)

const TweetMediaList: Component<{
  media: Accessor<readonly TweetMediaItem[]>
  attachmentCount: Accessor<number>
}> = (props) => {
  const t = useT()

  return (
    <Show
      when={props.media().length > 0}
      fallback={
        <Show when={props.attachmentCount() > 0}>
          <div
            class="mt-2.5 inline-flex items-center gap-1.5 rounded-md border border-border/70 bg-muted/40 px-2.5 py-1 text-xs text-muted-foreground"
            data-tweet-media-count={props.attachmentCount()}
          >
            <Paperclip size={12} aria-hidden="true" />
            {props.attachmentCount() === 1
              ? t(msg("1 media file attached"))
              : t(msg("{{count}} media files attached"), {
                  count: props.attachmentCount(),
                })}
          </div>
        </Show>
      }
    >
      <ul
        class="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2"
        data-tweet-media="true"
        aria-label={t(msg("Attached media"))}
      >
        <For each={props.media()}>
          {(item) => {
            const kind = () => mediaKindOf(item)
            const captionFile = () => mediaCaptionFileNameOf(item)
            const safePreview = () => sanitizeMediaPreviewUrl(item.previewUrl)
            const sizeLabel = () =>
              item.sizeLabel?.trim() || formatMediaSize(item.sizeBytes)
            const kindLabel = () => {
              switch (kind()) {
                case "image":
                  return t(msg("Image"))
                case "gif":
                  return t(msg("GIF"))
                case "video":
                  return t(msg("Video"))
                case "caption":
                  return t(msg("Captions"))
                default:
                  return t(msg("File"))
              }
            }
            return (
              <li
                class="flex min-w-0 items-start gap-2.5 rounded-md border border-border/80 bg-muted/30 p-2"
                data-tweet-media-item={kind()}
              >
                <Show
                  when={safePreview()}
                  fallback={
                    <div class="flex h-11 w-11 shrink-0 items-center justify-center rounded bg-muted text-muted-foreground">
                      <MediaKindBadgeIcon kind={kind()} />
                    </div>
                  }
                >
                  {(src) => (
                    <img
                      src={src()}
                      alt={item.altText || item.fileName}
                      class="h-11 w-11 shrink-0 rounded object-cover"
                    />
                  )}
                </Show>
                <div class="min-w-0 flex-1">
                  <div class="flex items-center gap-1.5">
                    <span class="truncate text-xs font-medium text-foreground">
                      {item.fileName}
                    </span>
                  </div>
                  <div class="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
                    <span>{kindLabel()}</span>
                    <Show when={sizeLabel()}>
                      {(size) => <span>{size()}</span>}
                    </Show>
                    <Show when={captionFile()}>
                      {(caption) => (
                        <span
                          class="inline-flex items-center gap-1 text-foreground/80"
                          data-tweet-caption-file
                        >
                          <Subtitles size={11} aria-hidden="true" />
                          {caption()}
                        </span>
                      )}
                    </Show>
                  </div>
                  <Show when={item.altText}>
                    {(alt) => (
                      <p
                        class="mt-1 line-clamp-2 text-[11px] text-muted-foreground"
                        data-tweet-media-alt
                      >
                        {t(msg("Alt: {{text}}"), { text: alt() })}
                      </p>
                    )}
                  </Show>
                </div>
              </li>
            )
          }}
        </For>
      </ul>
    </Show>
  )
}

export interface TweetCardProps {
  /** Card identifier (approvalId or draftId). */
  cardId: string
  /** Underlying lifecycle state from ToolApprovalCard (or mapped draft status). */
  state: Accessor<TweetApprovalLifecycleState>
  /** Explicit status override for standalone draft cards (`draft` -> `pending_approval`). */
  explicitStatus?: Accessor<TweetCardStatus | undefined>
  /** Server-authoritative presentation when backed by a ToolApproval row. */
  presentation: Accessor<SendPresentation | undefined>
  /** Action kind fallback before server presentation arrives. */
  action?: TweetActionKind
  /** Envelope draft text shown read-only while loading. */
  placeholderText: Accessor<string>
  /** Applied tool result (used to confirm post receipt & build Open in X link). */
  result: Accessor<unknown>
  /** Controlled draft text (stored in sessionStorage by parent). */
  draft: Accessor<string | undefined>
  setDraft: (value: string | undefined) => void
  decisionError: Accessor<string>
  refused?: Accessor<boolean>
  /**
   * Whether the user's device-local X session is active. When explicitly false
   * (e.g. user logged out or revoked local X token), sending is blocked at once.
   */
  localSessionConnected?: Accessor<boolean>
  /**
   * Optional device-local X session status from `xLocalAuthClient.status()`
   * (Option 2: local `x.com` browser session in Ditto Desktop). Supplies live
   * connection state, local `@username`, and user policy (`always_ask` vs
   * opt-in `allow_autonomous`, plus optional OS user presence).
   */
  xLocalStatus?: Accessor<XLocalStatus | undefined>
  /** Support reference for a failed publish. */
  errorRef?: Accessor<string | undefined>
  onCopyRef?: () => void
  onSend: () => void
  onDiscard: () => void
  onReload?: () => void
  setStatusRef?: (el: HTMLElement) => void
  /** Optional explicit open target override. */
  openTarget?: Accessor<ResolvedXLink | null | undefined>
}

export const TweetCard: Component<TweetCardProps> = (props) => {
  const t = useT()
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let textarea!: HTMLTextAreaElement

  const action = createMemo<TweetActionKind>(
    () => props.presentation()?.action ?? props.action ?? "post"
  )

  const account = createMemo(
    () =>
      normalizeXHandle(
        props.presentation()?.account ||
          props.presentation()?.targetPost?.accountHandle
      ) || normalizeXHandle(props.xLocalStatus?.()?.account?.username)
  )

  const localSessionConnected = createMemo<boolean | undefined>(() => {
    if (props.localSessionConnected !== undefined) {
      return props.localSessionConnected()
    }
    const local = props.xLocalStatus?.()
    if (!local) return undefined
    if (local.supported) return local.connected
    return undefined
  })

  const writeApprovalMode = createMemo<XWriteApprovalMode>(
    () => props.xLocalStatus?.()?.policy.writeApprovalMode ?? "always_ask"
  )

  const requireUserPresence = createMemo(
    () => props.xLocalStatus?.()?.policy.requireUserPresence === true
  )

  const recipient = createMemo(() =>
    normalizeXHandle(props.presentation()?.recipient)
  )

  const targetAuthor = createMemo(() =>
    normalizeXHandle(
      props.presentation()?.targetPost?.targetHandle ||
        props.presentation()?.targetAuthor
    )
  )

  const targetPostId = createMemo(
    () =>
      props.presentation()?.targetPost?.targetPostId?.trim() ||
      props.presentation()?.targetPostId?.trim() ||
      ""
  )

  const targetExcerpt = createMemo(
    () =>
      props.presentation()?.targetPost?.targetExcerpt?.trim() ||
      props.presentation()?.targetExcerpt?.trim() ||
      ""
  )

  const media = createMemo<readonly TweetMediaItem[]>(
    () => props.presentation()?.media ?? []
  )

  const attachmentCount = createMemo(
    () => props.presentation()?.attachments ?? media().length
  )

  const serverText = createMemo(
    () => props.presentation()?.text ?? props.placeholderText() ?? ""
  )

  const isReadOnly = createMemo(
    () => action() === "repost" || props.presentation()?.editable === false
  )

  const value = createMemo(() =>
    isReadOnly() ? serverText() : (props.draft() ?? serverText())
  )

  const finalText = createMemo(() => value().trim())

  const edited = createMemo(() => {
    const draft = props.draft()
    return draft !== undefined && draft.trim() !== serverText().trim()
  })

  const maxLength = createMemo(() => {
    const serverMax = props.presentation()?.maxLength
    if (serverMax && serverMax > 0) return serverMax
    return action() === "dm" ? X_DM_MAX_CHARS : X_DEFAULT_MAX_CHARS
  })

  const handedOffToDevice = createMemo(
    () => props.state() === "applied" && isXWriteProposalResult(props.result())
  )

  const confirmedSent = createMemo(
    () =>
      props.state() === "applied" &&
      tweetSendConfirmed(props.result(), action())
  )

  const status = createMemo<TweetCardStatus>(() => {
    const override = props.explicitStatus?.()
    if (override) return override
    return deriveTweetCardStatus(props.state(), confirmedSent())
  })

  const validation = createMemo(() =>
    validateTweetDraft({
      status: status(),
      action: action(),
      text: value(),
      maxLength: maxLength(),
      mediaCount: attachmentCount(),
      account: account(),
      recipient: recipient(),
      targetPostId: targetPostId(),
      refused: props.refused?.(),
      localSessionConnected: localSessionConnected(),
    })
  )

  const canEdit = createMemo(
    () =>
      (status() === "draft" || status() === "pending_approval") &&
      !isReadOnly() &&
      !!props.presentation()
  )

  const busy = createMemo(
    () =>
      props.state() === "approving" ||
      props.state() === "rejecting" ||
      status() === "sending" ||
      status() === "discarding"
  )

  const decided = createMemo(
    () =>
      status() === "sent" ||
      status() === "failed" ||
      status() === "discarded" ||
      status() === "expired"
  )

  const resolvedOpenLink = createMemo<ResolvedXLink | null>(() => {
    const explicit = props.openTarget?.()
    if (explicit) return explicit
    return resolveXLink({
      openTarget: props.presentation()?.openTarget,
      account: account(),
      action: action(),
      result: props.result(),
      targetPostId: status() === "sent" ? undefined : targetPostId(),
      targetAuthor: targetAuthor(),
    })
  })

  const sentOpenLink = createMemo<ResolvedXLink | null>(() => {
    if (status() !== "sent") return null
    return resolvedOpenLink()
  })

  const targetContextLink = createMemo<ResolvedXLink | null>(() => {
    if (!targetPostId()) return null
    return resolveXLink({
      targetPostId: targetPostId(),
      targetAuthor: targetAuthor(),
    })
  })

  const actionTitle = createMemo(() => {
    switch (action()) {
      case "reply":
        return t(msg("Reply on X"))
      case "quote":
        return t(msg("Quote on X"))
      case "repost":
        return t(msg("Repost on X"))
      case "dm":
        return recipient()
          ? t(msg("DM {{recipient}} on X"), { recipient: recipient() })
          : t(msg("Direct message on X"))
      default:
        return t(msg("Post on X"))
    }
  })

  const primaryButtonLabel = createMemo(() => {
    switch (action()) {
      case "reply":
        return t(msg("Reply"))
      case "quote":
        return t(msg("Quote"))
      case "repost":
        return t(msg("Repost"))
      case "dm":
        return t(msg("Send DM"))
      default:
        return t(msg("Post"))
    }
  })

  const statusBadge = createMemo(() => {
    switch (status()) {
      case "draft":
        return {
          label: t(msg("Draft")),
          tone: "bg-muted text-muted-foreground",
        }
      case "pending_approval":
        return {
          label: t(msg("Pending approval")),
          tone: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
        }
      case "sending":
        return {
          label: t(msg("Sending…")),
          tone: "bg-muted text-muted-foreground",
        }
      case "discarding":
        return {
          label: t(msg("Discarding…")),
          tone: "bg-muted text-muted-foreground",
        }
      case "sent":
        return {
          label: t(msg("Sent")),
          tone: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
        }
      case "failed":
        return {
          label: t(msg("Failed")),
          tone: "bg-destructive/15 text-destructive",
        }
      case "discarded":
        return {
          label: t(msg("Not sent")),
          tone: "bg-muted text-muted-foreground",
        }
      case "expired":
        return {
          label: t(msg("Expired")),
          tone: "bg-muted text-muted-foreground",
        }
      case "loading":
        return {
          label: t(msg("Loading…")),
          tone: "bg-muted text-muted-foreground",
        }
      default:
        return {
          label: t(msg("Unavailable")),
          tone: "bg-muted text-muted-foreground",
        }
    }
  })

  // Auto-grow textarea cleanly across engines (matching TelegramSendApproval).
  const sizedByCss =
    typeof CSS !== "undefined" &&
    typeof CSS.supports === "function" &&
    CSS.supports("field-sizing", "content")

  const resize = () => {
    if (sizedByCss || !textarea) return
    const style = getComputedStyle(textarea)
    const border =
      (Number.parseFloat(style.borderTopWidth) || 0) +
      (Number.parseFloat(style.borderBottomWidth) || 0)
    textarea.style.height = "auto"
    textarea.style.height = `${textarea.scrollHeight + border}px`
  }

  createEffect(
    () => [value(), canEdit()] as const,
    () => {
      queueMicrotask(resize)
    }
  )

  const instanceId = createUniqueId()
  const editorId = `tweet-draft-${instanceId}`
  const hintId = `tweet-draft-hint-${instanceId}`

  const canCollapse = createMemo(
    () => status() === "sent" || status() === "discarded" || handedOffToDevice()
  )
  const collapse = createApprovalCollapse(canCollapse, () => props.cardId)

  const targetContextBlock = () => (
    <Show
      when={
        action() === "reply" ||
        action() === "quote" ||
        action() === "repost" ||
        (action() === "dm" && !!recipient())
      }
    >
      <div
        class="mt-2.5 rounded-md border border-border/70 bg-muted/30 px-3 py-2 text-xs text-muted-foreground"
        data-tweet-target-context="true"
      >
        <div class="flex flex-wrap items-center justify-between gap-2">
          <span class="inline-flex items-center gap-1.5 font-medium text-foreground/90">
            <Show when={action() === "reply"}>
              <CornerUpLeft size={12} aria-hidden="true" />
              {targetAuthor()
                ? t(msg("Replying to {{author}}"), { author: targetAuthor() })
                : t(msg("Replying to post"))}
            </Show>
            <Show when={action() === "quote"}>
              <Quote size={12} aria-hidden="true" />
              {targetAuthor()
                ? t(msg("Quoting {{author}}"), { author: targetAuthor() })
                : t(msg("Quoting post"))}
            </Show>
            <Show when={action() === "repost"}>
              <Repeat2 size={12} aria-hidden="true" />
              {targetAuthor()
                ? t(msg("Reposting {{author}}"), { author: targetAuthor() })
                : t(msg("Reposting post"))}
            </Show>
            <Show when={action() === "dm"}>
              <Mail size={12} aria-hidden="true" />
              {t(msg("Direct message to {{recipient}}"), {
                recipient: recipient(),
              })}
            </Show>
          </span>
          <Show when={targetContextLink()}>
            <OpenInXButton
              target={targetContextLink}
              label={t(msg("View post"))}
              compact
            />
          </Show>
        </div>
        <Show when={targetExcerpt()}>
          {(excerpt) => (
            <p class="mt-1 line-clamp-3 whitespace-pre-wrap break-words text-xs text-muted-foreground">
              {excerpt()}
            </p>
          )}
        </Show>
      </div>
    </Show>
  )

  const decidedView = () => (
    <DecidedApprovalShell
      expanded={collapse.expanded}
      onToggle={collapse.toggle}
      dataToolApproval={props.cardId}
      dataToolApprovalKind="x"
      titleDataAttr
      statusRef={(el) => props.setStatusRef?.(el)}
      headerAction={
        <Show when={sentOpenLink()}>
          <OpenInXButton target={sentOpenLink} compact />
        </Show>
      }
      icon={<ConnectorLogo provider="x" size={22} class="shrink-0" />}
      title={actionTitle()}
      subtitle={account() || undefined}
      outcome={
        <Show
          when={status() === "sent"}
          fallback={
            <Show
              when={handedOffToDevice()}
              fallback={
                <>
                  <X size={13} class="mt-0.5 shrink-0" aria-hidden="true" />
                  {t(msg("Not sent. Nothing was posted to X."))}
                </>
              }
            >
              <Check size={13} class="mt-0.5 shrink-0" aria-hidden="true" />
              {t(msg("Draft ready on your device to review and send."))}
            </Show>
          }
        >
          <Check size={13} class="mt-0.5 shrink-0" aria-hidden="true" />
          {account()
            ? t(msg("Posted as {{account}}"), { account: account() })
            : t(msg("Posted to X"))}
        </Show>
      }
    >
      {targetContextBlock()}
      <Show when={serverText()}>
        <p
          id={editorId}
          class={cn(
            "mt-2 whitespace-pre-wrap break-words rounded-md bg-muted/40 px-3 py-2 text-[15px] leading-snug",
            status() === "discarded"
              ? "text-muted-foreground"
              : "text-foreground"
          )}
          data-tweet-text
        >
          {serverText()}
        </p>
      </Show>
      <TweetMediaList media={media} attachmentCount={attachmentCount} />
    </DecidedApprovalShell>
  )

  return (
    <Show when={!collapse.collapsible()} fallback={decidedView()}>
      <div
        class="my-2 w-full min-w-0 max-w-full rounded-lg border border-border bg-card p-4"
        data-tweet-card={props.cardId}
        data-tweet-status={status()}
        data-tweet-action={action()}
        data-tool-approval={props.cardId}
        data-tool-approval-kind="x"
        data-tap-only="true"
      >
        <div
          class="flex flex-wrap items-start justify-between gap-2"
          data-tweet-header
        >
          <div class="flex min-w-0 flex-1 items-center gap-2.5">
            <ConnectorLogo provider="x" size={24} class="shrink-0" />
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <h3
                  class="text-sm font-medium leading-tight text-foreground [overflow-wrap:anywhere]"
                  data-tool-approval-title
                >
                  {actionTitle()}
                </h3>
                <Show when={account()}>
                  {(handle) => (
                    <span
                      class="truncate text-xs text-muted-foreground"
                      data-tweet-account
                    >
                      {handle()}
                    </span>
                  )}
                </Show>
              </div>
              <p
                class="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground"
                data-tweet-status-line
              >
                <Show when={busy()}>
                  <Loader2
                    size={12}
                    class="animate-spin shrink-0"
                    aria-hidden="true"
                  />
                </Show>
                <span
                  class={cn(
                    "inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium",
                    statusBadge().tone
                  )}
                  data-tweet-status-badge
                >
                  {statusBadge().label}
                </span>
                <Show
                  when={
                    writeApprovalMode() === "allow_autonomous" &&
                    (status() === "draft" || status() === "pending_approval")
                  }
                >
                  <span
                    class="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground"
                    data-tweet-policy-mode="allow_autonomous"
                  >
                    <Sparkles size={10} aria-hidden="true" />
                    <T>Autonomous mode</T>
                  </span>
                </Show>
                <Show
                  when={
                    requireUserPresence() &&
                    (status() === "draft" || status() === "pending_approval")
                  }
                >
                  <span
                    class="inline-flex items-center gap-1 text-[11px] text-muted-foreground"
                    data-tweet-user-presence="true"
                  >
                    <Lock size={10} aria-hidden="true" />
                    <T>Device verification</T>
                  </span>
                </Show>
              </p>
            </div>
          </div>
          <Show when={sentOpenLink()}>
            <OpenInXButton target={sentOpenLink} compact />
          </Show>
        </div>

        {targetContextBlock()}

        <Show when={action() !== "repost"}>
          <div class="mt-3">
            <Show
              when={canEdit()}
              fallback={
                <Show when={finalText() || serverText()}>
                  <p
                    id={editorId}
                    class={cn(
                      "whitespace-pre-wrap break-words rounded-md bg-muted/40 px-3 py-2 text-[15px] leading-snug",
                      status() === "discarded" ||
                        status() === "expired" ||
                        status() === "failed"
                        ? "text-muted-foreground"
                        : "text-foreground"
                    )}
                    data-tweet-text
                  >
                    {decided() ? serverText() : finalText()}
                  </p>
                </Show>
              }
            >
              <label for={editorId} class="sr-only">
                <T>Post text</T>
              </label>
              <textarea
                ref={(el: HTMLTextAreaElement) => {
                  textarea = el
                  queueMicrotask(resize)
                }}
                id={editorId}
                rows={2}
                value={value()}
                onInput={(event) => {
                  props.setDraft(event.currentTarget.value)
                  resize()
                }}
                onKeyDown={(event) => {
                  if (isComposingKey(event)) return
                  if (event.key === "Escape" && edited()) {
                    event.preventDefault()
                    props.setDraft(undefined)
                  }
                }}
                aria-describedby={hintId}
                aria-invalid={
                  validation().isEmpty || validation().isTooLong
                    ? "true"
                    : undefined
                }
                spellcheck
                class="block field-sizing-content max-h-[50vh] min-h-[4.5rem] w-full resize-none overflow-y-auto whitespace-pre-wrap [overflow-wrap:anywhere] rounded-md border border-border bg-muted/40 px-3 py-2 text-base leading-snug text-foreground caret-foreground sm:text-[15px] transition-colors hover:border-ring/50 touch:focus-visible:border-ring focus-visible:bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
                data-tweet-text
              />
            </Show>

            <Show when={canEdit() || status() === "loading"}>
              <div
                id={hintId}
                class="mt-1.5 flex min-h-5 flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-muted-foreground"
              >
                <span>
                  <Show
                    when={canEdit()}
                    fallback={
                      <Show when={status() === "loading"}>
                        <T>Loading draft…</T>
                      </Show>
                    }
                  >
                    <span class="inline-flex flex-wrap items-center gap-x-1">
                      <Show
                        when={validation().isEmpty}
                        fallback={
                          <Show
                            when={validation().isTooLong}
                            fallback={
                              <Show
                                when={edited()}
                                fallback={
                                  <>
                                    <span class="pointer-coarse:hidden">
                                      <T>
                                        Click the draft to edit before posting.
                                      </T>
                                    </span>
                                    <span class="hidden pointer-coarse:inline">
                                      <T>
                                        Tap the draft to edit before posting.
                                      </T>
                                    </span>
                                  </>
                                }
                              >
                                <T>Edited</T>
                              </Show>
                            }
                          >
                            <span class="text-destructive">
                              <T>Too long for X. Shorten it to post.</T>
                            </span>
                          </Show>
                        }
                      >
                        <T>Write a post or attach media to continue.</T>
                      </Show>
                      <Show when={edited()}>
                        <span aria-hidden="true">·</span>
                        <button
                          type="button"
                          class="inline-flex min-h-11 items-center rounded-sm underline underline-offset-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-6"
                          onClick={() => props.setDraft(undefined)}
                        >
                          <T>Undo changes</T>
                        </button>
                      </Show>
                    </span>
                  </Show>
                </span>
                <Show when={canEdit()}>
                  <span
                    class={cn(
                      "tabular-nums",
                      validation().isTooLong
                        ? "font-medium text-destructive"
                        : validation().remaining <= 20
                          ? "text-amber-600 dark:text-amber-400"
                          : "text-muted-foreground"
                    )}
                    aria-live="polite"
                    data-tweet-char-count
                  >
                    {`${validation().weightedLength} / ${maxLength()}`}
                  </span>
                </Show>
              </div>
            </Show>
          </div>
        </Show>

        <TweetMediaList media={media} attachmentCount={attachmentCount} />

        <Show when={validation().disconnected && !decided()}>
          <p
            class="mt-3 flex items-start gap-1.5 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive"
            role="alert"
            data-tweet-disconnected
          >
            <ShieldAlert size={14} class="mt-0.5 shrink-0" aria-hidden="true" />
            <T>
              Your local X connection on this device is disconnected. Reconnect
              your X account on this device to post.
            </T>
          </p>
        </Show>

        <Show
          when={
            !validation().disconnected &&
            validation().missingAccount &&
            status() === "pending_approval" &&
            !!props.presentation()
          }
        >
          <p
            class="mt-3 flex items-start gap-1.5 text-xs text-muted-foreground"
            data-tweet-missing-account
          >
            <Info size={13} class="mt-0.5 shrink-0" aria-hidden="true" />
            <T>
              Ditto couldn't confirm which X account this posts from, so it
              can't be sent yet.
            </T>
          </p>
        </Show>

        <Show when={props.decisionError() && !decided()}>
          <p class="mt-2 text-xs text-destructive" role="alert">
            {props.decisionError()}
          </p>
        </Show>

        <div class="mt-3 flex flex-wrap items-center gap-2" aria-live="polite">
          <Show
            when={
              status() === "draft" ||
              status() === "pending_approval" ||
              status() === "loading" ||
              busy()
            }
          >
            <Button
              size="sm"
              class="min-h-11 sm:min-h-9"
              onClick={() => props.onSend()}
              disabled={!validation().canSend || busy()}
              data-tweet-send
            >
              <Show
                when={status() === "sending"}
                fallback={primaryButtonLabel()}
              >
                <Loader2 size={14} class="animate-spin" aria-hidden="true" />{" "}
                <T>Posting…</T>
              </Show>
            </Button>
            <Button
              size="sm"
              variant="ghost"
              class="min-h-11 sm:min-h-9"
              onClick={() => props.onDiscard()}
              disabled={
                (status() !== "pending_approval" && status() !== "draft") ||
                busy()
              }
              data-tweet-discard
            >
              <Show
                when={status() === "discarding"}
                fallback={<T>Don't send</T>}
              >
                <Loader2 size={14} class="animate-spin" aria-hidden="true" />
                <span class="sr-only">
                  <T>Discarding…</T>
                </span>
              </Show>
            </Button>
          </Show>

          <Show when={status() === "load-error"}>
            <span class="text-sm text-muted-foreground">
              <T>Couldn't load this X draft.</T>
            </span>
            <Show when={props.onReload}>
              {(reload) => (
                <Button
                  size="sm"
                  variant="outline"
                  class="min-h-11 sm:min-h-9"
                  onClick={() => reload()()}
                >
                  <T>Try again</T>
                </Button>
              )}
            </Show>
          </Show>

          <Show when={status() === "unavailable"}>
            <span class="text-sm text-muted-foreground">
              <T>Only the account owner can post this to X.</T>
            </span>
          </Show>

          <Show when={status() === "failed"}>
            <div
              ref={(el: HTMLElement) => props.setStatusRef?.(el)}
              tabindex="-1"
              class="flex w-full flex-col gap-2 rounded-sm text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              data-tweet-outcome="failed"
            >
              <span
                class="flex items-start gap-1.5 text-destructive"
                role="alert"
              >
                <X size={14} class="mt-0.5 shrink-0" aria-hidden="true" />
                {props.decisionError() ||
                  t(
                    msg(
                      "Couldn't confirm this post on X. Check X before posting again."
                    )
                  )}
              </span>
              <Show when={props.errorRef?.()}>
                {(refId) => (
                  <span class="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
                    <T>Reference</T>{" "}
                    <code class="break-all font-mono">{refId()}</code>
                    <Show when={props.onCopyRef}>
                      {(copy) => (
                        <button
                          type="button"
                          class="inline-flex min-h-11 min-w-11 items-center justify-center rounded-sm hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-6 sm:min-w-6"
                          aria-label={t(msg("Copy reference"))}
                          onClick={() => copy()()}
                        >
                          <Copy size={12} aria-hidden="true" />
                        </button>
                      )}
                    </Show>
                  </span>
                )}
              </Show>
              <Show when={props.onReload}>
                {(reload) => (
                  <div>
                    <Button
                      size="sm"
                      variant="outline"
                      class="min-h-11 sm:min-h-9"
                      onClick={() => reload()()}
                    >
                      <RotateCcw size={14} aria-hidden="true" />{" "}
                      <T>Check again</T>
                    </Button>
                  </div>
                )}
              </Show>
            </div>
          </Show>

          <Show when={status() === "expired"}>
            <span
              ref={(el: HTMLElement) => props.setStatusRef?.(el)}
              tabindex="-1"
              class="flex items-start gap-1.5 rounded-sm text-sm text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              data-tweet-outcome="expired"
            >
              <X size={14} class="mt-0.5 shrink-0" aria-hidden="true" />
              <T>This draft expired. Nothing was posted to X.</T>
            </span>
          </Show>
        </div>
      </div>
    </Show>
  )
}

/**
 * Reusable standalone Tweet Draft Card for chat messages and cross-app
 * forwarding flows (`kind: "tweet_draft_card"`). Holds local draft edits and
 * moves through explicit approval (`draft` -> `pending_approval` -> `sending`
 * -> `sent` / `failed`), never auto-posting and never blindly double-posting
 * after an unconfirmed/ambiguous failure.
 */
export const TweetDraftCard: Component<{
  proposal: TweetDraftCardProposal
  localSessionConnected?: Accessor<boolean>
  xLocalStatus?: Accessor<XLocalStatus | undefined>
  onSubmitDraft?: (payload: {
    draftId: string
    action: TweetActionKind
    text: string
    account: string
    recipient?: string
    targetPostId?: string
    media: readonly TweetMediaItem[]
  }) => Promise<
    | { ok: true; result: unknown }
    | { ok: false; error: string; confirmedNotSent?: boolean }
  >
  /**
   * Authoritative status lookup for an ambiguous/unconfirmed attempt keyed by
   * `draftId`. Only when this returns `{ status: "not_sent" }` may the user
   * safely retry a previously unconfirmed send.
   */
  onCheckAttemptStatus?: (
    draftId: string
  ) => Promise<
    | { status: "sent"; result: unknown }
    | { status: "not_sent" }
    | { status: "unknown" }
  >
}> = (props) => {
  const t = useT()
  const { user } = useAuth()
  const uid = () => user()?.uid ?? ""
  const draftKeyFor = (id: string) =>
    `ditto:tweet-draft:v2:${JSON.stringify([uid(), id])}`
  // Where an earlier version kept the text, without its account.
  const unownedDraftKeyFor = (id: string) => `ditto:tweet-draft:${id}`
  // No account on purpose: it only says "check before posting again".
  const uncertainKeyFor = (id: string) =>
    `ditto:tweet-draft:${id}:attempt-uncertain`
  const readStoredDraft = (id: string): string | undefined => {
    try {
      if (typeof sessionStorage === "undefined") return undefined
      const unowned = sessionStorage.getItem(unownedDraftKeyFor(id))
      if (unowned !== null && uid()) {
        sessionStorage.setItem(draftKeyFor(id), unowned)
        sessionStorage.removeItem(unownedDraftKeyFor(id))
      }
      return sessionStorage.getItem(draftKeyFor(id)) ?? undefined
    } catch {
      return undefined
    }
  }
  const readStoredAttemptUncertain = (id: string): boolean => {
    try {
      return (
        typeof sessionStorage !== "undefined" &&
        sessionStorage.getItem(uncertainKeyFor(id)) === "true"
      )
    } catch {
      return false
    }
  }
  const writeStoredDraft = (id: string, value: string | undefined) => {
    try {
      if (typeof sessionStorage === "undefined") return
      if (value === undefined) sessionStorage.removeItem(draftKeyFor(id))
      else sessionStorage.setItem(draftKeyFor(id), value)
    } catch {
      // Keep editing available when session storage is unavailable.
    }
  }
  const writeStoredAttemptUncertain = (id: string, uncertain: boolean) => {
    try {
      if (typeof sessionStorage === "undefined") return
      if (uncertain) sessionStorage.setItem(uncertainKeyFor(id), "true")
      else sessionStorage.removeItem(uncertainKeyFor(id))
    } catch {
      // Keep state transitions available when session storage is unavailable.
    }
  }
  const clearStoredDraftState = (id: string) => {
    writeStoredDraft(id, undefined)
    writeStoredAttemptUncertain(id, false)
  }

  const initialId = props.proposal.draftId
  const initialUncertain = readStoredAttemptUncertain(initialId)
  const [draftText, setDraftTextSignal] = createSignal<string | undefined>(
    readStoredDraft(initialId)
  )
  const [attemptUncertain, setAttemptUncertainSignal] =
    createSignal(initialUncertain)
  const [status, setStatus] = createSignal<TweetCardStatus>(
    initialUncertain ? "failed" : props.proposal.status
  )
  const [result, setResult] = createSignal<unknown>(undefined)
  const [errorText, setErrorText] = createSignal(
    initialUncertain
      ? t(msg("Couldn't confirm this post on X. Check X before retrying."))
      : ""
  )
  const [checkingAttempt, setCheckingAttempt] = createSignal(false)

  const setDraftText = (value: string | undefined) => {
    setDraftTextSignal(value)
    writeStoredDraft(props.proposal.draftId, value)
  }
  const setAttemptUncertain = (
    uncertain: boolean,
    id = props.proposal.draftId
  ) => {
    setAttemptUncertainSignal(uncertain)
    writeStoredAttemptUncertain(id, uncertain)
  }

  let loadedDraftId = initialId
  let loadedUid = untrack(uid)
  createEffect(
    () => [props.proposal.draftId, props.proposal.status, uid()] as const,
    ([nextId, nextProposalStatus, nextUid]) => {
      if (nextId === loadedDraftId && nextUid === loadedUid) return
      loadedDraftId = nextId
      loadedUid = nextUid
      const uncertain = readStoredAttemptUncertain(nextId)
      setDraftTextSignal(readStoredDraft(nextId))
      setAttemptUncertainSignal(uncertain)
      setStatus(uncertain ? "failed" : nextProposalStatus)
      setResult(undefined)
      setErrorText(
        uncertain
          ? t(msg("Couldn't confirm this post on X. Check X before retrying."))
          : ""
      )
      setCheckingAttempt(false)
    }
  )

  const presentation = createMemo<SendPresentation>(() => ({
    kind: "tweet_send",
    provider: "x",
    action: props.proposal.action,
    account: props.proposal.account ?? undefined,
    recipient: props.proposal.recipient ?? undefined,
    text: props.proposal.text,
    media: props.proposal.media,
    attachments: props.proposal.media.length,
    targetPostId: props.proposal.targetPostId ?? undefined,
    targetAuthor: props.proposal.targetAuthor ?? undefined,
    targetExcerpt: props.proposal.targetExcerpt ?? undefined,
    maxLength:
      props.proposal.maxLength ??
      (props.proposal.action === "dm" ? X_DM_MAX_CHARS : X_DEFAULT_MAX_CHARS),
    editable: props.proposal.action !== "repost",
    editableFields: props.proposal.action !== "repost" ? ["text"] : [],
    readOnly: props.proposal.action === "repost" ? "repost" : undefined,
    standingApprovalDisabled: true,
    openTarget: props.proposal.openTarget ?? undefined,
  }))

  const lifecycle = createMemo<TweetApprovalLifecycleState>(() => {
    switch (status()) {
      case "draft":
      case "pending_approval":
        return "pending"
      case "sending":
        return "approving"
      case "discarding":
        return "rejecting"
      case "sent":
        return "applied"
      case "discarded":
        return "rejected"
      case "expired":
        return "expired"
      case "failed":
        return "failed"
      default:
        return "pending"
    }
  })

  const handleSend = () => {
    // Never invoke onSubmitDraft again while a prior attempt's outcome is
    // uncertain; require an authoritative status check confirming it did not post.
    if (attemptUncertain()) return
    // Two-step safety for raw drafts: first tap moves draft -> pending_approval
    // so the user reviews exact final text, media, and account; second tap
    // invokes the approval-gated send callback.
    if (status() === "draft") {
      setErrorText("")
      setStatus("pending_approval")
      return
    }
    if (status() !== "pending_approval") return
    if (!props.onSubmitDraft) {
      setErrorText(
        t(
          msg(
            "X write actions are not connected on this device yet. Connect your X account to post."
          )
        )
      )
      setAttemptUncertain(false)
      setStatus("failed")
      return
    }
    const submitDraftId = props.proposal.draftId
    const text = (draftText() ?? props.proposal.text).trim()
    setStatus("sending")
    setErrorText("")
    void props
      .onSubmitDraft({
        draftId: submitDraftId,
        action: props.proposal.action,
        text,
        account: normalizeXHandle(props.proposal.account),
        recipient: normalizeXHandle(props.proposal.recipient) || undefined,
        targetPostId: props.proposal.targetPostId ?? undefined,
        media: props.proposal.media,
      })
      .then((res) => {
        if (res.ok) {
          clearStoredDraftState(submitDraftId)
          if (props.proposal.draftId !== submitDraftId) return
          setAttemptUncertainSignal(false)
          setResult(res.result)
          setStatus("sent")
        } else {
          // Fail closed: only an explicit confirmedNotSent === true may unlock
          // a retry without checking authoritative status first.
          const uncertain = res.confirmedNotSent !== true
          writeStoredAttemptUncertain(submitDraftId, uncertain)
          if (props.proposal.draftId !== submitDraftId) return
          setAttemptUncertainSignal(uncertain)
          setErrorText(res.error)
          setStatus("failed")
        }
      })
      .catch(() => {
        // Lost confirmation: the post may already have been published on X.
        // Lock retries across remounts/reloads until an authoritative lookup
        // proves it was not sent.
        writeStoredAttemptUncertain(submitDraftId, true)
        if (props.proposal.draftId !== submitDraftId) return
        setAttemptUncertainSignal(true)
        setErrorText(
          t(msg("Couldn't confirm this post on X. Check X before retrying."))
        )
        setStatus("failed")
      })
  }

  const handleReload = () => {
    if (!attemptUncertain()) {
      setErrorText("")
      setStatus("pending_approval")
      return
    }
    if (!props.onCheckAttemptStatus || checkingAttempt()) return
    const checkDraftId = props.proposal.draftId
    setCheckingAttempt(true)
    void props
      .onCheckAttemptStatus(checkDraftId)
      .then((checked) => {
        if (checked.status === "sent") {
          clearStoredDraftState(checkDraftId)
          if (props.proposal.draftId !== checkDraftId) return
          setAttemptUncertainSignal(false)
          setErrorText("")
          setResult(checked.result)
          setStatus("sent")
        } else if (checked.status === "not_sent") {
          writeStoredAttemptUncertain(checkDraftId, false)
          if (props.proposal.draftId !== checkDraftId) return
          setAttemptUncertainSignal(false)
          setErrorText("")
          setStatus("pending_approval")
        } else {
          if (props.proposal.draftId !== checkDraftId) return
          setErrorText(
            t(msg("Couldn't confirm this post on X. Check X before retrying."))
          )
        }
      })
      .catch(() => {
        if (props.proposal.draftId !== checkDraftId) return
        setErrorText(
          t(msg("Couldn't confirm this post on X. Check X before retrying."))
        )
      })
      .finally(() => {
        if (props.proposal.draftId === checkDraftId) setCheckingAttempt(false)
      })
  }

  return (
    <TweetCard
      cardId={props.proposal.draftId}
      state={lifecycle}
      explicitStatus={status}
      presentation={presentation}
      action={props.proposal.action}
      placeholderText={() => props.proposal.text}
      result={result}
      draft={draftText}
      setDraft={setDraftText}
      decisionError={errorText}
      localSessionConnected={props.localSessionConnected}
      xLocalStatus={props.xLocalStatus}
      onSend={handleSend}
      onDiscard={() => {
        clearStoredDraftState(props.proposal.draftId)
        setAttemptUncertainSignal(false)
        setStatus("discarded")
      }}
      onReload={
        !attemptUncertain() || props.onCheckAttemptStatus
          ? handleReload
          : undefined
      }
    />
  )
}
