// The backend accumulates context on a subject by joining notes with " | "
// ("a | Name: b | Name: c") and later refines them into one summary. Until
// that refinement lands, a subject would show the raw joined notes (DITTO-3869).
const PENDING_CONTEXT_SEPARATOR = " | "

/**
 * The description to show for a subject: its first note while it still holds
 * pending " | " context, otherwise the description unchanged. Editing should
 * keep using the stored description.
 */
export function displaySubjectDescription(
  description: string | null | undefined
): string {
  const notes = (description ?? "").split(PENDING_CONTEXT_SEPARATOR)
  if (notes.length === 1) return notes[0].trim()
  return notes.map((note) => note.trim()).find(Boolean) ?? ""
}
