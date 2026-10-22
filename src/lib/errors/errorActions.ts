import type { UserErrorAction, UserFacingError } from "./userFacingError"

/**
 * The app-level handlers behind an error's action button. Toasts are raised
 * from plain functions with no router or surface context, so the shell
 * registers these once (ErrorActionHost) and notifyError looks them up. A
 * handler gets the error, so one action can land on the setting that fixes
 * that particular code.
 */
export type ErrorActionHandlers = Partial<
  Record<UserErrorAction, (error: UserFacingError) => void>
>

let handlers: ErrorActionHandlers = {}

export function setErrorActionHandlers(next: ErrorActionHandlers): () => void {
  handlers = next
  return () => {
    if (handlers === next) handlers = {}
  }
}

export function errorActionHandler(
  action: UserErrorAction | undefined
): ((error: UserFacingError) => void) | undefined {
  return action ? handlers[action] : undefined
}
