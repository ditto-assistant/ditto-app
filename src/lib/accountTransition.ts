/** A mounted surface that must finish composing before its account changes. */
export interface AccountTransitionParticipant {
  waitUntilReady: () => Promise<void>
  ready: () => boolean
  /** Isolate the old account synchronously; return an undo for a failed change. */
  isolate: () => () => void
}

const participants = new Set<AccountTransitionParticipant>()

export function registerAccountTransitionParticipant(
  participant: AccountTransitionParticipant
) {
  participants.add(participant)
  return () => participants.delete(participant)
}

/**
 * Wait for all mounted participants, then isolate and change the account in
 * one task. A new composition or mount while waiting restarts the readiness
 * check. A synchronous failure restores what was isolated.
 */
export async function runAccountTransition<T>(
  change: (restore: () => void) => T,
  shouldRun: () => boolean = () => true,
  mayRestore: () => boolean = () => true
): Promise<T | undefined> {
  for (;;) {
    if (!shouldRun()) return undefined
    const current = [...participants]
    await Promise.all(
      current.map((participant) => participant.waitUntilReady())
    )
    if (
      current.length !== participants.size ||
      current.some(
        (participant) => !participants.has(participant) || !participant.ready()
      )
    )
      continue

    if (!shouldRun()) return undefined

    const undo: Array<() => void> = []
    let restored = false
    const restore = () => {
      if (restored || !mayRestore()) return
      restored = true
      for (const callback of undo.reverse()) callback()
    }
    try {
      for (const participant of current) undo.push(participant.isolate())
      return change(restore)
    } catch (error) {
      restore()
      throw error
    }
  }
}
