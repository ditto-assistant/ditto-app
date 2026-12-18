import type { MainSurface } from "@/hooks/useHomeScreen"

/** The title `index.html` ships with, kept for signed-out and unknown views. */
export const DEFAULT_DOCUMENT_TITLE = "Ditto: One agent that runs everything"

const APP_NAME = "Ditto"
const SEPARATOR = " · "

/**
 * Join the names of the current view, most specific first, into a tab title:
 * `["Connectors", "Settings"]` becomes "Connectors · Settings · Ditto".
 * Blank parts and a part that repeats the one before it are dropped, so a
 * view never reads "Settings · Settings". With nothing to name, the default
 * title stays.
 */
export function composeDocumentTitle(
  parts: readonly (string | null | undefined)[]
): string {
  const names: string[] = []
  for (const part of parts) {
    const name = part?.trim()
    if (!name || name === names.at(-1)) continue
    names.push(name)
  }
  if (names.length === 0) return DEFAULT_DOCUMENT_TITLE
  if (names.at(-1) !== APP_NAME) names.push(APP_NAME)
  return names.join(SEPARATOR)
}

export interface ShellDocumentTitleInput {
  surface: MainSurface
  /** What the shell header names the view (agent, thread, "Library"…). */
  headerTitle: string
  /** The open Settings tab's own title ("Connectors"). */
  settingsTabTitle: string
  /** "Settings", translated. */
  settingsLabel: string
  /** The open Library tab ("Folders"), when the Library list is showing. */
  libraryTabLabel?: string
  /**
   * "Memories", translated, when /files shows the memory list or graph. The
   * page's heading and the sidebar call it Memories, so the tab does too.
   */
  memoriesLabel?: string
  /** The memory subject open on the Memories surface ("Omar"). */
  subjectName?: string
}

/**
 * The tab title for a signed-in view (WCAG 2.4.2): each view names itself so
 * tabs, bookmarks, history and screen readers can tell them apart.
 */
export function shellDocumentTitle(input: ShellDocumentTitleInput): string {
  switch (input.surface) {
    case "settings":
      return composeDocumentTitle([input.settingsTabTitle, input.settingsLabel])
    case "files":
      return composeDocumentTitle([
        input.libraryTabLabel,
        input.memoriesLabel || input.headerTitle,
      ])
    case "memories":
      return composeDocumentTitle([input.subjectName, input.headerTitle])
    default:
      return composeDocumentTitle([input.headerTitle])
  }
}
