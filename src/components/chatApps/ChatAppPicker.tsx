import { type Component, For, Show } from "solid-js"
import type { ChatAppChoice } from "@/api/mcpChatApps"
import { msg, T, useT } from "@/i18n"
import { cn } from "@/lib/cn"

/**
 * The person's connected chat apps as a checklist with Select all
 * (DITTO-2804). Nothing is ticked until the person chooses; an app that is
 * disconnected or switched off is shown but cannot be ticked. "Select all"
 * ticks exactly the apps available now: one connected later is not added.
 */
export const ChatAppPicker: Component<{
  /** Stable prefix for input ids, unique on the page. */
  idPrefix: string
  choices: readonly ChatAppChoice[]
  selected: readonly string[]
  onChange: (ids: string[]) => void
  disabled?: boolean
}> = (props) => {
  const t = useT()
  const available = () => props.choices.filter((c) => c.available)
  const allTicked = () =>
    available().length > 0 &&
    available().every((c) => props.selected.includes(c.connection_id))
  const toggle = (id: string, checked: boolean) =>
    props.onChange(
      checked
        ? [...new Set([...props.selected, id])]
        : props.selected.filter((s) => s !== id)
    )
  const unavailableText = (c: ChatAppChoice) =>
    c.unavailable_reason === "platform_off"
      ? t(msg("Not available for your account yet"))
      : t(msg("Disconnected. Reconnect it in Chat apps to choose it."))
  const appName = (c: ChatAppChoice) =>
    c.label && c.label !== c.platform_name
      ? `${c.platform_name || c.platform} · ${c.label}`
      : c.platform_name || c.platform

  return (
    <div class="space-y-1" data-testid={`${props.idPrefix}-chat-apps`}>
      <Show
        when={props.choices.length > 0}
        fallback={
          <p class="text-xs text-muted-foreground">
            <T>
              You have no connected Telegram or Slack accounts. Connect one in
              Chat apps, then choose it here.
            </T>
          </p>
        }
      >
        <label
          class="flex min-h-11 cursor-pointer items-center gap-3"
          for={`${props.idPrefix}-chat-all`}
        >
          <input
            id={`${props.idPrefix}-chat-all`}
            type="checkbox"
            class="h-4 w-4 accent-primary"
            checked={allTicked()}
            disabled={props.disabled || available().length === 0}
            onChange={(event) =>
              props.onChange(
                event.currentTarget.checked
                  ? available().map((c) => c.connection_id)
                  : []
              )
            }
          />
          <span class="text-sm font-medium">
            <T>Select all</T>
          </span>
        </label>
        <For each={props.choices}>
          {(c) => (
            <label
              class={cn(
                "flex min-h-11 items-start gap-3 pl-4",
                c.available ? "cursor-pointer" : "opacity-60"
              )}
              for={`${props.idPrefix}-chat-${c.connection_id}`}
            >
              <input
                id={`${props.idPrefix}-chat-${c.connection_id}`}
                type="checkbox"
                class="mt-1 h-4 w-4 accent-primary"
                checked={
                  c.available && props.selected.includes(c.connection_id)
                }
                disabled={props.disabled || !c.available}
                onChange={(event) =>
                  toggle(c.connection_id, event.currentTarget.checked)
                }
              />
              <span class="min-w-0 text-sm">
                <span class="block truncate">{appName(c)}</span>
                <Show when={!c.available}>
                  <span class="block text-xs text-muted-foreground">
                    {unavailableText(c)}
                  </span>
                </Show>
              </span>
            </label>
          )}
        </For>
      </Show>
    </div>
  )
}
