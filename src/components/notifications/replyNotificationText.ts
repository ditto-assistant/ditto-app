import { msg, type TranslateFn } from "@/i18n"
import type { Notification } from "@/components/notifications/notificationList"

/**
 * The server saves these sentences in English with each finished chat turn.
 * Everything else in a `turn_completed` row quotes the person, so only an exact
 * match is translated.
 */
const SERVER_COPY = new Set<string>([
  msg("Ditto replied"),
  msg("Ditto finished working"),
  msg("Background task update couldn't be posted"),
  msg("A message couldn't be answered"),
  msg("Workflow is ready to review"),
  msg("Workflow change is ready to review"),
  msg("Workflow authoring could not start"),
  msg("Workflow authoring was interrupted"),
  msg("Your message has a reply waiting."),
  msg("Open the chat to see the update."),
  msg("Open the chat to see the result."),
  msg("Open the chat for details."),
  msg("Open the chat to check its outcome."),
])

/** A row's title or preview text, in the person's language where we wrote it. */
export function replyNotificationText(
  entry: Pick<Notification, "serverKind">,
  text: string,
  t: TranslateFn
): string {
  return entry.serverKind === "turn_completed" && SERVER_COPY.has(text)
    ? t(text)
    : text
}
