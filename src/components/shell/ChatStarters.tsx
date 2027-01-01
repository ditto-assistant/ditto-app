import { For, Show } from "solid-js"
import { useComposeContext } from "@/contexts/ComposeContext"
import { activeGraphCanChat, useActiveGraphState } from "@/hooks/useActiveGraph"
import { msg, useT } from "@/i18n"

const MAIN_CHAT_STARTERS = [
  msg("Remember something for me"),
  msg("Plan a small surprise"),
  msg("Draft a card"),
] as const

/** Quick starter pills for an empty main chat; each prefills the composer. */
export function ChatStarters() {
  const t = useT()
  const compose = useComposeContext()
  // HomeScreen swaps the composer for a read-only notice on the same gate, so a
  // starter here would prefill a composer that is not there (#1966).
  const activeGraph = useActiveGraphState()
  const pickStarter = (promptText: string) => {
    compose.setMessage(promptText)
    compose.focusMainInput()
  }

  return (
    <Show when={activeGraphCanChat(activeGraph())}>
      <div
        class="chat-empty-hero-chips"
        role="group"
        aria-label={t(msg("Suggested prompts"))}
      >
        <For each={MAIN_CHAT_STARTERS}>
          {(starter) => {
            const text = () => t(starter)
            return (
              <button
                type="button"
                class="chat-empty-hero-chip"
                onClick={() => pickStarter(text())}
              >
                {text()}
              </button>
            )
          }}
        </For>
      </div>
    </Show>
  )
}
