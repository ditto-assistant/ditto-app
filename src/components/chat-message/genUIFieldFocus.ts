/** Whether focusing a text box now would pop up an on-screen keyboard. */
const wouldOpenKeyboard = (event?: MouseEvent): boolean =>
  event?.detail !== 0 && !!window.matchMedia?.("(pointer: coarse)").matches

/**
 * Puts the cursor in the "Other" box that was just opened, so the answer can
 * be typed right away. A tap on a touch screen leaves focus where it is.
 */
export function focusGenUIOther(
  field: HTMLElement | null | undefined,
  event?: MouseEvent
): void {
  if (wouldOpenKeyboard(event)) return
  field?.querySelector<HTMLInputElement>(".gen-ui-other")?.focus()
}

/**
 * Moves focus to one question of a Gen UI card: the "Other" box when that is
 * what needs an answer, else the picked choice, else the first control.
 *
 * A tap on a touch screen focuses the question itself instead of its text box,
 * so that paging through a card doesn't open the on-screen keyboard. A keyboard
 * press (a click with no pointer count) always gets the control.
 */
export function focusGenUIField(
  card: HTMLElement,
  fieldId: string,
  event?: MouseEvent
): void {
  const field = [
    ...card.querySelectorAll<HTMLElement>("[data-gen-ui-field]"),
  ].find((element) => element.dataset.genUiField === fieldId)
  if (!field) return
  const other = field.querySelector<HTMLInputElement>(".gen-ui-other")
  const control =
    (other && !other.value.trim() ? other : null) ??
    field.querySelector<HTMLElement>('[aria-checked="true"]') ??
    field.querySelector<HTMLElement>(
      "input, textarea, select, [role=radio], [role=checkbox]"
    )
  const opensKeyboard =
    control?.matches("input, textarea") && wouldOpenKeyboard(event)
  if (control && !opensKeyboard) {
    control.focus()
    return
  }
  field.tabIndex = -1
  field.focus()
}
