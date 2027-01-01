import { BellOff, Volume2 } from "lucide-solid"
import { createMemo, Show } from "solid-js"
import { FLAG_THREAD_MUTE } from "@/api/features"
import { Switch } from "@/components/ui/switch"
import { useChatMemorySaving } from "@/hooks/useChatMemorySaving"
import { useFeature } from "@/hooks/useFeatures"
import { useNotificationChannel } from "@/hooks/useNotificationChannel"
import { useMutedThreads, useThreadMuteActions } from "@/hooks/useThreadMutes"
import { useThreads } from "@/hooks/useThreads"
import { msg, T, useT } from "@/i18n"
import { queryData } from "@/lib/queryData"
import { ignoreHeldEnter } from "@/lib/restoreFocusIfDropped"
import { SettingsRow } from "./SettingsPrimitives"

function isActiveMute(mutedUntil?: string | null): boolean {
  if (!mutedUntil) return true
  const ms = Date.parse(mutedUntil)
  return !Number.isNaN(ms) && ms > Date.now()
}

/**
 * Chat details controls for the active thread:
 * - For connected chats (Slack, Telegram, ...): the "Save to Ditto memories" and
 *   "Notification channel" switches.
 * - When the `thread_mute` feature flag is enabled: Mute / Snooze 24h / Unmute
 *   controls for both connected chat threads and Ditto agent/chat threads
 *   (excluding the user's primary main thread).
 */
export default function ChatMemorySavingToggle() {
  const t = useT()
  const { activeThreadId, sessions } = useThreads()
  const session = createMemo(() => {
    const id = activeThreadId()
    if (!id) return null
    return sessions().find((entry) => entry.id === id) ?? null
  })
  const memorySaving = useChatMemorySaving(session)
  const notificationChannel = useNotificationChannel(session)
  const threadMuteEnabled = useFeature(FLAG_THREAD_MUTE)
  const canMuteCurrent = createMemo(() => {
    const current = session()
    if (!current || !threadMuteEnabled()) return false
    if (memorySaving.available()) return true
    if (current.type === "chat") {
      return current.id !== "main" && !current.id.startsWith("main:")
    }
    return false
  })
  const mutedQ = useMutedThreads(canMuteCurrent)
  const muteActions = useThreadMuteActions()

  let muteTitle: HTMLSpanElement | undefined
  const muteStatusKnown = () => queryData(mutedQ) !== undefined
  const activeMuteRecord = createMemo(() => {
    const current = session()
    if (!current || !canMuteCurrent()) return null
    const fromList = (queryData(mutedQ) ?? []).find(
      (entry) =>
        entry.sessionId === current.id &&
        entry.active &&
        isActiveMute(entry.mutedUntil)
    )
    return fromList ?? null
  })

  const formatSnoozeUntil = (mutedUntil?: string | null): string => {
    if (!mutedUntil) return t(msg("Muted until you unmute it."))
    const parsed = new Date(mutedUntil)
    if (Number.isNaN(parsed.getTime())) return t(msg("Muted."))
    return t(msg("Snoozed until {{when}}."), {
      when: parsed.toLocaleString(undefined, {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      }),
    })
  }

  const muteCurrent = (hours?: number) => {
    const current = session()
    if (!current) return
    const provider =
      typeof current.metadata?.provider === "string"
        ? current.metadata.provider
        : "ditto"
    if (hours && hours > 0) {
      void muteActions
        .mute({
          sessionId: current.id,
          source: provider,
          label: current.title?.trim() || undefined,
          scope: "until_time",
          durationMinutes: Math.round(hours * 60),
        })
        .catch(() => {})
      return
    }
    void muteActions
      .mute({
        sessionId: current.id,
        source: provider,
        label: current.title?.trim() || undefined,
        scope: "until_revoked",
      })
      .catch(() => {})
  }

  return (
    <>
      <Show when={memorySaving.available()}>
        <SettingsRow
          class="chat-memory-saving"
          title={t(msg("Save to Ditto memories"))}
          description={
            memorySaving.enabled()
              ? t(
                  msg(
                    "This chat is saving to Ditto memories, and your agents can query its contents."
                  )
                )
              : t(
                  msg(
                    "You can read this chat, but your agents can't search anything in it."
                  )
                )
          }
          action={
            <Switch
              aria-label={t(msg("Save to Ditto memories"))}
              checked={memorySaving.enabled()}
              disabled={memorySaving.isPending()}
              class="min-h-11 min-w-11 justify-center"
              onChange={(enabled) => {
                void memorySaving.setEnabled(enabled)
              }}
            />
          }
        />
        <SettingsRow
          class="chat-notification-channel"
          title={t(msg("Notification channel"))}
          description={t(
            msg(
              "For bots and alerts. Ditto still remembers this chat, but your summaries list it as updates, not as someone waiting for a reply."
            )
          )}
          action={
            <Switch
              aria-label={t(msg("Notification channel"))}
              checked={notificationChannel.enabled()}
              disabled={notificationChannel.isPending()}
              class="min-h-11 min-w-11 justify-center"
              onChange={(enabled) => {
                void notificationChannel.setEnabled(enabled)
              }}
            />
          }
        />
      </Show>
      <Show when={canMuteCurrent()}>
        <SettingsRow
          class="chat-thread-mute"
          title={
            <span tabindex={-1} ref={muteTitle}>
              <T>Mute chat</T>
            </span>
          }
          description={
            !muteStatusKnown() ? (
              mutedQ.isError ? (
                <span role="alert">
                  <T>Couldn't load threads.</T>
                </span>
              ) : (
                <span role="status">
                  <T>Loading…</T>
                </span>
              )
            ) : activeMuteRecord() ? (
              t(
                msg(
                  "{{status}} Excluded from memory, while-you-were-away summaries, and notifications."
                ),
                { status: formatSnoozeUntil(activeMuteRecord()?.mutedUntil) }
              )
            ) : (
              t(
                msg(
                  "Silence this chat so it stops producing memories, while-you-were-away summaries, and alerts."
                )
              )
            )
          }
          action={
            <Show
              when={muteStatusKnown()}
              fallback={
                <Show when={mutedQ.isError}>
                  <button
                    type="button"
                    class="chat-thread-mute__action min-h-11 px-2 underline"
                    aria-label={t(msg("Retry loading {{what}}"), {
                      what: t(msg("Muted threads")),
                    })}
                    onKeyDown={ignoreHeldEnter}
                    onClick={(event) => {
                      if (event.detail === 0) muteTitle?.focus()
                      void mutedQ.refetch()
                    }}
                  >
                    <T>Retry</T>
                  </button>
                </Show>
              }
            >
              <Show
                when={activeMuteRecord()}
                fallback={
                  <div class="flex flex-wrap items-center justify-end gap-1.5">
                    <button
                      type="button"
                      disabled={muteActions.isMuting()}
                      class="chat-thread-mute__action inline-flex items-center gap-1 rounded border border-border px-2.5 py-1 font-medium text-foreground hover:bg-muted disabled:opacity-50"
                      onClick={() => muteCurrent()}
                    >
                      <BellOff size={12} aria-hidden="true" />
                      <span>
                        <T>Mute</T>
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={muteActions.isMuting()}
                      class="chat-thread-mute__action rounded border border-border px-2 py-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"
                      onClick={() => muteCurrent(24)}
                    >
                      <T>Snooze 24h</T>
                    </button>
                  </div>
                }
              >
                {(record) => (
                  <button
                    type="button"
                    disabled={muteActions.isUnmuting()}
                    class="chat-thread-mute__action inline-flex items-center gap-1 rounded border border-border px-2.5 py-1 font-medium text-foreground hover:bg-muted disabled:opacity-50"
                    onClick={() => {
                      void muteActions
                        .unmute(record().sessionId)
                        .catch(() => {})
                    }}
                  >
                    <Volume2 size={12} aria-hidden="true" />
                    <span>
                      <T>Unmute</T>
                    </span>
                  </button>
                )}
              </Show>
            </Show>
          }
        />
      </Show>
    </>
  )
}
