/**
 * A start that timed out may still have created its task, so sending the same
 * request again could run it twice. The guard remembers the one request that
 * timed out (account, workspace and prompt) until the user changes any of
 * them; a different prompt or workspace is a new request.
 */
export function createStartTimeoutGuard() {
  let held: string | null = null
  const key = (uid: string, kgID: string, prompt: string) =>
    [uid, kgID, prompt.trim()].join("\u0000")
  return {
    hold(uid: string, kgID: string, prompt: string) {
      held = key(uid, kgID, prompt)
    },
    holds(uid: string, kgID: string, prompt: string) {
      return held === key(uid, kgID, prompt)
    },
  }
}
