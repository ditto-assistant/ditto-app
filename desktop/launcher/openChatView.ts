/** Which apps the bar can write in, and where in them a message can go. Pure. */
import type { ListedChat } from "./chatList"
import type { LauncherApp } from "./model"
import { matchScore, NAMED_SCORE } from "./rank"
import type { Group, Row } from "./view"

/** A listed chat goes by its name, so a list that reorders can't swap it. */
export type OpenChatTarget = "current" | "new" | `chat:${number}:${string}`

const chatTarget = (chat: ListedChat): OpenChatTarget =>
  `chat:${chat.nth}:${chat.name}`

/** The chat this means, if the app still lists it. */
export const findTarget = (listed: OpenChats, target: OpenChatTarget) =>
  listed.chats.find((chat) => chatTarget(chat) === target)

/** What an app's window shows: the open conversation and the others. */
export interface OpenChats {
  appId: string
  open: string
  chats: ListedChat[]
  /** Pictures of the chats that have one, by name. */
  faces?: Record<string, string>
  /** It lists its chats only once its window was in view. */
  hidden?: true
}

/** A saved list. What is open now is anyone's guess, so it doesn't say. */
export function parseOpenChats(saved: unknown): OpenChats | null {
  const row = (saved ?? {}) as Partial<Record<keyof OpenChats, unknown>>
  if (typeof row.appId !== "string" || !Array.isArray(row.chats)) return null
  const chats = row.chats.flatMap((raw: unknown): ListedChat[] => {
    const chat = (raw ?? {}) as Partial<Record<keyof ListedChat, unknown>>
    const { name, section, nth, project } = chat
    return typeof name === "string" &&
      name &&
      Number(nth) >= 0 &&
      Number.isInteger(nth)
      ? [
          {
            name,
            section: typeof section === "string" ? section : "",
            nth: nth as number,
            project: project === true,
          },
        ]
      : []
  })
  return { appId: row.appId, open: "", chats }
}

/**
 * A newer list that still has the chat that is chosen in the bar, so Enter
 * can't go to another one because that one just left the list.
 */
export function keepChosen(
  listed: OpenChats,
  before: OpenChats | null,
  chosen: OpenChatTarget | null
): OpenChats {
  if (!chosen || before?.appId !== listed.appId) return listed
  const chat = findTarget(before, chosen)
  return !chat || chat.name === listed.open || findTarget(listed, chosen)
    ? listed
    : { ...listed, chats: [...listed.chats, chat] }
}

export function parseChatTarget(value: unknown): OpenChatTarget | null {
  if (value === "current" || value === "new") return value
  return typeof value === "string" && /^chat:\d{1,3}:/.test(value)
    ? (value as OpenChatTarget)
    : null
}

/** Claude Desktop drops anything past this from a link. */
export const MAX_LINK_PROMPT = 14_336

/** By the name of the app on disk. The ids are shared with the backend. */
const CHAT_APPS: Record<string, string> = {
  Beeper: "beeper",
  "Beeper Desktop": "beeper",
  ChatGPT: "chatgpt",
  "Grok Bot": "grok-bot",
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

const HITS = 4

/** The chats and projects of the apps on this Mac that a search names. */
export function openChatHits(
  query: string,
  input: { apps: readonly LauncherApp[]; openLists: readonly OpenChats[] }
) {
  if (query.length < 2) return []
  return input.openLists
    .flatMap(({ appId, chats, faces }) => {
      const app = input.apps.find(({ id }) => id === appId)
      if (!app || !chatAppId(app)) return []
      return chats.map((chat) => {
        const match = Math.max(
          matchScore(query, chat.name),
          // "claude garden" says which app is meant.
          matchScore(query, `${app.name} ${chat.name}`) - 50
        )
        const target = chatTarget(chat)
        const action = { type: "write-open-chat", app, target } as const
        const face =
          faces && Object.hasOwn(faces, chat.name) ? faces[chat.name] : ""
        const row: Row = {
          key: `found-chat:${app.id}:${target}`,
          title: chat.name,
          detail: chat.section,
          icon: face
            ? { type: "face", src: face }
            : { type: "app", id: app.id },
          kind: chat.project ? `${app.name} project` : app.name,
          action,
          tab: { label: "Write", action },
        }
        // An app or agent of the same name is what was meant.
        return { app, target, row, match, score: match - 60 }
      })
    })
    .filter(({ match }) => match >= NAMED_SCORE)
    .sort((a, b) => b.score - a.score)
    .slice(0, HITS)
}

/** Pictures go through the clipboard, which holds only these for certain. */
const PICTURES = new Set(["image/png", "image/jpeg", "image/webp"])

/** Why this message cannot go there as it is, or "". */
export function openChatProblem(
  app: LauncherApp,
  target: OpenChatTarget,
  text: string,
  files: readonly { type: string }[]
): string {
  if (files.some((file) => !PICTURES.has(file.type)))
    return "Only text and pictures can go here. Remove the other files."
  if (files.length > 0 && !text.trim())
    return "Type a message to go with the picture"
  const over = text.trim().length - MAX_LINK_PROMPT
  return target === "new" && over > 0
    ? `${over.toLocaleString("en")} characters too long for a new chat`
    : ""
}

export function openChatGroup(
  app: LauncherApp,
  text: string,
  files: readonly { type: string }[],
  listed: OpenChats | null
): Group[] {
  const row = (
    target: OpenChatTarget,
    title: string,
    detail: string,
    kind = app.name,
    face?: string
  ): Row => ({
    key: `open-chat:${target}`,
    title,
    detail: openChatProblem(app, target, text, files) || detail,
    icon: face ? { type: "face", src: face } : { type: "app", id: app.id },
    kind,
    action: { type: "send-open-chat", app, target },
  })
  const { open, chats, faces, hidden }: Omit<OpenChats, "appId"> =
    listed?.appId === app.id ? listed : { open: "", chats: [] }
  const faceOf = (name: string) =>
    faces && Object.hasOwn(faces, name) ? faces[name] : undefined
  const same = chats.filter((chat) => chat.name === open)
  const others = chats.flatMap((chat) =>
    // The open one is the first row already.
    same.length === 1 && chat === same[0]
      ? []
      : [
          row(
            chatTarget(chat),
            chat.name,
            chat.section,
            chat.project ? "Project" : app.name,
            faceOf(chat.name)
          ),
        ]
  )
  const writing = !!text.trim() || files.length > 0
  const now: Group = {
    label: writing ? "Send to" : "Open or send to",
    rows: [
      open
        ? row("current", open, `Open in ${app.name}`, app.name, faceOf(open))
        : row(
            "current",
            "Current conversation",
            hidden
              ? `Bring ${app.name} into view once to list its chats`
              : `Whatever is open in ${app.name}`
          ),
      ...(hasNewChat(app)
        ? [
            row(
              "new",
              "New chat",
              writing ? "Starts one with your message" : ""
            ),
          ]
        : []),
    ],
  }
  return others.length
    ? [now, { label: `Also in ${app.name}`, rows: others }]
    : [now]
}
