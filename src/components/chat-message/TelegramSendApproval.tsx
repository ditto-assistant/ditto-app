import { SendAttachments } from "./SendAttachments"
import { useSendProgress } from "./SendProgress"
import {
  Check,
  Copy,
  CornerUpLeft,
  Info,
  Loader2,
  Paperclip,
  RotateCcw,
  ShieldAlert,
  X,
} from "lucide-solid"
import { createEffect, createMemo, createUniqueId, Show } from "solid-js"
import type { Accessor, Component } from "solid-js"
import type { JSX } from "@solidjs/web"
import { z } from "zod"
import type { ToolApprovalDelivery } from "@/api/chatToolApprovals"
import type { SendPresentation } from "@/api/sendPresentation"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { Button } from "@/components/ui/button"
import { msg, T, useT } from "@/i18n"
import { isComposingKey } from "@/lib/isComposingKey"
import {
  chatTooLong,
  containsDiscordMassMention,
  sendBytes,
  sendLength,
  withoutDiscordEmails,
} from "@/lib/sendEdit"
import { cn } from "@/lib/utils"
import type { ResolvedChatAppLink } from "@/lib/chatAppLinks"
import {
  createApprovalCollapse,
  DecidedApprovalShell,
} from "./CollapsibleApprovalCard"
import { OpenInChatAppButton } from "./OpenInChatAppButton"

/**
 * Bespoke approval cards for every connected chat app (Discord, GroupMe,
 * Slack, Telegram, WhatsApp, Google Messages, TeamSnap), matching the calm
 * draft-and-send style of EmailSendApproval and the SMS/Telegram cards.
 *
 * Everything shown comes from the server row's `presentation`, never the chat
 * envelope. The draft and decision state live in the parent card, so a refetch
 * or remount never loses what the person typed. Sends remain tap-only.
 */

export type TelegramPresentation = SendPresentation

/** Every chat app drawn by this card, keyed by the presentation's provider. */
export const CHAT_SEND_APPS: Readonly<Record<string, string>> = {
  discord: "Discord",
  groupme: "GroupMe",
  slack: "Slack",
  telegram: "Telegram",
  whatsapp: "WhatsApp",
  googlemessages: "Google Messages",
  teamsnap: "TeamSnap",
}

export type TelegramCardState =
  | "loading"
  | "pending"
  | "approving"
  | "rejecting"
  | "applied"
  | "rejected"
  | "failed"
  | "expired"
  | "unavailable"
  | "load-error"

/** Characters as the server counts them (Unicode code points, trimmed). */
export const telegramLength = sendLength

/** A confirmed receipt: Telegram/WhatsApp/Slack/Google Messages returned the sent message as the account's own. */
export function telegramSendConfirmed(result: unknown): boolean {
  return (
    !!result &&
    typeof result === "object" &&
    "status" in result &&
    result.status === "succeeded" &&
    "is_from_self" in result &&
    result.is_from_self === true
  )
}

// The live relay acknowledges a phone send. It has no carrier delivery report
// and uses a different receipt shape than the cloud connector.
const desktopGoogleReceipt = z.object({
  sent: z.literal(true),
  source: z.literal("desktop_live"),
  operation_id: z.string().trim().min(1),
  account_id: z.string().trim().min(1),
  channel_id: z.string().trim().min(1),
  status: z.undefined().optional(),
  queued: z.literal(false).optional(),
  message: z.object({
    id: z.string().trim().min(1),
    nonce: z.string(),
    accountId: z.string(),
    channelId: z.string(),
    author: z.object({ isSelf: z.literal(true) }),
    status: z.undefined().optional(),
    queued: z.literal(false).optional(),
  }),
})

/** Provider-aware confirmation check across all 7 chat apps. */
export function chatSendConfirmed(
  provider: string,
  result: unknown,
  delivery?: ToolApprovalDelivery
): boolean {
  switch (provider) {
    case "googlemessages": {
      if (!result || typeof result !== "object") return false
      if (!("source" in result) || result.source !== "desktop_live") {
        return telegramSendConfirmed(result)
      }
      const parsed = desktopGoogleReceipt.safeParse(result)
      if (!parsed.success) return false
      const { account_id, channel_id, operation_id, message } = parsed.data
      return (
        message.accountId === account_id &&
        message.channelId === channel_id &&
        message.nonce === operation_id
      )
    }
    case "discord":
      return (
        !!result &&
        typeof result === "object" &&
        "sent" in result &&
        result.sent === true
      )
    case "groupme":
      if (delivery) return delivery.status === "delivered"
      return (
        !!result &&
        typeof result === "object" &&
        "status" in result &&
        result.status === "succeeded"
      )
    case "teamsnap":
      return (
        !!result &&
        typeof result === "object" &&
        "status" in result &&
        result.status === "succeeded"
      )
    default:
      return telegramSendConfirmed(result)
  }
}

const discordTargets = z
  .array(
    z.object({
      user_id: z.string().regex(/^[1-9][0-9]{14,19}$/),
      label: z.string().regex(/^@[^@\r\n]+$/),
    })
  )
  .min(1)
  .max(10)

export const TelegramSendApproval: Component<{
  state: Accessor<TelegramCardState>
  artifacts?: unknown
  presentation: Accessor<TelegramPresentation | undefined>
  /** The app, until the presentation says (from the held tool's name). */
  provider?: string
  /** The envelope's draft, shown read-only until the server row loads. */
  literalAtNames?: Accessor<boolean>
  discordTargets?: Accessor<unknown>
  placeholderText: Accessor<string>
  result: Accessor<unknown>
  /** Whether the app confirmed the send; defaults to the provider's receipt check. */
  confirmed?: Accessor<boolean>
  /** Durable provider-side delivery state when tracked (GroupMe). */
  delivery?: Accessor<ToolApprovalDelivery | undefined>
  /** Support reference for a failed delivery. */
  deliveryRef?: Accessor<string | undefined>
  onCopyRef?: () => void
  onRetryDelivery?: () => void
  retrying?: Accessor<boolean>
  checkingDelivery?: Accessor<boolean>
  draft: Accessor<string | undefined>
  setDraft: (value: string | undefined) => void
  decisionError: Accessor<string>
  /** The server refused this send for good (a new draft is needed). */
  refused?: Accessor<boolean>
  /** What the server would send now is not on the screen, so neither Send nor
   * Save draft goes out. */
  blocked?: Accessor<boolean>
  /** The server closed the request before anything was sent. */
  closedNotRun?: Accessor<boolean>
  onSend: () => void
  onDiscard: () => void
  onReload: () => void
  setStatusRef: (el: HTMLElement) => void
  approvalId: string
  /** Optional resolved deep link / web URL to open this conversation in the target app. */
  openTarget?: Accessor<ResolvedChatAppLink | null | undefined>
  footer?: JSX.Element
}> = (props) => {
  const t = useT()
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let textarea!: HTMLTextAreaElement

  const provider = () =>
    props.presentation()?.provider ?? props.provider ?? "telegram"
  const app = () => CHAT_SEND_APPS[provider()] ?? "Telegram"
  const serverText = () =>
    props.presentation()?.text ?? props.placeholderText() ?? ""
  // A row the server no longer lets the person edit shows and sends its own
  // text; a kept draft stays stored but is not what this card offers.
  const value = () =>
    props.presentation()?.editable === false
      ? serverText()
      : (props.draft() ?? serverText())
  // Exact trimmed text that Approve will transmit (and that is locked on screen
  // while sending so the card always shows the final text it will send).
  const finalText = () => value().trim()
  const invalidPreview = () => props.presentation()?.unlistedPageUrl === ""
  const pagePreview = () => {
    const url = props.presentation()?.unlistedPageUrl
    if (!url || props.state() !== "pending") return
    return finalText()
      .split(/\s+/)
      .some((word) => word.replace(/^[("“‘'`]+|[)”’`"'.,!?;:]+$/gu, "") === url)
      ? url
      : undefined
  }
  const edited = () => {
    const draft = props.draft()
    return draft !== undefined && draft.trim() !== serverText().trim()
  }
  const maxLength = () => props.presentation()?.maxLength ?? 4096
  const length = createMemo(() => telegramLength(value()))
  const empty = () => length() === 0
  const maxBytes = () => props.presentation()?.maxBytes ?? 0
  const tooLong = () => chatTooLong(value(), maxLength(), maxBytes())
  const massMention = () =>
    provider() === "discord" && containsDiscordMassMention(value())
  const rawPing = () =>
    provider() === "discord" && /<@[!&]?[0-9]+>/.test(value())
  const hasAtName = () =>
    provider() === "discord" &&
    !massMention() &&
    !rawPing() &&
    /@[^\s@]/u.test(withoutDiscordEmails(value()))
  const webhook = () =>
    provider() === "discord" && props.presentation()?.readOnly === "mentions"
  const targets = createMemo(() => {
    if (!webhook() || props.presentation()?.editable !== false) return ""
    const result = discordTargets.safeParse(props.discordTargets?.())
    if (!result.success) return ""
    const ids = new Set<string>()
    let rest = finalText()
    for (const person of result.data) {
      const parts = finalText().split(person.label)
      const before = parts[0] ?? ""
      const after = parts[1] ?? ""
      if (
        ids.has(person.user_id) ||
        parts.length !== 2 ||
        !rest.includes(person.label) ||
        (before && !" \t\n([,".includes(before.slice(-1))) ||
        (after &&
          !/^\.(?:[ \t\n]|$)/.test(after) &&
          !" \t\n,!?)]".includes(after.charAt(0)))
      )
        return ""
      ids.add(person.user_id)
      rest = rest.replace(person.label, " ")
    }
    if (/@[^\s@]/u.test(withoutDiscordEmails(rest))) return ""
    return result.data.map((m) => `${m.label} (${m.user_id})`).join(", ")
  })
  const invalidMention = () =>
    rawPing() ||
    (webhook() ? !targets() : hasAtName() && !props.literalAtNames?.())
  // Count only once it starts to matter, so a short note stays uncluttered.
  const showCount = () =>
    length() >= Math.floor(maxLength() * 0.8) ||
    (maxBytes() > 0 && sendBytes(value()) >= Math.floor(maxBytes() * 0.8))

  const canEdit = () =>
    props.state() === "pending" &&
    !invalidPreview() &&
    !!props.presentation()?.editable
  const decided = () =>
    props.state() === "applied" ||
    props.state() === "rejected" ||
    props.state() === "failed" ||
    props.state() === "expired"
  const busy = () =>
    props.state() === "approving" || props.state() === "rejecting"
  // Send needs a destination the server could name, or prove is the
  // person's own Saved Messages. An unnamed chat is never send-ready: a wrong
  // chat is the one mistake this card exists to prevent.
  const recipientKnown = () => {
    const p = props.presentation()
    return !!p?.recipientIsSelf || !!p?.recipient?.trim()
  }
  const recipientMissing = () => !!props.presentation() && !recipientKnown()
  const canSend = () =>
    props.state() === "pending" &&
    !invalidPreview() &&
    !props.refused?.() &&
    !props.blocked?.() &&
    !empty() &&
    !tooLong() &&
    !massMention() &&
    !invalidMention() &&
    !!props.presentation() &&
    recipientKnown()

  const recipient = () => {
    const p = props.presentation()
    if (p?.recipientIsSelf) {
      switch (provider()) {
        case "whatsapp":
        case "googlemessages":
          return t(msg("Message yourself"))
        case "slack":
          return t(msg("Your direct message to yourself"))
        default:
          return t(msg("Saved Messages"))
      }
    }
    return p?.recipient?.trim() || t(msg("Recipient not confirmed"))
  }

  const channelContext = () => {
    const channel = props.presentation()?.channel?.trim()
    if (!channel || channel === recipient()) return ""
    return channel
  }

  const accountLabel = () => props.presentation()?.account?.trim() || ""

  const channelFieldLabel = () => {
    switch (provider()) {
      case "discord":
        return t(msg("Server"))
      case "teamsnap":
        return t(msg("Team"))
      case "slack":
        return t(msg("Workspace"))
      default:
        return t(msg("Channel"))
    }
  }

  const hasDestinationRows = () => !!channelContext() || !!accountLabel()

  const delivery = () => props.delivery?.()

  const sent = () =>
    props.state() === "applied" &&
    (props.confirmed
      ? props.confirmed()
      : chatSendConfirmed(provider(), props.result(), delivery()))

  const review = useSendProgress(() => ({
    id: props.approvalId,
    state: props.state(),
    confirmed: sent(),
    failedDelivery: delivery()?.status === "failed",
    app: app(),
    destination: [recipient(), channelContext()].filter(Boolean).join(" · "),
  }))

  // The message itself can't be changed here (Slack blocks, GroupMe reminder
  // or mentions); it is shown and sent exactly as drafted.
  const readOnlyReason = () => {
    if (props.state() !== "pending") return ""
    const reason = props.presentation()?.readOnly
    if (!reason) return ""
    if (reason === "reminder") {
      return t(
        msg(
          "Availability reminders are sent with their exact preview text and can't be edited here."
        )
      )
    }
    if (webhook()) {
      return t(
        msg("Discord will post this exact text through a server webhook.")
      )
    }
    if (reason === "mentions") {
      return t(
        msg(
          "This message includes GroupMe mentions tied to the text, so it's sent exactly as drafted."
        )
      )
    }
    return t(
      msg(
        "This message has formatting that can't be edited here. It's sent exactly as drafted."
      )
    )
  }

  const draftStatusLine = () => {
    const p = props.presentation()
    switch (provider()) {
      case "telegram":
        return t(msg("Draft · Telegram message"))
      case "discord":
        if (p?.isReply) return t(msg("Draft · Discord reply"))
        if (p?.destinationKind === "channel")
          return t(msg("Draft · Discord channel message"))
        if (p?.destinationKind === "dm")
          return t(msg("Draft · Discord direct message"))
        return t(msg("Draft · Discord message"))
      case "groupme":
        if (p?.readOnly === "reminder")
          return t(msg("Draft · GroupMe availability reminder"))
        if (p?.destinationKind === "group")
          return t(msg("Draft · GroupMe group message"))
        if (p?.destinationKind === "dm")
          return t(msg("Draft · GroupMe direct message"))
        return t(msg("Draft · GroupMe message"))
      case "teamsnap":
        if (p?.destinationKind === "discussion" || p?.isReply)
          return t(msg("Draft · TeamSnap discussion reply"))
        if (p?.destinationKind === "team")
          return t(msg("Draft · TeamSnap team discussion"))
        return t(msg("Draft · TeamSnap message"))
      default:
        return t(msg("Draft · {{app}} message"), { app: app() })
    }
  }

  const statusLine = () => {
    switch (props.state()) {
      case "approving":
        return t(msg("Sending…"))
      case "rejecting":
        return t(msg("Discarding…"))
      case "applied":
        if (delivery()?.status === "failed") return t(msg("Not delivered"))
        return sent() ? t(msg("Sent")) : t(msg("Delivery not confirmed"))
      case "rejected":
        return t(msg("Not sent"))
      case "expired":
        return t(msg("Expired"))
      case "failed":
        if (props.closedNotRun?.()) return t(msg("Closed"))
        if (delivery()?.status === "failed") return t(msg("Not delivered"))
        // The footer says to check the chat: a failed row carries no
        // receipt proving nothing went out.
        return t(msg("Delivery not confirmed"))
      default:
        return draftStatusLine()
    }
  }

  // The field grows with the message so the whole draft is visible, and
  // re-fits when its width changes (a rotated phone, a resized window, a
  // sidebar opening). Engines with CSS `field-sizing: content` do all of
  // that themselves, border included, the same way the app's other
  // auto-growing fields do (useAutoResizeTextarea, ui/textarea). Elsewhere
  // it is measured here: under border-box the height must include the
  // border, or a short note gains a needless scrollbar. max-h-[60vh] still
  // caps a long message, which then scrolls inside the field.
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
  // Solid 2's split effect: the first function tracks, the second applies.
  // Any change to the text (typing, Undo, a restored draft, a refetch)
  // re-measures.
  createEffect(
    () => [value(), canEdit()] as const,
    () => {
      queueMicrotask(resize)
    }
  )
  // Width changes re-measure too. Only the width is compared, so the height
  // this writes cannot trigger it again.
  createEffect(
    () => canEdit(),
    (editing) => {
      if (
        !editing ||
        sizedByCss ||
        !textarea ||
        typeof ResizeObserver === "undefined"
      )
        return
      let width = -1
      const observer = new ResizeObserver((entries) => {
        const next = entries[0]?.contentRect.width
        if (next === undefined || Math.abs(next - width) < 0.5) return
        width = next
        resize()
      })
      observer.observe(textarea)
      return () => observer.disconnect()
    }
  )

  // Per card instance, not per approval: the same approval can be on screen
  // in two cards (two threads, a modal copy), and each label and hint must
  // point at its own field. The draft itself stays shared by account and
  // approval in ToolApprovalCard.
  const instanceId = createUniqueId()
  const messageId = `telegram-message-${instanceId}`
  const hintId = `telegram-message-hint-${instanceId}`

  const canCollapse = createMemo(() => {
    const outcome = delivery()
    if (outcome && outcome.status !== "delivered") return false
    return (
      (props.state() === "applied" && sent()) || props.state() === "rejected"
    )
  })
  const collapse = createApprovalCollapse(canCollapse, () => props.approvalId)

  const destinationRows = () => (
    <Show when={hasDestinationRows()}>
      <div
        class="mt-2 divide-y divide-border/60"
        data-chat-destination-details="true"
      >
        <Show when={accountLabel()}>
          {(account) => (
            <div class="grid grid-cols-[4.5rem_1fr] items-baseline gap-x-3 py-1.5">
              <span class="text-xs text-muted-foreground">
                <T>From</T>
              </span>
              <span
                class="min-w-0 break-words text-sm [overflow-wrap:anywhere]"
                data-chat-account
              >
                {account()}
              </span>
            </div>
          )}
        </Show>
        <Show when={channelContext()}>
          {(channel) => (
            <div class="grid grid-cols-[4.5rem_1fr] items-baseline gap-x-3 py-1.5">
              <span class="text-xs text-muted-foreground">
                {channelFieldLabel()}
              </span>
              <span
                class="min-w-0 break-words text-sm [overflow-wrap:anywhere]"
                data-chat-channel
              >
                {channel()}
              </span>
            </div>
          )}
        </Show>
      </div>
    </Show>
  )

  const decidedView = () => (
    <DecidedApprovalShell
      expanded={collapse.expanded}
      onToggle={collapse.toggle}
      dataToolApproval={props.approvalId}
      dataToolApprovalKind={provider()}
      dataTelegramOutcome={props.state()}
      dataDelivery={delivery()?.status}
      titleDataAttr
      statusRef={props.setStatusRef}
      headerAction={
        props.openTarget ? (
          <OpenInChatAppButton target={() => props.openTarget?.()} compact />
        ) : undefined
      }
      footer={props.footer}
      icon={<ConnectorLogo provider={provider()} size={24} class="shrink-0" />}
      title={recipient()}
      subtitle={channelContext() || undefined}
      outcome={
        <Show
          when={sent()}
          fallback={
            <>
              <X size={13} class="mt-0.5 shrink-0" aria-hidden="true" />
              {provider() === "telegram"
                ? t(msg("Not sent. Nothing went to Telegram."))
                : t(msg("Not sent. Nothing went to {{app}}."), {
                    app: app(),
                  })}
            </>
          }
        >
          <Check size={13} class="mt-0.5 shrink-0" aria-hidden="true" />
          {t(msg("Sent to {{recipient}}"), { recipient: recipient() })}
        </Show>
      }
    >
      {destinationRows()}
      <Show
        when={
          props.presentation()?.isReply || props.presentation()?.attachments
        }
      >
        <ul class="mb-3 mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <Show when={props.presentation()?.isReply}>
            <li class="flex items-center gap-1">
              <CornerUpLeft size={12} aria-hidden="true" />
              {provider() === "teamsnap" ? (
                <T>Reply in this discussion</T>
              ) : (
                <T>Reply to an earlier message</T>
              )}
            </li>
          </Show>
          <Show when={props.presentation()?.attachments}>
            {(count) => (
              <li class="flex items-center gap-1">
                <Paperclip size={12} aria-hidden="true" />
                {count() === 1
                  ? t(msg("1 file attached"))
                  : t(msg("{{count}} files attached"), { count: count() })}
              </li>
            )}
          </Show>
        </ul>
      </Show>
      <SendAttachments
        approvalId={props.approvalId}
        presentation={props.presentation()}
        artifacts={props.artifacts}
      />
      <p
        id={messageId}
        class={cn(
          "mt-2 whitespace-pre-wrap break-words rounded-md bg-muted/40 px-3 py-2 text-[15px] leading-snug",
          props.state() === "rejected"
            ? "text-muted-foreground"
            : "text-foreground"
        )}
        data-telegram-message
      >
        {serverText()}
      </p>
    </DecidedApprovalShell>
  )

  return review(() => (
    <Show when={!collapse.collapsible()} fallback={decidedView()}>
      <div
        class="my-2 rounded-lg border border-border bg-card p-4"
        data-tool-approval={props.approvalId}
        data-tool-approval-kind={provider()}
        data-tap-only="true"
        data-delivery={delivery()?.status}
      >
        <div class="flex items-center gap-3" data-chat-destination>
          <ConnectorLogo provider={provider()} size={28} class="shrink-0" />
          <div class="min-w-0 flex-1">
            <h3
              class="rounded-sm focus:outline-2 focus:outline-offset-2 focus:outline-ring font-medium leading-tight [overflow-wrap:anywhere]"
              data-tool-approval-title
            >
              {recipient()}
            </h3>
            <p
              class="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground"
              data-telegram-status
            >
              <Show when={busy()}>
                <Loader2 size={12} class="animate-spin" aria-hidden="true" />
              </Show>
              {statusLine()}
            </p>
          </div>
          <Show when={props.openTarget}>
            <OpenInChatAppButton target={() => props.openTarget?.()} compact />
          </Show>
        </div>

        {destinationRows()}

        <Show
          when={
            props.presentation()?.isReply || props.presentation()?.attachments
          }
        >
          <ul class="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <Show when={props.presentation()?.isReply}>
              <li class="flex items-center gap-1">
                <CornerUpLeft size={12} aria-hidden="true" />
                {provider() === "teamsnap" ? (
                  <T>Reply in this discussion</T>
                ) : (
                  <T>Reply to an earlier message</T>
                )}
              </li>
            </Show>
            <Show when={props.presentation()?.attachments}>
              {(count) => (
                <li class="flex items-center gap-1">
                  <Paperclip size={12} aria-hidden="true" />
                  {count() === 1
                    ? t(msg("1 file attached"))
                    : t(msg("{{count}} files attached"), { count: count() })}
                </li>
              )}
            </Show>
          </ul>
        </Show>
        <SendAttachments
          approvalId={props.approvalId}
          presentation={props.presentation()}
          artifacts={props.artifacts}
        />

        <div class="mt-3">
          <Show
            when={canEdit()}
            fallback={
              <p
                id={messageId}
                class={cn(
                  "whitespace-pre-wrap break-words rounded-md bg-muted/40 px-3 py-2 text-[15px] leading-snug",
                  props.state() === "rejected" ||
                    props.state() === "expired" ||
                    props.state() === "failed"
                    ? "text-muted-foreground"
                    : "text-foreground"
                )}
                data-telegram-message
              >
                {decided() ? serverText() : finalText()}
              </p>
            }
          >
            <label for={messageId} class="sr-only">
              <T>Message to send</T>
            </label>
            <textarea
              ref={(el: HTMLTextAreaElement) => {
                textarea = el
                queueMicrotask(resize)
              }}
              id={messageId}
              rows={1}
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
                } else if (
                  event.key === "Enter" &&
                  (event.metaKey || event.ctrlKey) &&
                  canSend()
                ) {
                  event.preventDefault()
                  props.onSend()
                }
              }}
              aria-describedby={hintId}
              aria-invalid={
                empty() || tooLong() || massMention() || invalidMention()
                  ? "true"
                  : undefined
              }
              spellcheck
              class="block field-sizing-content max-h-[60vh] min-h-11 w-full resize-none overflow-y-auto whitespace-pre-wrap [overflow-wrap:anywhere] rounded-md border border-border bg-muted/40 px-3 py-2 text-base leading-snug text-foreground caret-foreground sm:text-[15px] transition-colors hover:border-ring/50 touch:focus-visible:border-ring focus-visible:bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
              data-telegram-message
            />
          </Show>

          <Show when={props.state() === "pending" && targets()}>
            <p class="mt-2 break-words text-sm">
              <T>Discord accounts to mention</T> <bdi>{targets()}</bdi>
            </p>
          </Show>
          <Show when={props.state() === "pending" && invalidMention()}>
            <p role="alert" class="mt-2 text-sm text-destructive">
              <T>
                This draft cannot mention someone. Select the person in Discord
                or ask Ditto for a plain text draft without mentions.
              </T>
            </p>
          </Show>
          <Show
            when={
              props.state() === "pending" &&
              !webhook() &&
              hasAtName() &&
              !invalidMention()
            }
          >
            <p class="mt-2 text-sm text-muted-foreground">
              <T>These @names will appear as plain text.</T>
            </p>
          </Show>
          <Show when={props.state() === "pending" && invalidPreview()}>
            <p role="alert" class="mt-2 text-sm text-destructive">
              <T>
                Anyone with the link can view this copy. The link could not be
                verified. Choose “Don't send” and ask for a new draft.
              </T>
            </p>
          </Show>
          <Show when={pagePreview()}>
            {(url) => (
              <p class="mt-2 text-sm text-muted-foreground">
                <a
                  href={url()}
                  target="_blank"
                  rel="noopener noreferrer"
                  class="font-medium text-foreground underline underline-offset-2"
                >
                  <T>Preview page</T>
                </a>{" "}
                <T>
                  Anyone with the link can view this copy without signing in.
                </T>
              </p>
            )}
          </Show>
          <Show when={canEdit() || props.state() === "loading"}>
            <div
              id={hintId}
              class="mt-1.5 flex min-h-5 flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-muted-foreground"
            >
              <span>
                <Show
                  when={canEdit()}
                  fallback={
                    <Show when={props.state() === "loading"}>
                      <T>Loading the draft…</T>
                    </Show>
                  }
                >
                  <span class="inline-flex flex-wrap items-center gap-x-1">
                    <Show
                      when={empty()}
                      fallback={
                        <Show
                          when={massMention()}
                          fallback={
                            <Show
                              when={tooLong()}
                              fallback={
                                <Show
                                  when={edited()}
                                  fallback={
                                    <>
                                      <span class="pointer-coarse:hidden">
                                        <T>Click the message to edit it.</T>
                                      </span>
                                      <span class="hidden pointer-coarse:inline">
                                        <T>Tap the message to edit it.</T>
                                      </span>
                                    </>
                                  }
                                >
                                  <T>Edited</T>
                                </Show>
                              }
                            >
                              <span class="text-destructive">
                                {provider() === "telegram"
                                  ? t(
                                      msg(
                                        "Too long for Telegram. Shorten it to send."
                                      )
                                    )
                                  : t(
                                      msg(
                                        "Too long for {{app}}. Shorten it to send."
                                      ),
                                      {
                                        app: app(),
                                      }
                                    )}
                              </span>
                            </Show>
                          }
                        >
                          <span class="text-destructive">
                            <T>
                              Discord messages can't mention @everyone or @here.
                            </T>
                          </span>
                        </Show>
                      }
                    >
                      <T>Write a message to send.</T>
                    </Show>
                    {/* Offered for every edit, an emptied or over-long one
                      included: those are exactly when Ditto's draft is the
                      way back, and an emptied edit survives a reload, after
                      which the browser's own undo has nothing to restore. */}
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
              <Show when={canEdit() && showCount()}>
                <span
                  class={cn("tabular-nums", tooLong() && "text-destructive")}
                  aria-live="polite"
                >
                  {/* Bytes whenever they are the limit that matters: more
                    bytes than characters, or over the byte cap. */}
                  {maxBytes() > 0 &&
                  (sendBytes(value()) > length() ||
                    sendBytes(value()) > maxBytes())
                    ? t(msg("{{used}} / {{max}} bytes"), {
                        used: sendBytes(value()),
                        max: maxBytes(),
                      })
                    : `${length()} / ${maxLength()}`}
                </span>
              </Show>
            </div>
          </Show>
        </div>

        <Show when={readOnlyReason()}>
          <p class="mt-2 flex items-start gap-1 text-xs text-muted-foreground">
            <Info size={12} class="mt-0.5 shrink-0" aria-hidden="true" />
            {readOnlyReason()}
          </p>
        </Show>

        <Show when={recipientMissing() && props.state() === "pending"}>
          <div
            class="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-muted-foreground"
            data-telegram-recipient-missing
          >
            <p class="min-w-0 flex-1">
              {provider() === "telegram"
                ? t(
                    msg(
                      "Ditto couldn't confirm which Telegram chat this goes to, so it can't be sent yet. Check that Telegram is still connected."
                    )
                  )
                : t(
                    msg(
                      "Ditto couldn't confirm which {{app}} conversation this goes to, so it can't be sent yet. Check that {{app}} is still connected."
                    ),
                    { app: app() }
                  )}
            </p>
            <Button
              size="sm"
              variant="outline"
              class="min-h-11 sm:min-h-9"
              onClick={() => props.onReload()}
            >
              <T>Check again</T>
            </Button>
          </div>
        </Show>

        <Show when={props.decisionError() && props.state() === "pending"}>
          <p class="mt-2 text-xs text-destructive" role="alert">
            {props.decisionError()}
          </p>
        </Show>

        <div class="mt-3 flex flex-wrap items-center gap-2" aria-live="polite">
          <Show
            when={
              props.state() === "pending" ||
              props.state() === "loading" ||
              busy()
            }
          >
            <Button
              size="sm"
              class="min-h-11 sm:min-h-9"
              data-send-decision
              onClick={() => props.onSend()}
              disabled={!canSend()}
              data-telegram-send
            >
              <Show when={props.state() === "approving"} fallback={<T>Send</T>}>
                <Loader2 size={14} class="animate-spin" aria-hidden="true" />{" "}
                <T>Sending…</T>
              </Show>
            </Button>
            <Button
              size="sm"
              variant="ghost"
              class="min-h-11 sm:min-h-9"
              data-send-decision
              onClick={() => props.onDiscard()}
              disabled={props.state() !== "pending"}
            >
              <Show
                when={props.state() === "rejecting"}
                fallback={<T>Don't send</T>}
              >
                <Loader2 size={14} class="animate-spin" aria-hidden="true" />
                <span class="sr-only">
                  <T>Discarding…</T>
                </span>
              </Show>
            </Button>
          </Show>

          <Show when={props.state() === "load-error"}>
            <span class="text-sm text-muted-foreground">
              <T>Couldn't load this draft.</T>
            </span>
            <Button
              size="sm"
              variant="outline"
              class="min-h-11 sm:min-h-9"
              onClick={() => props.onReload()}
            >
              <T>Try again</T>
            </Button>
          </Show>

          <Show when={props.state() === "unavailable"}>
            <span class="text-sm text-muted-foreground">
              <T>Only the account owner can send this message.</T>
            </span>
          </Show>

          <Show
            when={
              decided() && delivery()?.status !== "delivered"
                ? delivery()
                : undefined
            }
          >
            {(outcome) => (
              <div
                ref={(el: HTMLElement) => props.setStatusRef(el)}
                tabindex="-1"
                data-delivery={outcome().status}
                data-telegram-outcome={props.state()}
                class="flex w-full flex-col gap-2 rounded-sm text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Show when={outcome().status === "pending"}>
                  <span class="flex items-start gap-1 text-muted-foreground">
                    <ShieldAlert
                      size={14}
                      class="mt-0.5 shrink-0"
                      aria-hidden="true"
                    />
                    {t(
                      msg(
                        "Delivery not confirmed yet. Check the {{app}} conversation before sending again."
                      ),
                      { app: app() }
                    )}
                  </span>
                  <div>
                    <Button
                      size="sm"
                      variant="outline"
                      class="min-h-11 sm:min-h-9"
                      disabled={props.checkingDelivery?.()}
                      onClick={() => props.onReload()}
                    >
                      <Show
                        when={props.checkingDelivery?.()}
                        fallback={<T>Check again</T>}
                      >
                        <Loader2
                          size={14}
                          class="animate-spin"
                          aria-hidden="true"
                        />{" "}
                        <T>Checking…</T>
                      </Show>
                    </Button>
                  </div>
                </Show>
                <Show when={outcome().status === "failed"}>
                  <span
                    class="flex items-start gap-1 text-destructive"
                    role="alert"
                  >
                    <X size={14} class="mt-0.5 shrink-0" aria-hidden="true" />
                    {t(
                      msg(
                        "{{app}} didn't deliver this message. Nothing was sent."
                      ),
                      { app: app() }
                    )}
                  </span>
                  <Show when={props.deliveryRef?.()}>
                    {(ref) => (
                      <span class="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
                        <T>Reference</T>{" "}
                        <code class="break-all font-mono">{ref()}</code>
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
                  <Show when={props.onRetryDelivery}>
                    {(retry) => (
                      <div>
                        <Button
                          size="sm"
                          variant="outline"
                          class="min-h-11 sm:min-h-9"
                          disabled={props.retrying?.()}
                          onClick={() => retry()()}
                        >
                          <Show
                            when={props.retrying?.()}
                            fallback={
                              <>
                                <RotateCcw size={14} aria-hidden="true" />{" "}
                                <T>Try again</T>
                              </>
                            }
                          >
                            <Loader2
                              size={14}
                              class="animate-spin"
                              aria-hidden="true"
                            />{" "}
                            <T>Asking Ditto…</T>
                          </Show>
                        </Button>
                      </div>
                    )}
                  </Show>
                </Show>
              </div>
            )}
          </Show>

          <Show
            when={
              decided() && (!delivery() || delivery()?.status === "delivered")
            }
          >
            <span
              ref={(el: HTMLElement) => props.setStatusRef(el)}
              tabindex="-1"
              class="flex items-start gap-1.5 rounded-sm text-sm text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              data-telegram-outcome={props.state()}
            >
              <Show
                when={sent()}
                fallback={
                  <>
                    <Show
                      when={props.state() === "applied"}
                      fallback={
                        <X
                          size={14}
                          class="mt-0.5 shrink-0"
                          aria-hidden="true"
                        />
                      }
                    >
                      <Info
                        size={14}
                        class="mt-0.5 shrink-0"
                        aria-hidden="true"
                      />
                    </Show>
                    {props.state() === "applied"
                      ? provider() === "telegram"
                        ? t(
                            msg(
                              "Telegram didn't confirm delivery. Check the chat before sending again."
                            )
                          )
                        : t(
                            msg(
                              "{{app}} didn't confirm delivery. Check the chat before sending again."
                            ),
                            { app: app() }
                          )
                      : props.state() === "rejected"
                        ? provider() === "telegram"
                          ? t(msg("Not sent. Nothing went to Telegram."))
                          : t(msg("Not sent. Nothing went to {{app}}."), {
                              app: app(),
                            })
                        : props.state() === "expired"
                          ? t(msg("This draft expired. Nothing was sent."))
                          : props.closedNotRun?.()
                            ? t(msg("Closed. Nothing was run."))
                            : t(
                                msg(
                                  "Couldn't confirm this message was sent. Check {{app}} before sending it again."
                                ),
                                { app: app() }
                              )}
                  </>
                }
              >
                <Check size={14} class="mt-0.5 shrink-0" aria-hidden="true" />
                {t(msg("Sent to {{recipient}}"), { recipient: recipient() })}
              </Show>
            </span>
          </Show>
        </div>
        {props.footer}
      </div>
    </Show>
  ))
}

export const ChatSendApproval = TelegramSendApproval
