import { msg } from "@/i18n"
import { getErrorCode, hasErrorStatus } from "@/types/errors"

/**
 * The server has no such file for this person. It gives the same answer when
 * they lost access to the Space, so don't say for certain that it was deleted.
 * A file whose stored text is missing is also a 404, but without this code.
 */
export function isFileGone(error: unknown): boolean {
  return (
    hasErrorStatus(error, 404) && getErrorCode(error) === "artifact_not_found"
  )
}

export const FILE_GONE = msg(
  "This file was deleted, or you no longer have access to it."
)
