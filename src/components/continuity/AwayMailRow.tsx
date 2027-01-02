import { Loader2, Mail, Paperclip, Send } from "lucide-solid"
import { createEffect, createMemo, createSignal, Show } from "solid-js"
import type { JSX } from "@solidjs/web"
import {
  awayMailPath,
  awayMailReplyDraftPath,
  AwayMailRowSchema,
  sendAwayMail,
} from "@/api/awayMail"
import { ConnectorReplyDraftSchema } from "@/api/connectors"
import { useAuth } from "@/hooks/useAuth"
import { msg, useAppLocale } from "@/i18n"
import { awayMoment } from "@/lib/awayDigestTime"
import type { AwayEmail } from "@/lib/awaySnapshot"
import { busyControlAttrs } from "@/lib/busyControlAttrs"
import { toUserFacingError } from "@/lib/errors/userFacingError"
import {
  clearGenUIDraft,
  genUIDraftFor,
  saveGenUIDraft,
} from "@/lib/genUIDrafts"
import { latestQueryData } from "@/lib/queryData"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { cn } from "@/lib/utils"
import { getErrorCode } from "@/types/errors"
import { AwayLaterButtons, awayQuiet, awaySecondary } from "./AwayLater"
import { AwayReplyBox } from "./AwayReplyBox"
import { AwayRow } from "./AwayRow"

/**
 * One email that waits for an answer, or one draft they never sent. The email
 * is read from Gmail each time, so the summary keeps no copy of it, and
 * nothing leaves without a tap on Send.
 */
export function AwayMailRow(props: {
  email: AwayEmail
  owner: string
  open: boolean
  busy: boolean
  onOpen: () => void
  onClose: () => void
  onSnooze: () => void
  onClear: () => void
  onHandled: (handled: boolean) => void
  /** The line the row becomes once there is nothing left to do. */
  result: (text: string) => JSX.Element
}) {
  const { t, locale } = useAppLocale()
  const auth = useAuth()
  const isDraft = () => !!props.email.draft
  const key = () =>
    [props.email.account, props.email.thread, props.email.draft ?? ""] as const
  const query = useDittoQuery({
    queryKey: () => ["away-mail", ...key()],
    url: () => awayMailPath(props.email),
    schema: AwayMailRowSchema,
    staleTime: 15_000,
    retry: false,
  })
  const row = createMemo(() => latestQueryData(query))
  const [sent, setSent] = createSignal(false)
  // Sent from Gmail, deleted or archived since: nothing to do here any more.
  const gone = () =>
    query.isError && getErrorCode(query.error) === "away_mail_gone"
  const answered = createMemo(() => sent() || row()?.state === "answered")
  const done = createMemo(() => answered() || gone())
  createEffect(done, (value) => {
    props.onHandled(value)
  })

  const name = () =>
    row()?.name || props.email.label || row()?.to[0] || t(msg("Email"))
  const doneText = () => {
    if (isDraft())
      return sent()
        ? t(msg("Sent to {{name}}"), { name: name() })
        : t(msg("No longer a draft: {{name}}"), { name: name() })
    return answered()
      ? t(msg("Replied to {{name}}"), { name: name() })
      : t(msg("No longer in your inbox: {{name}}"), { name: name() })
  }
  const unread = () => query.isError && !row()
  const body = () => {
    const email = row()
    if (email?.text?.trim()) return email.text.trim()
    if (email?.attachment) return t(msg("Sent an attachment"))
    if (unread()) return toUserFacingError(query.error, t).message
    return isDraft()
      ? t(msg("A draft you haven’t sent"))
      : t(msg("Waiting for your reply"))
  }

  const draft = useDittoQuery({
    queryKey: () => ["away-mail-draft", ...key(), row()?.messageId ?? ""],
    url: () => awayMailReplyDraftPath,
    method: "POST",
    body: () => ({ account: props.email.account, thread: props.email.thread }),
    schema: ConnectorReplyDraftSchema,
    enabled: () => props.open && !isDraft() && !!row() && !done(),
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    retry: false,
  })
  const suggestion = () => latestQueryData(draft)
  const draftKey = () => `away-reply:${props.owner}:${key().join(":")}`
  const typed = () => genUIDraftFor(draftKey())?.reply
  const value = () => typed() ?? suggestion()?.draft ?? ""
  const hint = () => {
    if (typed() !== undefined) return ""
    if (draft.isFetching) return t(msg("Ditto is drafting a reply…"))
    if (!suggestion()?.draft) return ""
    return suggestion()?.needsDecision
      ? t(msg("Ditto drafted a reply. Check it before you send it."))
      : t(msg("Ditto drafted a reply. Edit it or send it."))
  }

  const [sending, setSending] = createSignal(false)
  const [failure, setFailure] = createSignal("")
  let inFlight = false
  /** Sends the answer, or without words the draft as it is shown. */
  async function send(text?: string) {
    const email = row()
    const owner = props.owner
    const box = draftKey()
    if (!email || inFlight || text === "" || auth.user()?.uid !== owner) return
    inFlight = true
    setSending(true)
    setFailure("")
    const result = await sendAwayMail(props.email, email.messageId, text, owner)
    // Gmail knows whether a send that failed on the way back went out, and
    // which newer version a refused one was about.
    if (result.err) await query.refetch()
    inFlight = false
    setSending(false)
    if (result.err) {
      if (!done())
        setFailure(
          getErrorCode(result.err) === "away_mail_changed"
            ? t(
                msg("This changed in Gmail. Check it again before you send it.")
              )
            : getErrorCode(result.err) === "away_mail_unconfirmed"
              ? t(
                  msg(
                    "{{app}} didn't confirm this email was sent. Check your Sent folder before sending it again."
                  ),
                  { app: "Gmail" }
                )
              : toUserFacingError(result.err, t).message
        )
      return
    }
    clearGenUIDraft(box, owner)
    setSent(true)
  }

  const gmailLink = (style: string) => (
    <Show when={row()?.url}>
      {(url) => (
        <a
          class={cn(style, "no-underline!")}
          href={url()}
          target="_blank"
          rel="noopener noreferrer"
        >
          {t(msg("Open in {{app}}"), { app: "Gmail" })}
        </a>
      )}
    </Show>
  )
  const later = () => (
    <AwayLaterButtons
      busy={props.busy}
      onSnooze={() => props.onSnooze()}
      onClear={() => props.onClear()}
    />
  )

  return (
    <Show when={!done()} fallback={props.result(doneText())}>
      <AwayRow
        avatar={
          <span class="relative size-10 shrink-0">
            <span
              class="flex size-10 items-center justify-center rounded-full bg-muted text-[17px] font-bold"
              aria-hidden="true"
            >
              {[...name()][0]?.toUpperCase()}
            </span>
            <span class="absolute -right-1.5 -bottom-1.5 rounded-full bg-background p-[3px]">
              <Mail class="size-3.5" aria-hidden="true" />
            </span>
          </span>
        }
        name={name()}
        time={awayMoment(row()?.sentAt, locale())}
        label={
          // Under its own heading a draft needs no more than its subject.
          isDraft() && props.email.waiting
            ? t(msg("You started a reply: {{subject}}"), {
                subject: row()?.subject ?? "",
              })
            : row()?.subject
        }
        text={body()}
        action={
          unread()
            ? t(msg("Try again"))
            : isDraft()
              ? t(msg("Review"))
              : t(msg("Reply"))
        }
        open={props.open && !unread()}
        busy={props.busy || !(row() || unread())}
        onAction={() => (unread() ? void query.refetch() : props.onOpen())}
        onClose={() => props.onClose()}
        onSnooze={() => props.onSnooze()}
        onClear={() => props.onClear()}
      >
        <p class="m-0! mb-2! flex flex-wrap items-center gap-x-3 text-[13px] break-all text-muted-foreground">
          {t(msg("To: {{recipients}}"), {
            recipients: row()?.to.join(", ") ?? "",
          })}
          <Show when={row()?.attachment}>
            <span class="inline-flex items-center gap-1">
              <Paperclip class="size-3.5" aria-hidden="true" />
              {t(msg("Has an attachment"))}
            </span>
          </Show>
        </p>
        <Show
          when={isDraft()}
          fallback={
            <AwayReplyBox
              id={`away-reply-${key().join("-")}`}
              open={props.open}
              value={value()}
              hint={hint()}
              sending={sending()}
              failure={failure()}
              onInput={(reply) => saveGenUIDraft(draftKey(), { reply })}
              onSend={(text) => void send(text)}
            >
              {gmailLink(awayQuiet)}
              {later()}
            </AwayReplyBox>
          }
        >
          <Show when={failure()}>
            <p role="alert" class="m-0! mb-2! text-sm text-destructive">
              {failure()}
            </p>
          </Show>
          <div class="flex flex-wrap items-center gap-1">
            <button
              type="button"
              class={cn(awaySecondary, "gap-2")}
              {...busyControlAttrs(sending())}
              onClick={() => void send()}
            >
              <Show
                when={!sending()}
                fallback={
                  <Loader2 class="size-4 animate-spin" aria-hidden="true" />
                }
              >
                <Send class="size-4" aria-hidden="true" />
              </Show>
              {sending() ? t(msg("Sending…")) : t(msg("Send"))}
            </button>
            {gmailLink(awayQuiet)}
            {later()}
          </div>
        </Show>
      </AwayRow>
    </Show>
  )
}
