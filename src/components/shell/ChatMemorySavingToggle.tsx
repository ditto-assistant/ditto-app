import { createMemo, Show } from "solid-js"
import { Switch } from "@/components/ui/switch"
import { useChatMemorySaving } from "@/hooks/useChatMemorySaving"
import { useThreads } from "@/hooks/useThreads"
import { msg, useT } from "@/i18n"
import { SettingsRow } from "./SettingsPrimitives"

/**
 * Chat details switch for a connected chat (Slack, Telegram, ...): whether
 * the chat saves to Ditto memories, which is what lets agents search it.
 * Renders nothing for Ditto's own chats.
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

  return (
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
    </Show>
  )
}
