import { msg, type TranslateFn } from "@/i18n"
import {
  type Notification,
  notificationPreviewText,
} from "@/components/notifications/notificationList"
import { chatAgentNames } from "@/components/notifications/notificationSenders"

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

/** The line under a row's title. A question card's says who is asking. */
export function notificationPreview(
  entry: Notification,
  t: TranslateFn
): string {
  const agent =
    entry.cardUI && chatAgentNames().get(entry.thread?.sessionId ?? "")
  return agent
    ? t(msg("From {{name}}"), { name: agent })
    : replyNotificationText(entry, notificationPreviewText(entry), t)
}

/** A title that says which agent replied, once this app has listed its chat. */
export function notificationTitle(
  entry: Pick<Notification, "serverKind" | "thread" | "title">,
  t: TranslateFn
): string {
  const agent = chatAgentNames().get(entry.thread?.sessionId ?? "")
  return agent && entry.title === "Ditto replied"
    ? t(msg("{{name}} replied"), { name: agent })
    : replyNotificationText(entry, entry.title, t)
}
