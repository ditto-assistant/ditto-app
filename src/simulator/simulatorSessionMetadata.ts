import { type Session, SessionMetadataSchema } from "@/api/sessions"

const STORAGE_KEY = "ditto-simulator-session-metadata"

function savedMetadata(): Record<string, Session["metadata"]> {
  try {
    const value: unknown = JSON.parse(
      globalThis.localStorage?.getItem(STORAGE_KEY) ?? "{}"
    )
    if (!value || typeof value !== "object" || Array.isArray(value)) return {}
    return Object.fromEntries(
      Object.entries(value).filter(
        ([, metadata]) =>
          SessionMetadataSchema.nullable().safeParse(metadata).success
      )
    )
  } catch {
    return {}
  }
}

/** Replay only explicit configuration writes to existing sessions. */
export function restoreSimulatorSessionMetadata(sessions: Session[]): void {
  const saved = savedMetadata()
  for (const session of sessions) {
    if (Object.hasOwn(saved, session.id)) session.metadata = saved[session.id]
  }
}

export function persistSimulatorSessionMetadata(session: Session): void {
  try {
    globalThis.localStorage?.setItem(
      STORAGE_KEY,
      JSON.stringify({
        ...savedMetadata(),
        [session.id]: session.metadata ?? null,
      })
    )
  } catch {
    // Private-mode storage must not prevent editing in the current tab.
  }
}
