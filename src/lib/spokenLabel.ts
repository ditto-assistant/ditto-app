/** Ends a sentence, allowing closing quotes or brackets after the mark. */
const ENDS_SENTENCE = /[\p{Sentence_Terminal}…]["'\p{Pe}\p{Pf}]*$/u

/**
 * Joins the parts of a control's accessible name into sentences. A part that
 * already ends in ".", "?", "!" or "…" keeps its own mark; any other part gets
 * a period. Empty parts are skipped.
 */
export const joinSpokenParts = (
  parts: readonly (string | false | null | undefined)[]
) =>
  parts
    .map((part) => (part ? part.trim() : ""))
    .filter(Boolean)
    .reduce(
      (label, part) =>
        label
          ? `${label}${ENDS_SENTENCE.test(label) ? " " : ". "}${part}`
          : part,
      ""
    )

/**
 * A preview as it should be read out. Share notifications open with a
 * paperclip that only decorates the row. Other emoji can carry meaning (a
 * warning sign, a cross), so they stay.
 */
export const spokenPreview = (preview: string) =>
  preview.replace(/^\s*📎\uFE0F?\s*/u, "")
