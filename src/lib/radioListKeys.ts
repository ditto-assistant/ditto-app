import { isComposingKey } from "@/lib/isComposingKey"

/**
 * Arrow keys for a list of `role="radio"` buttons: move to the next or
 * previous one, wrap at the ends, and choose it.
 */
export const moveInRadioList = (
  event: KeyboardEvent & { currentTarget: HTMLElement }
) => {
  if (isComposingKey(event) || event.altKey || event.ctrlKey || event.metaKey)
    return
  const forward = event.key === "ArrowDown" || event.key === "ArrowRight"
  if (!forward && event.key !== "ArrowUp" && event.key !== "ArrowLeft") return
  const buttons = Array.from(
    event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]')
  )
  const index = buttons.findIndex((button) => button === event.target)
  if (index < 0) return
  event.preventDefault()
  const next =
    buttons[(index + (forward ? 1 : -1) + buttons.length) % buttons.length]
  next?.focus()
  next?.click()
}
