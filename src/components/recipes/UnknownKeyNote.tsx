import { type Component, Show } from "solid-js"
import { msg, useT } from "@/i18n"
import { isUnknownContextKey } from "./conditionText"

/**
 * Says that a condition checks something the workflow doesn't have, or that a
 * fan-out's list is nowhere in it (`list`). It is a note, not an error: a saved
 * workflow may still use the key.
 *
 * Quiet while the typed text is the start of a key that exists. Place it after
 * a form's buttons, so it never moves the one being pressed.
 */
export const UnknownKeyNote: Component<{
  value: string
  keys: string[]
  list?: boolean
}> = (props) => {
  const t = useT()
  const key = () => props.value.trim()
  const show = () =>
    isUnknownContextKey(key(), props.keys) &&
    !props.keys.some((k) => k.toLowerCase().startsWith(key().toLowerCase()))
  return (
    <div role="status">
      <Show when={show()}>
        <p class="break-words text-xs leading-snug text-amber-700 dark:text-amber-400">
          {t(
            props.list
              ? msg(
                  "No step or input here is called “{{key}}”, so this step will have no items to run for. Pick one from the list."
                )
              : msg(
                  "No step or input here is called “{{key}}”, so there is nothing to check."
                ),
            { key: key() }
          )}
        </p>
      </Show>
    </div>
  )
}
