import { z } from "zod"

/**
 * One stored Search-pane turn.
 *
 * `card` is the raw gen_ui tool output the turn produced, kept verbatim so
 * re-opening an entry re-renders exactly what the user saw. It is typed as
 * `unknown` rather than parsed here: the card is handed straight to
 * `renderGenerativeCard`, which owns the transport schema, and a stricter type
 * here would reject a card a newer backend added fields to.
 */
export const SearchHistoryEntrySchema = z.object({
  id: z.string(),
  query: z.string(),
  uiId: z.string().default(""),
  kgId: z.string().default(""),
  createdAt: z.string(),
  card: z.unknown(),
})
export type SearchHistoryEntry = z.infer<typeof SearchHistoryEntrySchema>

// GET /api/v5/search-history?graph=&limit=&before=
export const SearchHistoryListSchema = z.object({
  items: z.array(SearchHistoryEntrySchema).default([]),
  nextBefore: z.string().optional(),
})
export type SearchHistoryList = z.infer<typeof SearchHistoryListSchema>

/**
 * The card as the renderer wants it: a JSON string.
 *
 * The backend stores the payload as JSONB and returns it as an object, but
 * every Gen UI consumer in the app (`renderGenerativeCard`,
 * `mergeInstantResultsIntoCard`, `matchGenerativeCard`) takes the raw tool
 * output string. Re-serializing here keeps a restored card on exactly the same
 * code path as a live one instead of adding an object variant to all of them.
 *
 * Returns null for a row whose card did not survive the round trip, so the
 * caller can skip it rather than rendering an empty panel.
 */
export function searchHistoryCardOutput(
  entry: SearchHistoryEntry
): string | null {
  if (entry.card === null || entry.card === undefined) return null
  try {
    return JSON.stringify(entry.card)
  } catch {
    return null
  }
}
