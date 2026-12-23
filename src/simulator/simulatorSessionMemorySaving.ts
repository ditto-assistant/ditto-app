import type { Session } from "@/api/sessions"

const STORAGE_KEY = "ditto-simulator-session-memory-saving"

function savedMemorySaving(): Record<string, boolean> {
  try {
    const value: unknown = JSON.parse(
      globalThis.localStorage?.getItem(STORAGE_KEY) ?? "{}"
    )
    if (!value || typeof value !== "object" || Array.isArray(value)) return {}
    return Object.fromEntries(
      Object.entries(value).filter(([, saving]) => typeof saving === "boolean")
    ) as Record<string, boolean>
  } catch {
    return {}
  }
}

/**
 * Replay the tester's "Save to Ditto memories" choices onto existing
 * sessions, so a simulator reinit shows the setting they picked rather than
 * the seeded one.
 */
export function restoreSimulatorSessionMemorySaving(sessions: Session[]): void {
  const saved = savedMemorySaving()
  for (const session of sessions) {
    if (Object.hasOwn(saved, session.id)) {
      session.memorySaving = saved[session.id]
    }
  }
}

export function persistSimulatorSessionMemorySaving(
  sessionId: string,
  memorySaving: boolean
): void {
  try {
    globalThis.localStorage?.setItem(
      STORAGE_KEY,
      JSON.stringify({ ...savedMemorySaving(), [sessionId]: memorySaving })
    )
  } catch {
    // Private-mode storage must not prevent the toggle in the current tab.
  }
}
