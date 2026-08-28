import {
  GenUICardTransportSchema,
  type GenUISection,
} from "@/components/chat-message/genUIProtocol"

/**
 * Hard limits from GenUICardTransportSchema. Exceeding any of them makes the
 * merged card fail validation and render as nothing, so every builder here
 * truncates rather than trusting its input.
 */
/** uiId of the placeholder card shown while Ditto works. Exported so the
 * surface can claim responses typed against it — the placeholder is a real,
 * answerable card, not just a spinner. */
export const PROVISIONAL_CARD_UI_ID = "search-instant"

const MAX_SECTIONS = 5
const MAX_ITEMS_PER_SECTION = 8

/** One deterministic, client-side hit, flattened out of its typed source. */
export interface InstantHit {
  id: string
  label: string
  description?: string
  value?: string
}

export interface InstantGroup {
  title: string
  hits: InstantHit[]
}

/**
 * Folds the instant client-side hits into the card Ditto returned, so the
 * surface shows one panel instead of a card sitting above a second list the
 * user has to reconcile by eye.
 *
 * Ditto's own sections stay first: it answers the question, and the instant
 * hits are the literal matches backing it up. When the combination would
 * exceed the schema's five-section ceiling, the instant groups are what get
 * dropped — losing a duplicate of something already listed elsewhere in the UI
 * beats dropping part of the answer.
 *
 * Returns null when the payload is not a card this can safely extend, so the
 * caller falls back to rendering the raw output rather than dropping it.
 */
export function mergeInstantResultsIntoCard(
  cardOutput: string,
  groups: readonly InstantGroup[]
): string | null {
  let parsedJSON: unknown
  try {
    parsedJSON = JSON.parse(cardOutput)
  } catch {
    return null
  }

  const parsed = GenUICardTransportSchema.safeParse(parsedJSON)
  if (!parsed.success) return null

  const room = MAX_SECTIONS - parsed.data.sections.length
  if (room <= 0) return cardOutput

  const extraSections = instantGroupsToSections(groups).slice(0, room)
  if (extraSections.length === 0) return cardOutput

  // Spread the ORIGINAL parsed JSON, not the schema output: the transport
  // schema strips unknown keys, so re-serializing only what it knows about
  // would silently drop fields a newer backend added.
  const merged = {
    ...(parsedJSON as Record<string, unknown>),
    sections: [...parsed.data.sections, ...extraSections],
  }
  return JSON.stringify(merged)
}

/**
 * Exported for the "still waiting" panel, which renders the same sections
 * inside a placeholder card so the layout does not jump when Ditto's answer
 * replaces it.
 */
export function instantGroupsToSections(
  groups: readonly InstantGroup[]
): GenUISection[] {
  return groups
    .filter((group) => group.hits.length > 0)
    .slice(0, MAX_SECTIONS)
    .map((group) => ({
      type: "facts" as const,
      title: group.title,
      body: "",
      items: group.hits.slice(0, MAX_ITEMS_PER_SECTION).map((hit) => ({
        id: hit.id,
        label: hit.label,
        // value and description are required by GenUIItemSchema — omitting
        // them fails validation and renders the whole card as nothing.
        value: hit.value ?? "",
        description: hit.description ?? "",
        // These hits are already final, unlike Ditto's own in-progress items,
        // so they render the settled mark rather than a spinner.
        status: "complete" as const,
      })),
    }))
}

/**
 * Wraps Ditto's prose answer in a card.
 *
 * The backend requires gen_ui via tool_choice for this surface, but a model
 * can still answer in prose, and this surface has no bubble to fall back on —
 * the answer would simply be discarded. Rather than depend on the model
 * complying, the text is piped into a card here so a Search always ends in one.
 *
 * Split into paragraphs so a long answer reads as sections rather than one
 * wall of text. Returns null only when there is no text to wrap.
 */
export function answerCardFromText(
  query: string,
  text: string,
  groups: readonly InstantGroup[] = []
): string | null {
  const trimmed = text.trim()
  if (!trimmed) return null

  const paragraphs = trimmed
    .split(/\n{2,}/)
    .map((part) => part.trim())
    .filter(Boolean)

  // One section holds the answer; the schema caps sections at five, and the
  // instant matches still need room, so the prose is capped well below that.
  const answerSections: GenUISection[] = paragraphs
    .slice(0, 3)
    .map((body, index) => ({
      type: "text" as const,
      title: index === 0 ? "Answer" : "",
      body,
      items: [],
    }))

  const overflow = paragraphs.slice(3).join("\n\n")
  if (overflow && answerSections.length > 0) {
    const last = answerSections[answerSections.length - 1]
    last.body = `${last.body}\n\n${overflow}`
  }

  const room = MAX_SECTIONS - answerSections.length
  const extra = instantGroupsToSections(groups).slice(0, Math.max(room, 0))

  return JSON.stringify({
    kind: "gen_ui",
    version: "1",
    uiId: "search-answer",
    placement: "inline",
    presentation: "status",
    state: "complete",
    eyebrow: "SEARCH",
    title: query ? `Results for “${query}”` : "Results",
    summary: "",
    sections: [...answerSections, ...extra],
    actions: [],
  })
}

/**
 * A minimal valid card used while Ditto is still working, so the instant hits
 * appear immediately in the panel shape the final answer will occupy.
 *
 * Returns null when there is nothing to show: the schema requires at least one
 * section, so an empty placeholder would not validate.
 */
export function provisionalInstantCard(
  query: string,
  groups: readonly InstantGroup[],
  // The placeholder used to hardcode "working", so it claimed Ditto was still
  // looking whether the turn had finished, failed, or never started — and it
  // sits above the error state in the panel, hiding it. The caller passes the
  // real status so the card cannot lie about what is happening.
  phase: "idle" | "working" | "failed" = "working"
): string | null {
  const sections = instantGroupsToSections(groups)
  if (sections.length === 0) return null

  const summary =
    phase === "working"
      ? "Ditto is still looking through your memories."
      : phase === "failed"
        ? "Ditto could not answer this one. These are the exact matches."
        : "Exact matches. Press Enter to ask Ditto."

  return JSON.stringify({
    kind: "gen_ui",
    version: "1",
    uiId: PROVISIONAL_CARD_UI_ID,
    placement: "inline",
    presentation: "status",
    state:
      phase === "failed" ? "failed" : phase === "idle" ? "complete" : "working",
    eyebrow: "SEARCH",
    title: query ? `Results for “${query}”` : "Results",
    summary,
    sections,
    actions: [],
  })
}
