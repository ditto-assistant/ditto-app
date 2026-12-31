import { mkdir, readFile, rename, writeFile } from "node:fs/promises"
import { dirname } from "node:path"
import type { Ran } from "./commands"
import { type KnownField, parseKnownField } from "./messageField"
import {
  LAUNCHER_SHORTCUTS,
  type LauncherSettings,
  type LauncherUsage,
  type UsageEntry,
} from "./model"
import { parseSavedScopes, type SavedScope } from "./scopes"

interface LauncherStoreData {
  settings: LauncherSettings
  usage: LauncherUsage
  /** Commands run from the launcher, for when they are due again. */
  ran: Ran[]
  /** Nicknames for browser profiles, by profile id. */
  nicknames: Record<string, string>
  /** Where messages are written in each chat app. */
  fields: Record<string, KnownField>
  /** The color and shortcut of each scope. */
  scopes: Record<string, SavedScope>
}

const MAX_RAN = 1000

export function parseStore(value: unknown): LauncherStoreData {
  const data = (value && typeof value === "object" ? value : {}) as {
    settings?: { shortcut?: unknown; commands?: unknown; terminal?: unknown }
    ran?: unknown
    usage?: { items?: unknown; learned?: unknown }
    nicknames?: unknown
    fields?: unknown
    scopes?: unknown
  }
  const items: Record<string, UsageEntry> = {}
  for (const [id, entry] of entries(data.usage?.items)) {
    const { score, at } = (entry ?? {}) as Partial<UsageEntry>
    if (Number.isFinite(score) && Number.isFinite(at))
      items[id] = { score: score as number, at: at as number }
  }
  const learned: LauncherUsage["learned"] = {}
  for (const [query, entry] of entries(data.usage?.learned)) {
    const { id, at } = (entry ?? {}) as { id?: unknown; at?: unknown }
    if (typeof id === "string" && Number.isFinite(at))
      learned[query] = { id, at: at as number }
  }
  const { shortcut, commands, terminal } = data.settings ?? {}
  const ran = (Array.isArray(data.ran) ? data.ran : []).flatMap(
    (entry: unknown): Ran[] => {
      const { line, at } = (entry ?? {}) as { line?: unknown; at?: unknown }
      return typeof line === "string" && Number.isFinite(at)
        ? [{ line, at: at as number }]
        : []
    }
  )
  const nicknames: Record<string, string> = {}
  for (const [id, nickname] of entries(data.nicknames))
    if (typeof nickname === "string" && nickname) nicknames[id] = nickname
  const fields: Record<string, KnownField> = {}
  for (const [app, value] of entries(data.fields)) {
    const field = parseKnownField(value)
    if (field) fields[app] = field
  }
  return {
    settings: {
      shortcut: isLauncherShortcut(shortcut) ? shortcut : null,
      // On unless it was turned off.
      commands: commands !== false,
      terminal: typeof terminal === "string" ? terminal : "Terminal",
    },
    usage: { items, learned },
    ran: ran.slice(-MAX_RAN),
    nicknames,
    fields,
    scopes: parseSavedScopes(entries(data.scopes)),
  }
}

const entries = (value: unknown): [string, unknown][] =>
  value && typeof value === "object" && !Array.isArray(value)
    ? Object.entries(value).filter(([key]) => key !== "__proto__")
    : []

export function isLauncherShortcut(value: unknown): value is string {
  return LAUNCHER_SHORTCUTS.some((option) => option.accelerator === value)
}

/** The launcher's own small file: the chosen shortcut and what gets opened. */
export class LauncherStore {
  private data: LauncherStoreData = parseStore(null)
  private writing: Promise<void> = Promise.resolve()

  constructor(
    private readonly file: () => string,
    private readonly logError: (message: string, error?: unknown) => void
  ) {}

  async load(): Promise<void> {
    try {
      this.data = parseStore(JSON.parse(await readFile(this.file(), "utf8")))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT")
        this.logError("Could not read launcher settings", error)
    }
  }

  get settings(): LauncherSettings {
    return this.data.settings
  }

  get usage(): LauncherUsage {
    return this.data.usage
  }

  get ran(): Ran[] {
    return this.data.ran
  }

  get nicknames(): Record<string, string> {
    return this.data.nicknames
  }

  get fields(): Record<string, KnownField> {
    return this.data.fields
  }

  get scopes(): Record<string, SavedScope> {
    return this.data.scopes
  }

  update(patch: Partial<LauncherStoreData>): Promise<void> {
    this.data = { ...this.data, ...patch }
    const text = JSON.stringify(this.data)
    this.writing = this.writing.then(async () => {
      try {
        const file = this.file()
        await mkdir(dirname(file), { recursive: true })
        await writeFile(`${file}.tmp`, text, { mode: 0o600 })
        await rename(`${file}.tmp`, file)
      } catch (error) {
        this.logError("Could not save launcher settings", error)
      }
    })
    return this.writing
  }
}
