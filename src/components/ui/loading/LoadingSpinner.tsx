import { For, Show } from "solid-js"
import { T } from "@/i18n"
import "../../../styles/animations.css"

export default function FullScreenSpinner(props: { text?: string }) {
  return (
    <div class="loading-spinner-overlay" role="status" aria-live="polite">
      <LoadingSpinner size={100} />
      <Show
        when={props.text}
        fallback={
          <span class="sr-only">
            <T>Loading…</T>
          </span>
        }
      >
        <div class="loading-spinner-text">{props.text}</div>
      </Show>
    </div>
  )
}

export function LoadingSpinner(props: { size?: number; inline?: boolean }) {
  const size = () => props.size ?? 50
  const inline = () => props.inline ?? false
  const containerClass = () =>
    `loading-spinner-container ${inline() ? "inline" : "fullscreen"}`

  return (
    <div
      class={containerClass()}
      style={{
        width: inline() ? `${size()}px` : "100%",
        height: inline() ? `${size()}px` : "100%",
        "--spinner-size": `${size()}px`,
      }}
    >
      <For each={[0, 1, 2, 3]}>{() => <div class="spinner-ring" />}</For>
    </div>
  )
}
