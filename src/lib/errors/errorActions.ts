import type { UserErrorAction } from "./userFacingError"

/**
 * The app-level handlers behind an error's action button. Toasts are raised
 * from plain functions with no router or surface context, so the shell
 * registers these once (ErrorActionHost) and notifyError looks them up.
 */
export type ErrorActionHandlers = Partial<Record<UserErrorAction, () => void>>

let handlers: ErrorActionHandlers = {}

export function setErrorActionHandlers(next: ErrorActionHandlers): () => void {
  handlers = next
  return () => {
    if (handlers === next) handlers = {}
  }
}

export function errorActionHandler(
  action: UserErrorAction | undefined
): (() => void) | undefined {
  return action ? handlers[action] : undefined
}
