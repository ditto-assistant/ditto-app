import { Show } from "solid-js"
import { T } from "@/i18n"

/**
 * At the composer while the browser is offline (DITTO-3871). `canType`: the
 * composer is on screen, so a message can be written now and sent later.
 */
export default function OfflineHint(props: {
  canType: boolean
  class?: string
}) {
  return (
    <p role="status" data-testid="offline-hint" class={props.class}>
      <Show when={props.canType} fallback={<T>You're offline</T>}>
        <T>You're offline. You can keep typing and send when you reconnect.</T>
      </Show>
    </p>
  )
}
