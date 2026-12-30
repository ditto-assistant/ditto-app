/** The chat picker: where a message can go, and what would stop it. Pure. */
import {
  EMAIL_APP,
  type LauncherApp,
  type LauncherChat,
  type LauncherChatApp,
  type LauncherChats,
  type LauncherUsage,
} from "./model"
import {
  chatKey,
  habit,
  matchScore,
  normalizeQuery,
  type Ranked,
  usageScore,
} from "./rank"
import type { Group, Row, RowIcon } from "./view"

const MB = 1024 * 1024
const RECENT = 8
const IN_APP = 50
const NAMED = 5
/** The start of a name, of a word in it, or its initials. */
const NAMED_MATCH = 700

/** What Tab has chosen so far. */
export type Destination =
  /** Choosing. `app` narrows it to one app. */
  | { step: "pick"; app: LauncherChatApp | null }
  /** Chosen: Enter sends here and nowhere else. */
  | { step: "chat"; chat: LauncherChat }
  /** Whatever is open in another app, reached with Tab from its row. */
  | { step: "open-chat"; app: LauncherApp }

export interface ChatInput {
  text: string
  chats: LauncherChats
  apps: readonly LauncherApp[]
  usage: LauncherUsage
  now: number
}

/** The installed app's own icon, when this Mac has it. */
function chatIcon(app: LauncherChatApp, apps: readonly LauncherApp[]): RowIcon {
  const installed = apps.find((row) => row.name === app.name)
  return installed
    ? { type: "app", id: installed.id }
    : { type: "glyph", name: app.id === EMAIL_APP ? "mail" : "chat" }
}

const chatRow = (chat: LauncherChat, input: ChatInput): Row => ({
  key: chatKey(chat.id),
  title: chat.title,
  detail: chat.detail,
  icon: chatIcon(chat.app, input.apps),
  kind: chat.app.name,
  action: { type: "pick-chat", chat },
})

const appRow = (app: LauncherChatApp, input: ChatInput): Row => ({
  key: `chat-app:${app.id}`,
  title: app.name,
  detail: app.id === EMAIL_APP ? "To any address" : "",
  icon: chatIcon(app, input.apps),
  kind: "Choose a chat",
  action: { type: "pick-app", app },
})

const ADDRESS = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>".]{2,}$/

/** Ditto writes the email and asks first, so any address can be offered. */
export function emailChat(text: string): LauncherChat | null {
  const address = text.trim()
  if (address.length > 254 || !ADDRESS.test(address)) return null
  return {
    id: `email:${address}`,
    app: { id: EMAIL_APP, name: "Email" },
    title: address,
    detail: "",
    sendsAs: "Ditto writes the email and shows it to you first",
    lastActivityAt: 0,
    limits: {
      files: 10,
      fileBytes: 25 * MB,
      totalBytes: 100 * MB,
      characters: 0,
    },
  }
}

export function pickerGroups(
  app: LauncherChatApp | null,
  input: ChatInput
): Group[] {
  const query = normalizeQuery(input.text)
  const { apps } = input.chats
  const email =
    (!app || app.id === EMAIL_APP) && apps.some(({ id }) => id === EMAIL_APP)
      ? emailChat(input.text)
      : null
  if (email)
    return [{ label: "Send an email to", rows: [chatRow(email, input)] }]
  if (app?.id === EMAIL_APP) return []

  const chats = input.chats.chats.filter(
    (chat) => !app || chat.app.id === app.id
  )
  if (!query) {
    const used = new Map(
      chats.map((chat) => [
        chat,
        usageScore(input.usage, chatKey(chat.id), input.now),
      ])
    )
    const recent = [...chats]
      .sort(
        (a, b) =>
          used.get(b)! - used.get(a)! || b.lastActivityAt - a.lastActivityAt
      )
      .slice(0, app ? IN_APP : RECENT)
    return [
      {
        label: app ? app.name : "Send to",
        rows: recent.map((chat) => chatRow(chat, input)),
      },
      { label: "Apps", rows: app ? [] : apps.map((row) => appRow(row, input)) },
    ].filter((group) => group.rows.length > 0)
  }
  const scored = [
    ...chats.map((chat) => {
      const match = Math.max(
        matchScore(query, chat.title),
        // "slack maya" and "maya acme" say which Maya is meant.
        matchScore(query, `${chat.app.name} ${chat.title}`) - 50,
        matchScore(query, `${chat.title} ${chat.detail}`) - 50
      )
      return {
        match,
        score: match + habit(input.usage, chatKey(chat.id), query, input.now),
        at: chat.lastActivityAt,
        row: () => chatRow(chat, input),
      }
    }),
    ...(app ? [] : apps).map((row) => {
      const match = matchScore(query, row.name)
      return { match, score: match + 160, at: 0, row: () => appRow(row, input) }
    }),
  ]
    .filter((hit) => hit.match > 0)
    .sort((a, b) => b.score - a.score || b.at - a.at)
    .slice(0, app ? IN_APP : RECENT)
  return scored.length
    ? [
        {
          label: app ? app.name : "Send to",
          rows: scored.map((hit) => hit.row()),
        },
      ]
    : []
}

/** Short enough to be someone's name, rather than a request. */
export function couldBeName(text: string): boolean {
  const name = text.trim()
  return name.length >= 2 && name.length <= 40 && !/\n|(\S\s+){4}/.test(name)
}

function namedMatch(query: string, { app, title, detail }: LauncherChat) {
  const own = matchScore(query, title)
  // "slack maya" and "maya acme" say which Maya is meant. An app's name alone
  // says nobody.
  if (!query.includes(" ") || normalizeQuery(app.name).startsWith(query))
    return own
  return Math.max(
    own,
    matchScore(query, `${app.name} ${title}`) - 50,
    matchScore(query, `${title} ${app.name}`) - 50,
    matchScore(query, `${title} ${detail}`) - 50
  )
}

/**
 * Chats with whoever was typed in the main search, one row for each app they
 * can be reached in. Choosing one only opens the message: nothing is sent.
 */
export function namedChats(input: ChatInput): (Ranked<LauncherChat> & {
  row: Row
})[] {
  if (!couldBeName(input.text)) return []
  const query = normalizeQuery(input.text)
  return input.chats.chats
    .map((chat) => ({ item: chat, match: namedMatch(query, chat) }))
    .filter(({ match }) => match >= NAMED_MATCH)
    .map(({ item, match }) => ({
      item,
      match,
      score: match + habit(input.usage, chatKey(item.id), query, input.now),
    }))
    .sort(
      (a, b) =>
        b.score - a.score || b.item.lastActivityAt - a.item.lastActivityAt
    )
    .slice(0, NAMED)
    .map((hit) => {
      const action = { type: "write-chat", chat: hit.item } as const
      return {
        ...hit,
        row: {
          ...chatRow(hit.item, input),
          detail: [hit.item.detail, hit.item.sendsAs]
            .filter(Boolean)
            .join(" · "),
          action,
          // Otherwise Tab would make the name itself the message.
          tab: { label: "Write", action },
        },
      }
    })
}

const megabytes = (bytes: number) => `${Math.floor(bytes / MB)} MB`

/** Why this message cannot go to this chat as it is, or "". */
export function chatProblem(
  chat: LauncherChat,
  text: string,
  files: readonly { name: string; size: number }[]
): string {
  const { limits, app } = chat
  if (files.length > 0 && limits.files === 0)
    return `${app.name} takes text only here. Remove the files to send.`
  if (files.length > limits.files)
    return `${app.name} takes up to ${limits.files} files at a time`
  const large = files.find((file) => file.size > limits.fileBytes)
  if (large)
    return `${large.name} is over ${app.name}’s ${megabytes(limits.fileBytes)} limit`
  if (files.reduce((sum, file) => sum + file.size, 0) > limits.totalBytes)
    return `Those files are over ${app.name}’s ${megabytes(limits.totalBytes)} limit together`
  const over = limits.characters && text.trim().length - limits.characters
  return over > 0
    ? `${over.toLocaleString("en")} characters too long for ${app.name}`
    : ""
}

/** The one row under a message with a destination: where Enter sends it. */
export function destinationGroup(
  chat: LauncherChat,
  problem: string,
  apps: readonly LauncherApp[]
): Group {
  return {
    label: "Send to",
    rows: [
      {
        key: "send-chat",
        title: [chat.title, chat.detail].filter(Boolean).join(" · "),
        detail: problem || chat.sendsAs,
        icon: chatIcon(chat.app, apps),
        kind: chat.app.name,
        action: { type: "send-chat", chat },
      },
    ],
  }
}
