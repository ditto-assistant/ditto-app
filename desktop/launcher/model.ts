/**
 * What the launcher panel, the main process and the signed-in Ditto window say
 * to each other. The panel holds no account credentials: it shows what the
 * Ditto window published, and hands prompts back to that window to send.
 */

import type { OpenChats } from "./openChatView"
import type { PlaylistList } from "./playlists"
import type { FieldDescription } from "./messageField"
import {
  EVERYWHERE,
  type LauncherScope,
  parseScopes,
  type ScopePatch,
  type ShownScope,
} from "./scopes"
import type { Size } from "./size"

/** Panel <-> main. */
export const LAUNCHER_PANEL_CHANNEL = "launcher:panel"
export const LAUNCHER_PANEL_EVENT = "launcher:panel-event"
/** Ditto window <-> main. */
export const LAUNCHER_APP_CHANNEL = "desktop:launcher"
export const LAUNCHER_APP_EVENT = "desktop:launcher-event"

export interface LauncherApp {
  id: string
  name: string
  /** How much it is opened anywhere on this Mac, when macOS says. */
  used?: UsageEntry
}

/** A browser profile, such as "Work" in Google Chrome. */
export interface LauncherProfile {
  id: string
  /** The browser it belongs to. */
  appId: string
  browser: string
  directory: string
  name: string
  /** What the browser's own Profiles menu calls it. */
  menuName: string
  email: string
  /** What the person calls it here, or empty. */
  nickname: string
  /** When Chrome last used it, only for ordering. */
  activeAt: number
}

export interface LauncherAgent {
  id: string
  name: string
  /** One line under the name: the newest message, or what the agent is for. */
  detail: string
  /** The agent the bar asks by default. */
  main: boolean
  /** Tool calls waiting for a decision. */
  needsYou: number
  unread: number
  lastActivityAt: number
  /** A picture of the agent as a PNG data URL, or empty for none. */
  face: string
  /** The Space it is in, or empty when the person has only one. */
  space: string
  /** That Space is not the one open in Ditto. */
  elsewhere: boolean
  /** Whose account a message leaves from, or empty when there is only one. */
  account: string
  /** The scopes that list it. */
  scopes: string[]
}

export interface LauncherResult {
  id: string
  kind: "chat" | "file"
  title: string
  detail: string
}

export interface LauncherSnapshot {
  agents: LauncherAgent[]
  scopes: LauncherScope[]
}

export interface LauncherFile {
  name: string
  type: string
  bytes: Uint8Array
}

/** Somewhere a message can go that is not an agent: Slack, Telegram, email. */
export interface LauncherChatApp {
  id: string
  name: string
}

export interface LauncherChat {
  id: string
  app: LauncherChatApp
  title: string
  /** Tells apart chats that share a title: a server, a handle. */
  detail: string
  /** Whose account the message leaves from. Shown before it is sent. */
  sendsAs: string
  lastActivityAt: number
  limits: LauncherChatLimits
}

export interface LauncherChatLimits {
  files: number
  fileBytes: number
  totalBytes: number
  /** 0 when the app sets none that is known here. */
  characters: number
}

/** The chats the Ditto window found for what was typed in the picker. */
export interface LauncherChats {
  apps: LauncherChatApp[]
  chats: LauncherChat[]
  loading: boolean
}

export const EMAIL_APP = "email"

export interface LauncherPrompt {
  /** Null asks the main agent. */
  agentId: string | null
  /** Set when this is a message to a chat rather than to an agent. */
  chat: LauncherChat | null
  /** The same for every try of one message, so a retry cannot post it twice. */
  actionId: string
  text: string
  files: LauncherFile[]
}

export type LauncherCommand =
  | "new-chat"
  | "settings"
  | "launcher-settings"
  | "live"

/** What the Ditto window is asked to do. */
export type LauncherAppEvent =
  | { type: "prompt"; id: string; prompt: LauncherPrompt }
  | { type: "open-agent"; agentId: string }
  | { type: "open-result"; kind: LauncherResult["kind"]; id: string }
  | { type: "command"; command: LauncherCommand; agentId: string | null }
  /** The bar was opened. */
  | { type: "shown" }
  | { type: "search"; query: string }
  /** The chat picker is open. `appId` is null for every app. */
  | { type: "chats"; query: string; appId: string | null }
  | { type: "chats-done" }
  | { type: "dictation"; action: "start" | "stop" | "cancel" }
  /** Which of these text boxes in a chat app takes messages? */
  | { type: "pick-field"; id: string; app: string; fields: FieldDescription[] }

export type LauncherDictation =
  | { phase: "listening" | "text" | "done"; text: string }
  | { phase: "error"; text: string }

export type SpotlightConflict = "none" | "command-space"

export interface LauncherSettings {
  /** An Electron accelerator, or null while no shortcut is chosen. */
  shortcut: string | null
  /** Suggest terminal commands, learned from the shell's history. */
  commands: boolean
  /** Which terminal opens a command that needs one. */
  terminal: string
}

/** `scope` changes the color or shortcut of one scope. */
export type LauncherPatch = Partial<LauncherSettings> & { scope?: ScopePatch }

/** What Ditto's settings page shows about the bar. */
export interface LauncherPreferences extends LauncherSettings {
  shortcutActive: boolean
  spotlight: SpotlightConflict
  /** The terminals on this Mac that can be chosen. */
  terminals: string[]
  /** Absent before the bar had scopes. */
  scopes?: ShownScope[]
}

/** A command worth running again, or a few usually run together. */
export interface ShellCommand {
  /** What runs. Also its id: the panel can only name one it was given. */
  line: string
  parts: string[]
  used: UsageEntry
  last: number | null
  /** How long usually passes before it is run again. */
  every: number | null
  /** It can't run without a terminal window. */
  terminal: boolean
}

export interface ShellRun {
  phase: "running" | "done" | "failed"
  said: string
}

export interface UsageEntry {
  score: number
  at: number
}

export interface LauncherUsage {
  items: Record<string, UsageEntry>
  /** What the person last opened for a short query. */
  learned: Record<string, { id: string; at: number }>
}

export type MusicCommand = "toggle" | "next" | "previous" | "shuffle" | "repeat"

/** What plays on this Mac, or is paused. Never stored, logged or sent on. */
export interface NowPlaying {
  /** The app in the launcher's list, or empty when it isn't one of those. */
  appId: string
  appName: string
  title: string
  artist: string
  playing: boolean
  /** Whether the app takes a skip: a live stream has nowhere to go. */
  next: boolean
  previous: boolean
  /** Null when the app takes no word on it. */
  repeat: "off" | "one" | "all" | null
  shuffle: boolean | null
  /** The cover as a data URL, or empty. */
  art: string
}

/** What main sends the panel. */
export type LauncherPanelEvent =
  | {
      type: "state"
      apps: LauncherApp[]
      profiles: LauncherProfile[]
      snapshot: LauncherSnapshot | null
      scopes: ShownScope[]
      usage: LauncherUsage
      settings: LauncherSettings
      shortcutActive: boolean
      spotlight: SpotlightConflict
      commands: ShellCommand[]
      /** The ones running now, or whose last run failed, by line. */
      runs: Record<string, ShellRun>
    }
  | { type: "icons"; icons: Record<string, string> }
  | { type: "music"; music: NowPlaying | null }
  /** What another app's window lists. Read on this Mac, and kept on it. */
  | { type: "open-chats"; listed: OpenChats }
  /** What each app listed last, for the search. */
  | { type: "open-lists"; lists: OpenChats[] }
  /** The playlists of each music app. Read on this Mac, and kept on it. */
  | { type: "playlists"; lists: PlaylistList[] }
  /** How much of the screen there is to grow into. */
  | { type: "room"; room: Size }
  /** `scope` is where the shortcut that opened it looks, if it was one. */
  | { type: "shown"; scope: string | null }
  /** The shortcut of a scope was pressed while the bar was open. */
  | { type: "scope"; scope: string }
  /** Hidden long enough that the next open starts empty. */
  | { type: "reset" }
  | { type: "results"; query: string; results: LauncherResult[] }
  | ({ type: "chats" } & LauncherChats)
  /** A message to a chat went out. */
  | { type: "sent"; actionId: string }
  | { type: "hidden" }
  | { type: "dictation"; dictation: LauncherDictation }
  | { type: "notice"; text: string }
  /** A prompt that was not sent comes back, with why. */
  | { type: "restore"; prompt: LauncherPrompt; text: string }

export const LAUNCHER_SHORTCUTS = [
  { accelerator: "Command+Space", label: "⌘ Space" },
  { accelerator: "Alt+Space", label: "⌥ Space" },
  { accelerator: "Control+Space", label: "⌃ Space" },
] as const

export const MAX_PROMPT_LENGTH = 100_000
export const MAX_FILES = 10
export const MAX_FILE_BYTES = 25 * 1024 * 1024
export const MAX_AGENTS = 500
const MAX_FACE_LENGTH = 60_000
export const MAX_RESULTS = 20
export const MAX_CHATS = 300

const str = (value: unknown, max: number): string =>
  typeof value === "string" ? value.slice(0, max) : ""
const count = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : 0
const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null

/** Shortening a picture would break it, so one that is too long is dropped. */
const parseFace = (value: unknown): string =>
  typeof value === "string" &&
  value.length <= MAX_FACE_LENGTH &&
  value.startsWith("data:image/png;base64,")
    ? value
    : ""

/** The published snapshot, or null when the window published none. */
export function parseSnapshot(value: unknown): LauncherSnapshot | null {
  const rows = record(value)?.agents
  if (!Array.isArray(rows)) return null
  const agents: LauncherAgent[] = []
  const seen = new Set<string>()
  for (const raw of rows.slice(0, MAX_AGENTS)) {
    const row = record(raw)
    const id = str(row?.id, 1024)
    const name = str(row?.name, 200).trim()
    if (!row || !id || !name || seen.has(id)) continue
    seen.add(id)
    agents.push({
      id,
      name,
      detail: str(row.detail, 200),
      main: row.main === true,
      needsYou: count(row.needsYou),
      unread: count(row.unread),
      lastActivityAt: count(row.lastActivityAt),
      face: parseFace(row.face),
      space: str(row.space, 200).trim(),
      elsewhere: row.elsewhere === true,
      account: str(row.account, 200).trim(),
      // A window from before there were scopes says nothing about them.
      scopes: Array.isArray(row.scopes)
        ? row.scopes.slice(0, 5).map((scope) => str(scope, 1024))
        : [EVERYWHERE],
    })
  }
  return { agents, scopes: parseScopes(record(value)?.scopes) }
}

export function parseResults(value: unknown): LauncherResult[] {
  if (!Array.isArray(value)) return []
  const results: LauncherResult[] = []
  for (const raw of value.slice(0, MAX_RESULTS)) {
    const row = record(raw)
    const id = str(row?.id, 256)
    const title = str(row?.title, 300).trim()
    if (!row || !id || !title) continue
    if (row.kind !== "chat" && row.kind !== "file") continue
    results.push({ id, kind: row.kind, title, detail: str(row.detail, 200) })
  }
  return results
}

function parseChatApp(value: unknown): LauncherChatApp | null {
  const row = record(value)
  const id = str(row?.id, 64)
  const name = str(row?.name, 64).trim()
  return id && name ? { id, name } : null
}

export function parseChat(value: unknown): LauncherChat | null {
  const row = record(value)
  const app = parseChatApp(row?.app)
  const id = str(row?.id, 1024)
  const title = str(row?.title, 300).trim()
  const limits = record(row?.limits)
  if (!row || !app || !id || !title || !limits) return null
  return {
    id,
    app,
    title,
    detail: str(row.detail, 200),
    sendsAs: str(row.sendsAs, 200),
    lastActivityAt: count(row.lastActivityAt),
    limits: {
      files: count(limits.files),
      fileBytes: count(limits.fileBytes),
      totalBytes: count(limits.totalBytes),
      characters: count(limits.characters),
    },
  }
}

export function parseChats(value: unknown): LauncherChats {
  const row = record(value)
  const list = (rows: unknown, max: number): unknown[] =>
    Array.isArray(rows) ? rows.slice(0, max) : []
  return {
    apps: list(row?.apps, 50).flatMap((app) => parseChatApp(app) ?? []),
    chats: list(row?.chats, MAX_CHATS).flatMap((chat) => parseChat(chat) ?? []),
    loading: row?.loading === true,
  }
}

const ACTION_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

/** Files as the panel hands them over, without any it should not have. */
export function parseFiles(value: unknown): LauncherFile[] {
  const files: LauncherFile[] = []
  for (const raw of Array.isArray(value) ? value : []) {
    const file = record(raw)
    const bytes = file?.bytes
    if (!file || !(bytes instanceof Uint8Array)) continue
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_FILE_BYTES) continue
    if (files.length >= MAX_FILES) break
    files.push({
      name: str(file.name, 255) || "file",
      type: str(file.type, 200),
      bytes,
    })
  }
  return files
}

/** A prompt the panel asked to send, or null when there is nothing to send. */
export function parsePrompt(value: unknown): LauncherPrompt | null {
  const row = record(value)
  if (!row) return null
  const text = str(row.text, MAX_PROMPT_LENGTH).trim()
  const files = parseFiles(row.files)
  if (!text && files.length === 0) return null
  const actionId = str(row.actionId, 36)
  if (!ACTION_ID.test(actionId)) return null
  const chat = parseChat(row.chat)
  // A chat that cannot be read must not turn into a message to an agent.
  if (row.chat && !chat) return null
  return {
    agentId: chat ? null : str(row.agentId, 1024) || null,
    chat,
    actionId,
    text,
    files,
  }
}

export function parseDictation(value: unknown): LauncherDictation | null {
  const row = record(value)
  const phase = row?.phase
  if (
    phase !== "listening" &&
    phase !== "text" &&
    phase !== "done" &&
    phase !== "error"
  )
    return null
  return { phase, text: str(row?.text, MAX_PROMPT_LENGTH) }
}
