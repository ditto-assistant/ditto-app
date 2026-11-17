/**
 * A plain notice that the composer sent a message. Conversational onboarding
 * listens for the first one (DITTO-2676); nothing else should need it.
 */
const listeners = new Set<() => void>()

/** The composer calls this once a message is on its way. */
export function notePromptSent(): void {
  for (const listener of [...listeners]) {
    // A listener's failure is its own: never the send's, never the others'.
    try {
      listener()
    } catch (error) {
      console.error("A prompt-sent listener failed:", error)
    }
  }
}

/** Returns the unsubscribe. */
export function onPromptSent(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
