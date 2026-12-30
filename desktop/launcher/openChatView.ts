/** Which apps the bar can write in, and where in them a message can go. Pure. */
import type { LauncherApp } from "./model"
import type { Group, Row } from "./view"

export type OpenChatTarget = "current" | "new"

/** Claude Desktop drops anything past this from a link. */
export const MAX_LINK_PROMPT = 14_336

/** By the name of the app on disk. The ids are shared with the backend. */
const CHAT_APPS: Record<string, string> = {
  Beeper: "beeper",
  "Beeper Desktop": "beeper",
  ChatGPT: "chatgpt",
  Claude: "claude",
  Discord: "discord",
  Messages: "messages",
  Messenger: "messenger",
  "Microsoft Teams": "teams",
  Perplexity: "perplexity",
  Signal: "signal",
  Slack: "slack",
  Telegram: "telegram",
  "Telegram Desktop": "telegram",
  WhatsApp: "whatsapp",
}

/** What the backend calls this app, or null when it takes no messages here. */
export const chatAppId = (app: LauncherApp): string | null =>
  Object.hasOwn(CHAT_APPS, app.name) ? CHAT_APPS[app.name] : null

/** Only Claude has a link that starts a chat with the message in it. */
export const hasNewChat = (app: LauncherApp) => chatAppId(app) === "claude"

export const openChatTab = (app: LauncherApp): Row["tab"] =>
  chatAppId(app)
    ? { label: "Send a message", action: { type: "write-open-chat", app } }
    : undefined

/** Why this message cannot go there as it is, or "". */
export function openChatProblem(
  app: LauncherApp,
  target: OpenChatTarget,
  text: string,
  files: number
): string {
  if (files > 0)
    return `${app.name} takes text only here. Remove the files to send.`
  const over = text.trim().length - MAX_LINK_PROMPT
  return target === "new" && over > 0
    ? `${over.toLocaleString("en")} characters too long for a new chat`
    : ""
}

export function openChatGroup(
  app: LauncherApp,
  text: string,
  files: number
): Group {
  const row = (target: OpenChatTarget, title: string, detail: string): Row => ({
    key: `open-chat:${target}`,
    title,
    detail: openChatProblem(app, target, text, files) || detail,
    icon: { type: "app", id: app.id },
    kind: app.name,
    action: { type: "send-open-chat", app, target },
  })
  return {
    label: "Send to",
    rows: [
      row("current", "Current conversation", `Whatever is open in ${app.name}`),
      ...(hasNewChat(app)
        ? [
            row(
              "new",
              "New chat",
              `Fills it in. Press Enter in ${app.name} to send`
            ),
          ]
        : []),
    ],
  }
}
