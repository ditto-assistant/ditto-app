import { For, Show } from "solid-js"
import { Sparkles } from "lucide-solid"
import type { HomeQueryProgress } from "@/api/homePanels"
import { msg, useT } from "@/i18n"

/** Activity comes from real request boundaries, never a simulated tool trace. */
export function HomeQueryStatus(props: { progress: HomeQueryProgress | null }) {
  const t = useT()
  const label = () => {
    switch (props.progress?.phase) {
      case "searching":
        return t(msg("Searching your memories"))
      case "calendar":
        return t(msg("Reading your calendar"))
      case "statistics":
        return t(msg("Reading memory activity"))
      case "composing":
        return t(msg("Putting your cards together"))
      case "checking":
        return t(msg("Checking your answer against the sources"))
      default:
        return t(msg("Understanding your question"))
    }
  }
  return (
    <div
      role="status"
      aria-live="polite"
      aria-atomic="false"
      class="mt-5 overflow-hidden rounded-2xl border border-primary/15 bg-linear-to-br from-primary/5 via-background to-sky-500/5 p-5 motion-safe:animate-in motion-safe:fade-in"
    >
      <div class="flex items-center gap-3">
        <span class="flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
          <Sparkles size={18} class="motion-safe:animate-pulse" />
        </span>
        <p class="text-sm font-medium">{label()}</p>
      </div>
      <Show when={props.progress?.queries?.length}>
        <ul class="mt-3 space-y-2 pl-12">
          <For each={props.progress?.queries ?? []}>
            {(query) => (
              <li class="break-words text-xs leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">
                {query}
              </li>
            )}
          </For>
        </ul>
      </Show>
      <Show
        when={
          (props.progress?.phase === "composing" ||
            props.progress?.phase === "checking") &&
          (props.progress?.sourceCount ?? 0) > 0
        }
      >
        <p class="mt-2 pl-12 text-xs text-muted-foreground">
          {t(msg("Working with {{count}} sources"), {
            count: props.progress?.sourceCount ?? 0,
          })}
        </p>
      </Show>
      <div aria-hidden="true" class="mt-4 flex gap-1.5">
        <For each={[0, 1, 2]}>
          {(step) => (
            <span
              class="h-1 flex-1 rounded-full bg-primary/15 motion-safe:animate-pulse"
              style={{ "animation-delay": `${step * 180}ms` }}
            />
          )}
        </For>
      </div>
    </div>
  )
}
