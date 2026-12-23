import type { Session } from "@/api/sessions"

const STORAGE_KEY = "ditto-simulator-session-titles"

function savedTitles(): Record<string, string> {
  try {
    const parsed: unknown = JSON.parse(
      globalThis.localStorage?.getItem(STORAGE_KEY) ?? "{}"
    )
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      return {}
    return Object.fromEntries(
      Object.entries(parsed).filter(([, title]) => typeof title === "string")
    )
  } catch {
    return {}
  }
}

/** Replay explicit title edits only; never synthesize sessions or replace defaults. */
export function restoreSimulatorSessionTitles(sessions: Session[]): string[] {
  const titles = savedTitles()
  const restored: string[] = []
  for (const session of sessions) {
    if (Object.hasOwn(titles, session.id)) {
      session.title = titles[session.id]!
      restored.push(session.id)
    }
  }
  return restored
}

export function persistSimulatorSessionTitle(id: string, title: string): void {
  try {
    globalThis.localStorage?.setItem(
      STORAGE_KEY,
      JSON.stringify({ ...savedTitles(), [id]: title })
    )
  } catch {
    // Storage can be unavailable in private mode; this tab still owns the edit.
  }
}
