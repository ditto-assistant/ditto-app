import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("electron", () => ({}))

import type { SecretCipher } from "../localWallet"
import { ListCache, type ListSource } from "./listCache"
import { parseOpenChats } from "./openChatView"

const DAY = 86_400_000
const flip = (bytes: Buffer) => Buffer.from(bytes.map((byte) => byte ^ 0x5a))
const cipher: SecretCipher = {
  isEncryptionAvailable: () => true,
  encryptString: (text) => flip(Buffer.from(text)),
  decryptString: (bytes) => flip(bytes).toString(),
  getSelectedStorageBackend: () => "gnome_libsecret",
}

let dir: string
let now: number
const cache = (
  more: Partial<ConstructorParameters<typeof ListCache>[0]> = {}
) =>
  new ListCache({
    dir: () => dir,
    cipher,
    logError: (_message, error) => {
      throw error
    },
    now: () => now,
    ...more,
  })
const source = (
  read: ListSource<string[]>["read"],
  more: Partial<ListSource<string[]>> = {}
): ListSource<string[]> => ({
  key: "chats:claude",
  read,
  parse: (saved) => (Array.isArray(saved) ? (saved as string[]) : null),
  ...more,
})
const never = source(async () => null)

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "lists-"))
  now = Date.UTC(2026, 11, 1)
})
afterEach(() => rm(dir, { recursive: true, force: true }))

describe("a list from another app", () => {
  it("stays when the app can't be read, and is replaced when it can", async () => {
    const lists = cache()
    expect(lists.peek(never)).toBeUndefined()
    expect(await lists.refresh(never)).toBeNull()
    await lists.refresh(source(async () => ["Plans"]))
    expect(await lists.refresh(never)).toEqual(["Plans"])
    const broken = source(() => Promise.reject(new Error("gone")))
    expect(await lists.refresh(broken)).toEqual(["Plans"])
    await lists.refresh(source(async () => []))
    expect(lists.peek(never)).toEqual([])
  })

  it("is read once for two who ask together", async () => {
    const read = vi.fn(async () => ["Plans"])
    const lists = cache()
    const both = [lists.refresh(source(read)), lists.refresh(source(read))]
    expect(await Promise.all(both)).toEqual([["Plans"], ["Plans"]])
    expect(read).toHaveBeenCalledTimes(1)
  })

  it("is left alone while fresh, also after a try that failed", async () => {
    const read = vi.fn(async (): Promise<string[] | null> => null)
    const lists = cache()
    const ahead = source(read, { freshMs: 1000 })
    await lists.refresh(ahead)
    await lists.refresh(ahead)
    expect(read).toHaveBeenCalledTimes(1)
    now += 1000
    await lists.refresh(ahead)
    // Someone who opens the list never gets less than a new look.
    await lists.refresh(source(read))
    expect(read).toHaveBeenCalledTimes(3)
  })

  it("is read again only when its stamp changed", async () => {
    let stamp = "1"
    const read = vi.fn(async (): Promise<string[] | null> => ["Work"])
    const lists = cache()
    const stamped = source(read, { stamp: async () => stamp })
    await lists.refresh(stamped)
    await lists.refresh(stamped)
    expect(read).toHaveBeenCalledTimes(1)
    stamp = "2"
    read.mockResolvedValueOnce(null)
    await lists.refresh(stamped)
    await lists.refresh(stamped)
    expect(read).toHaveBeenCalledTimes(3)
  })

  it("isn't replaced by an answer that is not worth keeping", async () => {
    const lists = cache()
    await lists.refresh(source(async () => ["Plans"]))
    const empty = source(async () => [], { keep: (rows) => rows.length > 0 })
    expect(await lists.refresh(empty)).toEqual([])
    expect(lists.peek(never)).toEqual(["Plans"])
  })
})

describe("saved lists", () => {
  const saved = async (uid: string, rows: string[]) => {
    const lists = cache()
    await lists.setOwner(uid)
    await lists.refresh(source(async () => rows))
    await lists.setOwner(uid)
    return lists
  }

  it("are there after a restart, sealed, for that account alone", async () => {
    await saved("ana", ["Plans"])
    const [name, ...others] = await readdir(dir)
    expect(others).toEqual([])
    expect(name).not.toContain("ana")
    expect((await readFile(join(dir, name))).toString()).not.toContain("Plans")

    const next = cache()
    expect(next.peek(never)).toBeUndefined()
    await next.setOwner("ben")
    expect(next.peek(never)).toBeUndefined()
    await next.setOwner("ana")
    expect(next.peek(never)).toEqual(["Plans"])
    void next.setOwner("ben")
    expect(next.peek(never)).toBeUndefined()
  })

  it("keep what was read before Ditto knew who is signed in", async () => {
    await saved("ana", ["Old"])
    const early = cache()
    await early.refresh(source(async () => ["New"]))
    await early.setOwner("ana")
    expect(early.peek(never)).toEqual(["New"])
    await early.setOwner("ana")
    const next = cache()
    await next.setOwner("ana")
    expect(next.peek(never)).toEqual(["New"])
  })

  it("never take a read that began under another account", async () => {
    const lists = await saved("ana", ["Plans"])
    let answer!: (rows: string[]) => void
    const slow = source(() => new Promise((resolve) => (answer = resolve)))
    const reading = lists.refresh(slow)
    await Promise.resolve()
    await lists.setOwner("ben")
    answer(["Private"])
    expect(await reading).toBeNull()
    expect(lists.peek(never)).toBeUndefined()
  })

  it("are gone once the account signs out, even with a save under way", async () => {
    const lists = await saved("ana", ["Plans"])
    await saved("ben", ["Budget"])
    await lists.refresh(source(async () => ["Later"]))
    void lists.setOwner(null)
    await lists.forget("ana")
    expect(lists.peek(never)).toBeUndefined()
    expect(await readdir(dir)).toHaveLength(1)
    await lists.forget("ben")
    expect(await readdir(dir)).toEqual([])
  })

  it("are dropped when old, damaged or not what they should be", async () => {
    await saved("ana", ["Plans"])
    const reopened = async () => {
      const lists = cache()
      await lists.setOwner("ana")
      return lists
    }
    const lists = await reopened()
    expect(lists.peek({ ...never, parse: () => null })).toBeUndefined()
    now += 31 * DAY
    expect((await reopened()).peek(never)).toBeUndefined()
    const [name] = await readdir(dir)
    await writeFile(join(dir, name), "nonsense")
    expect((await reopened()).peek(never)).toBeUndefined()
  })

  it("are never written where they can't be sealed, or not asked to be", async () => {
    const open = cache({
      cipher: { ...cipher, isEncryptionAvailable: () => false },
    })
    await open.setOwner("ana")
    await open.refresh(source(async () => ["Plans"]))
    await open.setOwner("ana")
    const lists = cache()
    await lists.setOwner("ana")
    await lists.refresh(source(async () => ["Work"], { parse: undefined }))
    await lists.setOwner("ana")
    expect(await readdir(dir)).toEqual([])
    expect(open.peek(never)).toEqual(["Plans"])
  })
})

describe("saved chats", () => {
  it("say which chats there were, not which one is open", () => {
    const chat = { name: "Plans", section: "Pinned", nth: 0, project: false }
    expect(
      parseOpenChats({
        appId: "a",
        open: "Plans",
        chats: [chat, { nth: 1 }, { ...chat, nth: -1 }],
      })
    ).toEqual({ appId: "a", open: "", chats: [chat] })
    expect(parseOpenChats({ chats: [] })).toBeNull()
    expect(parseOpenChats(null)).toBeNull()
  })
})
