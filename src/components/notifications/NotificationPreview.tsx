import { Show } from "solid-js"
import type { JSX } from "@solidjs/web"
import { spokenPreview } from "@/lib/spokenLabel"

/**
 * A notification's preview text. The paperclip that opens a share notification
 * stays visible but is hidden from screen readers, which would read it aloud
 * as "paperclip".
 */
export function NotificationPreview(props: { text: JSX.Element }) {
  const split = () => {
    const text = props.text
    if (typeof text !== "string") return undefined
    const spoken = spokenPreview(text)
    return spoken === text
      ? undefined
      : { decoration: text.slice(0, text.length - spoken.length), spoken }
  }
  return (
    <Show when={split()} fallback={props.text}>
      {(parts) => (
        <>
          <span aria-hidden="true">{parts().decoration}</span>
          {parts().spoken}
        </>
      )}
    </Show>
  )
}
