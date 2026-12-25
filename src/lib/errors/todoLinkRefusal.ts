import { getErrorCode } from "@/types/errors"
import { msg, type TranslateFn } from "@/i18n"

/**
 * Why Ditto refused a link on a to-do (DITTO-4319, backend
 * pkg/api/v5/todos.go), for the link field itself: sending the same link again
 * can't work, so it isn't a toast that says to try again. Undefined for any
 * other failure.
 */
export function todoLinkRefusal(
  error: unknown,
  t: TranslateFn
): string | undefined {
  switch (getErrorCode(error)) {
    // An older backend sends todo_invalid for every refused link.
    case "todo_invalid":
    case "todo_link_unsupported":
      return t(
        msg(
          "This link can't be added. Use a web page, such as an issue, pull request or document, or another to-do in this Space. Image files, meeting links, sign-in links and other Ditto pages don't work here."
        )
      )
    case "todo_link_not_in_space":
      return t(
        msg("You can only link to another to-do that's in the same Space.")
      )
    case "todo_link_limit":
      return t(
        msg(
          "This to-do has as many links as it can hold. Remove one to add another."
        )
      )
    default:
      return undefined
  }
}
