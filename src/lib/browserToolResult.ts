import {
  type BrowserSession,
  BrowserSessionSchema,
} from "@/api/browserSessions"

export const isBrowserToolName = (name: string | undefined) =>
  name === "computer_browser" || (name?.startsWith("browser_") ?? false)

const parseJSON = (value: string): unknown => {
  try {
    return JSON.parse(value)
  } catch {
    return undefined
  }
}

/**
 * Reads the live-browser metadata a browser tool returns at the top level of
 * its own result.
 */
export function parseBrowserToolResult(value: unknown): BrowserSession | null {
  if (typeof value === "string") {
    const decoded = parseJSON(value)
    return decoded === undefined ? null : parseBrowserToolResult(decoded)
  }
  const result = BrowserSessionSchema.safeParse(value)
  return result.success ? result.data : null
}

// Deep enough for a Code Mode script that wraps its calls in an object or an
// array ({ return: { first: <session> } }), shallow enough that a large tool
// result is not walked exhaustively.
const MAX_SEARCH_DEPTH = 4

/**
 * Finds live-browser metadata anywhere in a tool result, not just at its root.
 *
 * A direct browser tool call returns the session as its whole result, but in
 * Code Mode the same payload is whatever the script did with it, nested inside
 * the run_code envelope (`{ return, console, error }`). Callers that only want
 * to know "did this result put a browser session on screen" — auto-opening the
 * live view, or deciding a result is interactive — need it wherever it landed.
 *
 * Only a session with a view URL counts: without one there is nothing to show.
 */
export function findBrowserSessionInToolResult(
  value: unknown,
  depth = 0
): BrowserSession | null {
  if (depth > MAX_SEARCH_DEPTH || value === null || value === undefined) {
    return null
  }
  if (typeof value === "string") {
    // Every streamed tool result passes through here, so skip the parse for the
    // overwhelming majority that cannot be carrying a session. Match the bare
    // key so a re-encoded payload (`{\"viewUrl\":…}`) still gets through.
    if (!value.includes("viewUrl")) return null
    const decoded = parseJSON(value)
    return decoded === undefined
      ? null
      : findBrowserSessionInToolResult(decoded, depth)
  }
  if (typeof value !== "object") return null

  // A session with a view URL is the answer. One without is not: keep walking,
  // since a viewless wrapper can still hold the live session underneath it.
  const session = parseBrowserToolResult(value)
  if (session?.viewUrl) return session

  for (const child of Object.values(value)) {
    const found = findBrowserSessionInToolResult(child, depth + 1)
    if (found) return found
  }
  return null
}

/**
 * True when a live browser session is still on a cold-start `about:blank` page
 * with no real title. Legitimate desktop takeovers with an empty URL (`""`)
 * are not treated as blank.
 */
export function isAboutBlankBrowserSession(
  session: Pick<BrowserSession, "page"> | null | undefined
): boolean {
  const url = session?.page?.url?.trim().toLowerCase() ?? ""
  if (url !== "about:blank") return false
  const title = session?.page?.title?.trim().toLowerCase() ?? ""
  return !title || title === "about:blank"
}

function hasUnrenderedBrowserResult(value: unknown, depth = 0): boolean {
  if (depth > MAX_SEARCH_DEPTH || value === null || value === undefined) {
    return false
  }
  if (typeof value === "string") {
    if (!value.includes("rendered")) return false
    const decoded = parseJSON(value)
    return decoded === undefined
      ? false
      : hasUnrenderedBrowserResult(decoded, depth + 1)
  }
  if (typeof value !== "object") return false
  if (
    !Array.isArray(value) &&
    (value as Record<string, unknown>).rendered === false
  ) {
    return true
  }
  for (const child of Object.values(value)) {
    if (hasUnrenderedBrowserResult(child, depth + 1)) return true
  }
  return false
}

/**
 * True when a tool result carries a cold-start `about:blank` session AND
 * explicitly reported `rendered: false`, meaning no real page was shown yet
 * and a standalone "Remote computer ready" card would be premature noise.
 */
export function isSuppressedBlankBrowserResult(
  value: unknown,
  session: Pick<BrowserSession, "page"> | null | undefined
): boolean {
  return (
    isAboutBlankBrowserSession(session) && hasUnrenderedBrowserResult(value)
  )
}
