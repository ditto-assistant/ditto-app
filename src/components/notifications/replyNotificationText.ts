import { msg, type TranslateFn } from "@/i18n"
import {
  getNotificationContent,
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

export function closedWorkflowRequest(entry: Notification): boolean {
  return (
    entry.serverKind === "workflow_needs_you" &&
    !entry.workflowFailed &&
    (entry.done === true || entry.actionable === false)
  )
}

// The inbox has no separate name field. Keep only the quoted workflow
// name from known question/approval templates. Never replay unknown demands.
function historicalWorkflowName({ title, body }: Notification): string {
  // Pending decisions use the workflow name as their title. An answer
  // accepted in this drawer still has that shape until the inbox refreshes.
  if (
    body === "Waiting for your answer" ||
    body === "Waiting for your approval"
  )
    return title
  return (
    /^"(.+)" (?:has a question for you |paused at step )/u.exec(body)?.[1] ?? ""
  )
}

/** A resolved request must not replay a saved prompt in the drawer or list. */
export function notificationContent(entry: Notification) {
  return closedWorkflowRequest(entry)
    ? { description: historicalWorkflowName(entry), title: undefined }
    : getNotificationContent(entry.id)
}

/** A title that says which agent replied, once this app has listed its chat. */
export function notificationTitle(entry: Notification, t: TranslateFn): string {
  if (closedWorkflowRequest(entry)) return t(msg("Workflow run"))
  const agent = chatAgentNames().get(entry.thread?.sessionId ?? "")
  return agent && entry.title === "Ditto replied"
    ? t(msg("{{name}} replied"), { name: agent })
    : replyNotificationText(entry, entry.title, t)
}
