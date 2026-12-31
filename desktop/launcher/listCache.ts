/**
 * What the launcher last knew of each list it takes from another app: chats,
 * browser profiles, playlists. A list is shown at once from here and read again
 * behind it, so nobody waits for a slow app twice.
 *
 * A list with `parse` is also saved, sealed with the Mac's keychain, in a file
 * of its own for each Ditto account. Where nothing can be sealed, and before an
 * account is known, lists are only kept in memory.
 */
import { createHash } from "node:crypto"
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { canSealSecrets, type SecretCipher } from "../localWallet"

const DAY = 86_400_000
/** A saved list that was not seen again for this long is dropped. */
const MAX_AGE = 30 * DAY

export interface ListSource<T> {
  /** What it is and whose, such as "chats:/Applications/Claude.app". */
  key: string
  /** Null when it can't be said now, which leaves the last list in place. */
  read: () => Promise<T | null>
  /** Not read again while the last try is younger than this. */
  freshMs?: number
  /** Something quick that changes whenever the list does. */
  stamp?: () => Promise<string>
  /** False for an answer to show once and not to remember. */
  keep?: (value: T) => boolean
  /** Checks a saved copy. Only a list with this is saved. */
  parse?: (saved: unknown) => T | null
}

interface Entry {
  value: unknown
  at: number
  saved: boolean
}

export interface ListCacheOptions {
  dir: () => string
  cipher: SecretCipher
  logError: (message: string, error?: unknown) => void
  now?: () => number
}

export class ListCache {
  private readonly entries = new Map<string, Entry>()
  /** Read from the file, and not checked by its source yet. */
  private unchecked = new Map<string, { value: unknown; at: number }>()
  private readonly tries = new Map<string, { at: number; stamp?: string }>()
  private readonly reading = new Map<string, Promise<unknown>>()
  private owner: string | null = null
  /** Goes up when the lists stop being this person's to see. */
  private turn = 0
  private work: Promise<void> = Promise.resolve()

  constructor(private readonly options: ListCacheOptions) {}

  private now() {
    return (this.options.now ?? Date.now)()
  }

  /** The last list, without reading anything. */
  peek<T>({ key, parse }: Pick<ListSource<T>, "key" | "parse">): T | undefined {
    const entry = this.entries.get(key)
    if (entry) return entry.value as T
    const row = this.unchecked.get(key)
    const value = row && parse?.(row.value)
    if (!row || !value) return undefined
    this.unchecked.delete(key)
    this.entries.set(key, { value, at: row.at, saved: true })
    return value
  }

  /**
   * The list as it is now, or the last one when it was read a moment ago or
   * can't be read. Two calls at the same time share one read.
   */
  async refresh<T>(source: ListSource<T>): Promise<T | null> {
    const { key, freshMs = 0 } = source
    const last = this.tries.get(key)
    if (last && this.now() - last.at < freshMs) return this.peek(source) ?? null
    const running = this.reading.get(key)
    if (running) return running as Promise<T | null>
    const read = this.readNow(source).finally(() => {
      if (this.reading.get(key) === read) this.reading.delete(key)
    })
    this.reading.set(key, read)
    return read
  }

  private async readNow<T>(source: ListSource<T>): Promise<T | null> {
    const { key, keep, parse } = source
    const { turn } = this
    const last = this.tries.get(key)
    // Taken before the read: a change during it is then seen the next time.
    const stamp = await source.stamp?.().catch(() => undefined)
    const known = turn === this.turn ? this.peek(source) : undefined
    if (known !== undefined && stamp !== undefined && last?.stamp === stamp)
      return known
    const value = await source.read().catch(() => null)
    // Another account is signed in by now, and this was not read for it.
    if (turn !== this.turn) return null
    this.tries.set(key, {
      at: this.now(),
      stamp: value === null ? undefined : stamp,
    })
    if (value === null) return this.peek(source) ?? null
    if (keep && !keep(value)) return value
    const before = this.entries.get(key)
    const same =
      !!before && JSON.stringify(before.value) === JSON.stringify(value)
    const written = same && before.saved && this.now() - before.at < DAY
    this.unchecked.delete(key)
    this.entries.set(key, {
      value,
      at: written ? before.at : this.now(),
      saved: !!parse,
    })
    if (parse && !written) void this.save()
    return value
  }

  /** Whose lists these are. Null once nobody is signed in. */
  setOwner(uid: string | null): Promise<void> {
    if (uid === this.owner) return this.work
    // What was read before Ditto knew who is signed in is this person's too.
    if (this.owner !== null) this.clear()
    this.owner = uid
    return uid === null ? this.work : this.queue(() => this.load(uid))
  }

  /** This account was signed out here, so its file goes too. */
  forget(uid: string): Promise<void> {
    if (uid === this.owner) {
      this.clear()
      this.owner = null
    }
    return this.queue(() => rm(this.file(uid), { force: true }))
  }

  private clear() {
    this.turn++
    this.entries.clear()
    this.unchecked.clear()
    this.tries.clear()
    this.reading.clear()
  }

  private file(uid: string) {
    const name = createHash("sha256").update(uid).digest("hex").slice(0, 32)
    return join(this.options.dir(), name)
  }

  /** One at a time, so a file is never saved after it was to be gone. */
  private queue(task: () => Promise<void>): Promise<void> {
    this.work = this.work.then(task).catch((error: unknown) => {
      this.options.logError("Could not use the launcher's saved lists", error)
    })
    return this.work
  }

  private async load(uid: string) {
    if (!canSealSecrets(this.options.cipher)) return
    const sealed = await readFile(this.file(uid)).catch(() => null)
    if (!sealed || this.owner !== uid) return
    let lists: unknown
    try {
      lists = JSON.parse(this.options.cipher.decryptString(sealed))
    } catch {
      // Damaged, or sealed by another keychain. The next save replaces it.
      return
    }
    if (!lists || typeof lists !== "object") return
    for (const [key, row] of Object.entries(lists)) {
      const { at, value } = (row ?? {}) as { at?: unknown; value?: unknown }
      if (typeof at !== "number" || this.now() - at > MAX_AGE) continue
      if (!this.entries.has(key)) this.unchecked.set(key, { value, at })
    }
    if ([...this.entries.values()].some(({ saved }) => saved)) void this.save()
  }

  private save(): Promise<void> {
    const uid = this.owner
    if (uid === null) return this.work
    return this.queue(async () => {
      const { cipher, dir } = this.options
      if (this.owner !== uid || !canSealSecrets(cipher)) return
      const kept = [...this.entries].filter(([, { saved }]) => saved)
      const lists = Object.fromEntries([
        ...this.unchecked,
        ...kept.map(([key, { at, value }]) => [key, { at, value }] as const),
      ])
      const sealed = cipher.encryptString(JSON.stringify(lists))
      const file = this.file(uid)
      await mkdir(dir(), { recursive: true, mode: 0o700 })
      await writeFile(`${file}.tmp`, sealed, { mode: 0o600 })
      await rename(`${file}.tmp`, file)
    })
  }
}
