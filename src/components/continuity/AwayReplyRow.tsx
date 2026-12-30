import { ArrowUp, Loader2, X } from "lucide-solid"
import { createEffect, createMemo, createSignal, For, Show } from "solid-js"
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
import { composerAgentActionColors } from "@/components/composer/composerShape"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { resolvePixelLookForThread } from "@/components/live/livePixelLook"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import {
  MAX_DISCORD_ATTACHMENT_BYTES,
  MAX_GOOGLE_MESSAGES_ATTACHMENT_BYTES,
  MAX_GOOGLE_MESSAGES_ATTACHMENTS,
  MAX_GOOGLE_MESSAGES_TOTAL_BYTES,
} from "@/desktop/local-chat-model"
import { useAuth } from "@/hooks/useAuth"
import { useAutoResizeTextarea } from "@/hooks/useAutoResizeTextarea"
import { useConnectorAvatar } from "@/hooks/useConnectorAvatar"
import { useThreads } from "@/hooks/useThreads"
import { msg, useAppLocale } from "@/i18n"
import type { AwayAction } from "@/lib/awaySnapshot"
import { awayMoment } from "@/lib/awayDigestTime"
import {
  addConnectorFiles,
  connectorFileRejectionMessage,
  connectorPastedFileName,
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

/** Images on the clipboard: a screenshot, or one copied from a page. */
function clipboardImages(data: DataTransfer | null): File[] {
  const direct = [...(data?.files ?? [])]
  const files =
    direct.length > 0
      ? direct
      : [...(data?.items ?? [])].flatMap((item) => item.getAsFile() ?? [])
  return files
    .filter((file) => file.type.startsWith("image/"))
    .map(
      (file) =>
        new File([file], connectorPastedFileName(file), { type: file.type })
    )
}

function PastedImage(props: {
  file: File
  busy: boolean
  onRemove: () => void
}) {
  const { t } = useAppLocale()
  const [src, setSrc] = createSignal<string>()
  createEffect(
    () => props.file,
    (file) => {
      const url = URL.createObjectURL(file)
      setSrc(url)
      return () => URL.revokeObjectURL(url)
    }
  )
  return (
    <li class="relative m-0! size-[72px] shrink-0 p-0!">
      <Show when={src()}>
        {(url) => (
          <img
            src={url()}
            alt={props.file.name}
            class="not-prose m-0! size-full rounded-2xl border border-border object-cover"
          />
        )}
      </Show>
      <button
        type="button"
        class="absolute -top-1.5 -right-1.5 inline-flex size-6 items-center justify-center rounded-full border border-border bg-background text-foreground! after:absolute after:-inset-2.5 hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring aria-disabled:opacity-50"
        aria-label={t(msg("Remove {{name}}"), { name: props.file.name })}
        {...busyControlAttrs(props.busy)}
        onClick={() => {
          if (!props.busy) props.onRemove()
        }}
      >
        <X class="size-3.5" aria-hidden="true" />
      </button>
    </li>
  )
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
  const { sessions, sidebarAgents } = useThreads()
  const kgID = useActiveGraphKgID()
  // Send wears Main Ditto's color, as it does in the message bar below.
  const palette = createMemo(() =>
    composerAgentActionColors(
      resolvePixelLookForThread(null, sessions(), sidebarAgents(), kgID()).color
    )
  )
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
  const canSend = () => !sending() && (!!value().trim() || images().length > 0)
  function onPaste(event: ClipboardEvent) {
    const pasted = clipboardImages(event.clipboardData)
    if (!pasted.length) return
    // A copied image often brings a scrap of markup with it. Keep that out.
    event.preventDefault()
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
  async function send() {
    // What is in the box, even if it was typed in this same moment.
    const body = (box?.value ?? value()).trim()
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

  let box: HTMLTextAreaElement | undefined
  // The whole draft shows, since it is read before it is sent. CSS sizes the
  // box where it can; elsewhere this does, and max-h still caps it.
  useAutoResizeTextarea(() => box ?? null, {
    value: () => (props.open ? value() : ""),
    maxHeight: Infinity,
    debounceMs: 0,
  })
  const fieldId = () => `away-reply-${props.item.id}`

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
        <div class="flex flex-col gap-2">
          <label
            for={fieldId()}
            class="min-h-5 text-[13px] text-muted-foreground"
          >
            <span class={cn(hint() && "sr-only")}>{t(msg("Your reply"))}</span>
            <Show when={hint()}>
              <span role="status">{hint()}</span>
            </Show>
          </label>
          {/* The message bar's own size, edge and round button. */}
          <div class="rounded-[26px] border border-[var(--app-bar-border,var(--app-line))] bg-[var(--app-header-surface,var(--app-surface))] px-1 py-[3px] focus-within:border-[color-mix(in_oklch,var(--app-ink)_28%,var(--app-line))]">
            <Show when={images().length > 0}>
              <ul class="m-0! flex list-none flex-wrap gap-3 p-0! px-2! pt-2!">
                <For each={images()}>
                  {(file) => (
                    <PastedImage
                      file={file}
                      busy={sending()}
                      onRemove={() => {
                        setImages((all) => all.filter((one) => one !== file))
                        setFailure("")
                        box?.focus()
                      }}
                    />
                  )}
                </For>
              </ul>
            </Show>
            <div class="flex items-end gap-1.5">
              <textarea
                id={fieldId()}
                ref={(element) => {
                  box = element
                  queueMicrotask(() => {
                    // A tap on a phone opens the row, not the keyboard.
                    if (window.matchMedia?.("(pointer: fine)").matches)
                      element.focus({ preventScroll: true })
                  })
                }}
                rows={1}
                value={value()}
                readonly={sending()}
                onPaste={onPaste}
                class="field-sizing-content max-h-[60vh] min-h-11 min-w-0 flex-1 resize-none overflow-y-auto bg-transparent py-[11px]! pr-0! pl-3! text-base/[22px]! [box-shadow:none]! outline-none!"
                onInput={(event) =>
                  saveGenUIDraft(draftKey(), {
                    reply: event.currentTarget.value,
                  })
                }
                onKeyDown={(event) => {
                  if (
                    event.key === "Enter" &&
                    (event.metaKey || event.ctrlKey) &&
                    !event.isComposing
                  ) {
                    event.preventDefault()
                    void send()
                  }
                }}
              />
              <button
                type="button"
                class="inline-flex size-11 shrink-0 items-center justify-center rounded-full border-4 border-transparent bg-(--away-send) bg-clip-padding p-0 text-(--away-send-ink)! transition-[background-color,transform] duration-150 not-aria-disabled:hover:bg-(--away-send-hover) focus-visible:outline-2 focus-visible:outline-ring not-aria-disabled:active:scale-[0.94] aria-disabled:bg-[color-mix(in_oklch,var(--app-ink)_11%,var(--app-surface))] aria-disabled:text-muted-foreground!"
                style={{
                  "--away-send": palette().bg,
                  "--away-send-hover": palette().hoverBg,
                  "--away-send-ink": palette().ink,
                }}
                aria-label={sending() ? t(msg("Sending…")) : t(msg("Send"))}
                aria-disabled={canSend() ? undefined : "true"}
                aria-busy={sending() ? "true" : undefined}
                onClick={() => void send()}
              >
                <Show
                  when={!sending()}
                  fallback={
                    <Loader2
                      class="size-[18px] animate-spin"
                      aria-hidden="true"
                    />
                  }
                >
                  <ArrowUp
                    class="size-[18px]"
                    stroke-width={2.2}
                    aria-hidden="true"
                  />
                </Show>
              </button>
            </div>
          </div>
          <Show when={failure()}>
            <p role="alert" class="text-sm text-destructive">
              {failure()}
            </p>
          </Show>
          <div class="-ml-3 flex flex-wrap">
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
          </div>
        </div>
      </AwayRow>
    </Show>
  )
}
