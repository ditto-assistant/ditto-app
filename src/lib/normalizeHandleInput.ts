import { handleFromInput } from "@/api/handle"

export function normalizeHandleInput(input: HTMLInputElement): string {
  const value = handleFromInput(input.value)
  const removed = input.value.length - value.length
  if (!removed) return value

  // Assigning value moves the caret to the end, past any existing suffix.
  const { selectionStart, selectionEnd, selectionDirection } = input
  input.value = value
  if (selectionStart !== null && selectionEnd !== null) {
    input.setSelectionRange(
      Math.max(0, selectionStart - removed),
      Math.max(0, selectionEnd - removed),
      selectionDirection ?? "none"
    )
  }
  return value
}
