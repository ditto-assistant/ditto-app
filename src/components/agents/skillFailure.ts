import type { TranslateFn } from "@/i18n"
import { toUserFacingError } from "@/lib/errors"
import { DittoBackendError } from "@/types/errors"

/** An error whose text was written for the person and is shown unchanged. */
export class SkillNotice extends Error {}

/**
 * One line for a failed skill change. `operation` is a whole sentence, such as
 * "Couldn't save skills."
 */
export function skillFailureText(
  error: unknown,
  operation: string,
  t: TranslateFn
): string {
  if (error instanceof SkillNotice) return error.message
  // The skills routes refuse without a code. Their text says which field or
  // limit to change (400) or that the skills changed elsewhere (409), and the
  // person can't fix the skill without it.
  if (
    error instanceof DittoBackendError &&
    (error.status === 400 || error.status === 409) &&
    error.backendMessage
  ) {
    const reason = error.backendMessage
    return `${operation} ${reason[0].toUpperCase()}${reason.slice(1)}`
  }
  return `${operation} ${toUserFacingError(error, t).message}`
}
