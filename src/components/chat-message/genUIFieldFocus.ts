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
    event?.detail !== 0 &&
    window.matchMedia?.("(pointer: coarse)").matches &&
    control?.matches("input, textarea")
  if (control && !opensKeyboard) {
    control.focus()
    return
  }
  field.tabIndex = -1
  field.focus()
}
