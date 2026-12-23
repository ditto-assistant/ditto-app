/**
 * What a thread row shows where its title goes, while the real title is still
 * being generated.
 *
 * A thread created for a first message is stored with a writer default —
 * "New Thread" from `sessioncache.CreateAgentThread`, "New Chat" from the
 * thread-shell writers — and only gets a real name once a model has read the
 * opening prompt. Those defaults are internal: they are not what the user
 * called the chat, they contradict the button that opened it ("New chat"), and
 * "New Thread" sitting in the sidebar reads as the final name rather than as a
 * title that has not arrived yet.
 *
 * So no surface renders them. A row whose title is still a placeholder shows a
 * loading shimmer while a title is on its way, and a neutral label once nothing
 * is coming. `threadTitleDisplay` is the single place that decides which.
 *
 * The placeholder list mirrors `isPlaceholderThreadTitles` in the backend's
 * pkg/services/filestorage/sessioncache/session_titles.go, which is what the
 * auto-titler uses to decide a thread may still be renamed. Keep the two in
 * step: a title this file treats as real but the backend treats as a
 * placeholder would be replaced under the user; the reverse shimmers forever.
 */

/**
 * Titles writers give a thread before anyone has named it. Compared
 * lower-cased and trimmed.
 *
 * The MCP-session ("Session Jan 2 15:04") and inference-session
 * ("claude-code 9e9a93c3") placeholders the backend also recognises are
 * deliberately absent. Those threads stand for an external session rather than
 * a chat the user opened, their names arrive from a different path, and a
 * shimmer on them would promise a title that this flow never requests.
 */
const WRITER_DEFAULT_TITLES: ReadonlySet<string> = new Set([
  "new thread",
  "new chat",
  "untitled",
  "untitled agent",
  "untitled thread",
])

/**
 * Whether a title is still a writer default (or empty) rather than a name a
 * user typed or a model produced.
 */
export function isPlaceholderThreadTitle(title: string | null | undefined) {
  const trimmed = (title ?? "").trim()
  if (trimmed === "") return true
  return WRITER_DEFAULT_TITLES.has(trimmed.toLowerCase())
}

/** Either the text to render, or the instruction to render a shimmer. */
export type ThreadTitleDisplay =
  | { kind: "title"; text: string }
  | { kind: "pending" }

export interface ThreadTitleDisplayOptions {
  /**
   * True while a title request for this thread is in flight. Only consulted
   * when the stored title is still a placeholder.
   */
  generating?: boolean
  /**
   * A local stand-in derived from the opening prompt, used when titling
   * finished without producing a name. Shown in preference to the neutral
   * label because it says what the chat is about; never persisted.
   */
  fallbackTitle?: string | null
  /** Neutral, localized label for a thread that has no name and none coming. */
  untitledLabel: string
}

/**
 * Resolves what a row shows in place of its title.
 *
 * Order matters: a real title always wins, an in-flight request shimmers
 * rather than flashing a stand-in that is about to be replaced, and the
 * neutral label is the last resort. A writer default is never returned.
 */
export function threadTitleDisplay(
  title: string | null | undefined,
  options: ThreadTitleDisplayOptions
): ThreadTitleDisplay {
  const trimmed = (title ?? "").trim()
  if (!isPlaceholderThreadTitle(trimmed))
    return { kind: "title", text: trimmed }
  if (options.generating) return { kind: "pending" }
  // The stand-in is derived from the user's own prompt, so it can BE a writer
  // default — someone whose first message is "new chat" would otherwise put
  // exactly the string this module exists to hide back on screen.
  const fallback = (options.fallbackTitle ?? "").trim()
  if (fallback !== "" && !isPlaceholderThreadTitle(fallback))
    return { kind: "title", text: fallback }
  return { kind: "title", text: options.untitledLabel }
}

/** How many words of an opening prompt the local stand-in keeps. */
const FALLBACK_TITLE_WORDS = 8
/** Rune cap on the local stand-in, matching the backend's MaxTitleRunes. */
const FALLBACK_TITLE_MAX_CHARS = 80

/**
 * A local stand-in title from the opening prompt, for when the backend's
 * titler gave up. Mirrors `threadtitles.FallbackTitle` so the shape of the
 * name does not change depending on which side produced it.
 */
export function localFallbackThreadTitle(prompt: string): string {
  const words = prompt.trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return ""
  const text = words.slice(0, FALLBACK_TITLE_WORDS).join(" ")
  const capped =
    text.length > FALLBACK_TITLE_MAX_CHARS
      ? text.slice(0, FALLBACK_TITLE_MAX_CHARS).trimEnd()
      : text
  return capped.replace(/[.!:;,]+$/, "").trim()
}
