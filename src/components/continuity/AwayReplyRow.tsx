import { createEffect, createMemo, createSignal, Show } from "solid-js"
import type { JSX } from "@solidjs/web"
import { useQueryClient } from "@tanstack/solid-query"
import {
  CONNECTOR_SEND_MAX_BYTES,
  CONNECTOR_SEND_MAX_FILES,
  type ConnectorMessage,
  ConnectorMessagesPageSchema,
  connectorReplyDraftPath,
  ConnectorReplyDraftSchema,
  sendConnectorMessage,
} from "@/api/connectors"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import {
  MAX_DISCORD_ATTACHMENT_BYTES,
  MAX_GOOGLE_MESSAGES_ATTACHMENT_BYTES,
  MAX_GOOGLE_MESSAGES_ATTACHMENTS,
  MAX_GOOGLE_MESSAGES_TOTAL_BYTES,
} from "@/desktop/local-chat-model"
import { useAuth } from "@/hooks/useAuth"
import { useConnectorAvatar } from "@/hooks/useConnectorAvatar"
import { msg, useAppLocale } from "@/i18n"
import type { AwayAction } from "@/lib/awaySnapshot"
import { awayMoment } from "@/lib/awayDigestTime"
import {
  addConnectorFiles,
  connectorFileRejectionMessage,
} from "@/lib/connectorChat"
import { toUserFacingError } from "@/lib/errors/userFacingError"
import {
  clearGenUIDraft,
  genUIDraftFor,
  saveGenUIDraft,
} from "@/lib/genUIDrafts"
import { latestQueryData } from "@/lib/queryData"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { busyControlAttrs } from "@/lib/busyControlAttrs"
import { cn } from "@/lib/utils"
import { AwayReplyBox } from "./AwayReplyBox"
import { awayQuiet, AwayRow } from "./AwayRow"

/** What one message can carry in the app it goes to. */
const imageLimits = (provider?: string) =>
  provider === "googlemessages"
    ? {
        maxFiles: MAX_GOOGLE_MESSAGES_ATTACHMENTS,
        maxBytes: MAX_GOOGLE_MESSAGES_TOTAL_BYTES,
        maxFileBytes: MAX_GOOGLE_MESSAGES_ATTACHMENT_BYTES,
      }
    : {
        maxFiles: CONNECTOR_SEND_MAX_FILES,
        maxBytes: CONNECTOR_SEND_MAX_BYTES,
        maxFileBytes:
          provider === "discord" ? MAX_DISCORD_ATTACHMENT_BYTES : undefined,
      }

/** The newest message, read from the conversation itself each time. */
const latestKey = (sessionID: string) => ["away-latest-message", sessionID]

export function AwayReplyRow(props: {
  item: AwayAction
  owner: string
  open: boolean
  busy: boolean
  onOpen: () => void
  onClose: () => void
  onClear: () => void
  onOpenChat: () => void
  onHandled: (handled: boolean) => void
  /** The line the row becomes once it is answered. */
  result: (text: string) => JSX.Element
}) {
  const { t, locale } = useAppLocale()
  const auth = useAuth()
  const client = useQueryClient()
  const page = useDittoQuery({
    queryKey: () => latestKey(props.item.id),
    url: (uid) =>
      `/api/v5/users/${encodeURIComponent(uid)}/connector-threads/${encodeURIComponent(props.item.id)}/messages?limit=1`,
    schema: ConnectorMessagesPageSchema,
    staleTime: 15_000,
    retry: false,
  })
  const [sent, setSent] = createSignal<ConnectorMessage>()
  const latest = createMemo(() => sent() ?? latestQueryData(page)?.messages[0])
  const answered = createMemo(() => latest()?.isFromSelf === true)
  createEffect(answered, (value) => {
    props.onHandled(value)
  })

  // The chat could not be read, so nothing here says whether it is answered.
  const unread = () => page.isError && !latest()
  const name = () =>
    props.item.label || latest()?.senderName || t(msg("Message"))
  const text = () => {
    const message = latest()
    if (message?.text.trim()) return message.text.trim()
    if (message?.attachments.length) return t(msg("Sent an attachment"))
    if (unread()) return t(msg("Couldn't load messages"))
    return t(msg("Waiting for your reply"))
  }
  const photo = useConnectorAvatar(() => {
    const message = latest()
    return message && !message.isFromSelf
      ? message.senderAvatarUrl || undefined
      : undefined
  })

  // A draft is asked for only once the person taps Reply, and once per message.
  const draft = useDittoQuery({
    queryKey: () => [
      "away-reply-draft",
      props.item.id,
      latest()?.messageId ?? "",
    ],
    url: (uid) => connectorReplyDraftPath(uid, props.item.id),
    method: "POST",
    schema: ConnectorReplyDraftSchema,
    enabled: () => props.open && !answered(),
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    retry: false,
  })
  const suggestion = () => latestQueryData(draft)
  // What the person typed outlives a remount; an emptied box stays empty.
  const draftKey = () => `away-reply:${props.owner}:${props.item.id}`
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
  // Pasted images wait here with the words and go out as one message.
  const [images, setImages] = createSignal<readonly File[]>([])
  function addImages(pasted: File[]) {
    if (inFlight) return
    const chosen = addConnectorFiles(
      images(),
      pasted,
      imageLimits(props.item.provider)
    )
    setImages(chosen.files)
    setFailure(connectorFileRejectionMessage(chosen, t))
  }
  // One id per message to send, kept across retries so the server can tell a
  // retry from a second message. Different words or images are a different one.
  let attempt: { text: string; files: readonly File[]; id: string } | undefined
  let inFlight = false
  async function send(body: string) {
    const user = auth.user()
    const session = props.item.id
    const key = draftKey()
    const files = images()
    if (
      (!body && !files.length) ||
      inFlight ||
      !user ||
      user.uid !== props.owner
    )
      return
    const refreshChat = () =>
      void client.invalidateQueries({
        queryKey: ["connector-messages", user.uid, session],
      })
    // By file, not by list: a paste that was turned away leaves a new list.
    const same =
      attempt?.text === body &&
      attempt.files.length === files.length &&
      files.every((file, i) => file === attempt?.files[i])
    if (!attempt || !same)
      attempt = { text: body, files, id: crypto.randomUUID() }
    inFlight = true
    setSending(true)
    setFailure("")
    const result = await sendConnectorMessage(
      session,
      body,
      attempt.id,
      { files },
      user
    )
    // A send that failed on the way back may still have arrived. Read the chat
    // before offering another try, so edited words are not a second message.
    const newest = result.err
      ? (await page.refetch()).data?.messages[0]
      : undefined
    inFlight = false
    setSending(false)
    if (newest?.isFromSelf) {
      // Answered, so the row closes. The words go only if they are what was
      // sent: a reply from another device is not this one.
      if (newest.text.trim() === body) {
        attempt = undefined
        setImages([])
        clearGenUIDraft(key)
      }
      refreshChat()
      return
    }
    if (result.err) {
      setFailure(toUserFacingError(result.err, t).message)
      return
    }
    attempt = undefined
    setImages([])
    clearGenUIDraft(key)
    // The send is the newest message, whatever the app echoes back.
    setSent({ ...result.ok, isFromSelf: true })
    void client.invalidateQueries({ queryKey: latestKey(session) })
    refreshChat()
  }

  return (
    <Show
      when={!answered()}
      fallback={props.result(t(msg("Replied to {{name}}"), { name: name() }))}
    >
      <AwayRow
        avatar={
          <span class="relative size-10 shrink-0">
            <Show
              when={photo()}
              fallback={
                <span
                  class="flex size-10 items-center justify-center rounded-full bg-muted text-[17px] font-bold"
                  aria-hidden="true"
                >
                  {[...name()][0]?.toUpperCase()}
                </span>
              }
            >
              {(src) => (
                <img
                  src={src()}
                  alt=""
                  class="not-prose size-10 rounded-full object-cover"
                />
              )}
            </Show>
            <span class="absolute -right-1.5 -bottom-1.5 rounded-full bg-background p-[3px]">
              <ConnectorLogo
                provider={props.item.provider}
                logoKey={props.item.provider}
                size={14}
              />
            </span>
          </span>
        }
        name={name()}
        time={awayMoment(latest()?.sentAt, locale())}
        text={text()}
        action={unread() ? t(msg("Open chat")) : t(msg("Reply"))}
        open={props.open && !unread()}
        busy={props.busy}
        onAction={() => (unread() ? props.onOpenChat() : props.onOpen())}
        onClose={() => props.onClose()}
        onClear={() => props.onClear()}
      >
        <AwayReplyBox
          id={`away-reply-${props.item.id}`}
          open={props.open}
          value={value()}
          hint={hint()}
          sending={sending()}
          failure={failure()}
          onInput={(reply) => saveGenUIDraft(draftKey(), { reply })}
          onSend={(text) => void send(text)}
          images={images()}
          onPasteImages={addImages}
          onRemoveImage={(file) => {
            setImages((all) => all.filter((one) => one !== file))
            setFailure("")
          }}
        >
          <button
            type="button"
            class={awayQuiet}
            {...busyControlAttrs(props.busy)}
            onClick={() => props.onOpenChat()}
          >
            {t(msg("Open chat"))}
          </button>
          <button
            type="button"
            class={cn(awayQuiet, "md:hidden")}
            {...busyControlAttrs(props.busy)}
            onClick={() => props.onClear()}
          >
            {t(msg("Skip"))}
          </button>
        </AwayReplyBox>
      </AwayRow>
    </Show>
  )
}
