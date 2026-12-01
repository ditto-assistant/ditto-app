import { Check, CornerUpLeft, Info, Loader2, Paperclip, X } from "lucide-solid"
import { createEffect, createMemo, createUniqueId, Show } from "solid-js"
import type { Accessor, Component } from "solid-js"
import type { JSX } from "@solidjs/web"
import type { SendPresentation } from "@/api/sendPresentation"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { Button } from "@/components/ui/button"
import { msg, T, useT } from "@/i18n"
import {
  chatTooLong,
  isComposingKey,
  sendBytes,
  sendLength,
} from "@/lib/sendEdit"
import { cn } from "@/lib/utils"
import {
  createApprovalCollapse,
  DecidedApprovalShell,
} from "./CollapsibleApprovalCard"

/**
 * A Telegram, WhatsApp or Slack message Ditto drafted and is holding for the
 * person (DITTO-2469). It reads as the message it is — who it goes to and
 * what it says — not as a security prompt: the person can change the
 * wording in place and send it, or not send it.
 *
 * Everything shown comes from the server row's `presentation`, never the
 * chat envelope. The draft and decision state live in ToolApprovalCard, so a
 * refetch or a remount of this view never loses what the person typed.
 */

export type TelegramPresentation = SendPresentation

/** The chat apps this view draws, by the presentation's provider. */
export const CHAT_SEND_APPS: Readonly<Record<string, string>> = {
  telegram: "Telegram",
  whatsapp: "WhatsApp",
  slack: "Slack",
  googlemessages: "Google Messages",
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

/** A confirmed receipt: Telegram returned the sent message as the account's own. */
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

export const TelegramSendApproval: Component<{
  state: Accessor<TelegramCardState>
  presentation: Accessor<TelegramPresentation | undefined>
  /** The app, until the presentation says (from the held tool's name). */
  provider?: string
  /** The envelope's draft, shown read-only until the server row loads. */
  placeholderText: Accessor<string>
  result: Accessor<unknown>
  /** Whether the app confirmed the send; defaults to the native receipt. */
  confirmed?: Accessor<boolean>
  draft: Accessor<string | undefined>
  setDraft: (value: string | undefined) => void
  decisionError: Accessor<string>
  /** The server refused this send for good (a new draft is needed). */
  refused?: Accessor<boolean>
  onSend: () => void
  onDiscard: () => void
  onReload: () => void
  setStatusRef: (el: HTMLElement) => void
  approvalId: string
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
  const edited = () => {
    const draft = props.draft()
    return draft !== undefined && draft.trim() !== serverText().trim()
  }
  const maxLength = () => props.presentation()?.maxLength ?? 4096
  const length = createMemo(() => telegramLength(value()))
  const empty = () => length() === 0
  const maxBytes = () => props.presentation()?.maxBytes ?? 0
  const tooLong = () => chatTooLong(value(), maxLength(), maxBytes())
  // Count only once it starts to matter, so a short note stays uncluttered.
  const showCount = () =>
    length() >= Math.floor(maxLength() * 0.8) ||
    (maxBytes() > 0 && sendBytes(value()) >= Math.floor(maxBytes() * 0.8))

  const canEdit = () =>
    props.state() === "pending" && !!props.presentation()?.editable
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
    !props.refused?.() &&
    !empty() &&
    !tooLong() &&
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
  const sent = () =>
    props.state() === "applied" &&
    (props.confirmed
      ? props.confirmed()
      : telegramSendConfirmed(props.result()))
  // The message itself can't be changed here (Slack blocks or attachments);
  // it is shown and sent exactly as drafted.
  const readOnlyReason = () =>
    props.state() === "pending" && props.presentation()?.readOnly
      ? t(
          msg(
            "This message has formatting that can't be edited here. It's sent exactly as drafted."
          )
        )
      : ""

  const statusLine = () => {
    switch (props.state()) {
      case "approving":
        return t(msg("Sending…"))
      case "rejecting":
        return t(msg("Discarding…"))
      case "applied":
        return sent() ? t(msg("Sent")) : t(msg("Delivery not confirmed"))
      case "rejected":
        return t(msg("Not sent"))
      case "expired":
        return t(msg("Expired"))
      case "failed":
        // The footer says to check the chat: a failed row carries no
        // receipt proving nothing went out.
        return t(msg("Delivery not confirmed"))
      default:
        // Telegram keeps its existing, already translated strings.
        return provider() === "telegram"
          ? t(msg("Draft · Telegram message"))
          : t(msg("Draft · {{app}} message"), { app: app() })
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

  const canCollapse = createMemo(
    () =>
      (props.state() === "applied" && sent()) || props.state() === "rejected"
  )
  const collapse = createApprovalCollapse(canCollapse, () => props.approvalId)

  const decidedView = () => (
    <DecidedApprovalShell
      expanded={collapse.expanded}
      onToggle={collapse.toggle}
      dataToolApproval={props.approvalId}
      dataToolApprovalKind={provider()}
      dataTelegramOutcome={props.state()}
      titleDataAttr
      statusRef={props.setStatusRef}
      footer={props.footer}
      icon={<ConnectorLogo provider={provider()} size={24} class="shrink-0" />}
      title={recipient()}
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
      <Show
        when={
          props.presentation()?.isReply || props.presentation()?.attachments
        }
      >
        <ul class="mb-3 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <Show when={props.presentation()?.isReply}>
            <li class="flex items-center gap-1">
              <CornerUpLeft size={12} aria-hidden="true" />
              <T>Reply to an earlier message</T>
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
      <p
        id={messageId}
        class={cn(
          "whitespace-pre-wrap break-words rounded-md bg-muted/40 px-3 py-2 text-[15px] leading-snug",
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

  return (
    <Show when={!collapse.collapsible()} fallback={decidedView()}>
      <div
        class="my-2 rounded-lg border border-border bg-card p-4"
        data-tool-approval={props.approvalId}
        data-tool-approval-kind={provider()}
      >
        <div class="flex items-center gap-3">
          <ConnectorLogo provider={provider()} size={28} class="shrink-0" />
          <div class="min-w-0 flex-1">
            <h3
              class="font-medium leading-tight [overflow-wrap:anywhere]"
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
        </div>

        <Show
          when={
            props.presentation()?.isReply || props.presentation()?.attachments
          }
        >
          <ul class="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <Show when={props.presentation()?.isReply}>
              <li class="flex items-center gap-1">
                <CornerUpLeft size={12} aria-hidden="true" />
                <T>Reply to an earlier message</T>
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
                {decided() ? serverText() : value()}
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
              aria-invalid={empty() || tooLong() ? "true" : undefined}
              spellcheck
              class="block field-sizing-content max-h-[60vh] min-h-11 w-full resize-none overflow-y-auto whitespace-pre-wrap break-words rounded-md border border-border bg-muted/40 px-3 py-2 text-base leading-snug text-foreground caret-foreground sm:text-[15px] transition-colors hover:border-ring/50 focus-visible:border-ring focus-visible:bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
              data-telegram-message
            />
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

          <Show when={decided()}>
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
  )
}
