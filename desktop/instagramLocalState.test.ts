import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import {
  containsForbiddenInstagramSecretKey,
  DEFAULT_INSTAGRAM_LOCAL_POLICY,
  InstagramLocalStateStore,
  isValidInstagramUsername,
} from "./instagramLocalState"

const tempDirs: string[] = []
function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "ditto-ig-state-test-"))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

describe("InstagramLocalStateStore", () => {
  it("saves, reads, and clears non-sensitive account metadata and policy", () => {
    const dir = makeTempDir()
    const store = new InstagramLocalStateStore(dir)

    expect(store.read()).toBeNull()

    store.save({
      connectedAt: "2026-12-09T14:00:00.000Z",
      account: {
        username: "studio.ditto",
        name: "Ditto Studio",
      },
      policy: DEFAULT_INSTAGRAM_LOCAL_POLICY,
    })

    const read = store.read()
    expect(read).toEqual({
      connectedAt: "2026-12-09T14:00:00.000Z",
      account: {
        username: "studio.ditto",
        name: "Ditto Studio",
        profileUrl: "https://www.instagram.com/studio.ditto/",
      },
      policy: {
        requireUserPresence: false,
        writeApprovalMode: "always_ask",
      },
    })

    store.clear()
    expect(store.read()).toBeNull()
  })

  it("refuses to persist any object containing cookie or credential keys", () => {
    const dir = makeTempDir()
    const store = new InstagramLocalStateStore(dir)

    expect(containsForbiddenInstagramSecretKey({ sessionid: "abc" })).toBe(true)
    expect(containsForbiddenInstagramSecretKey({ csrftoken: "xyz" })).toBe(true)
    expect(containsForbiddenInstagramSecretKey({ ds_user_id: "123" })).toBe(
      true
    )
    expect(
      containsForbiddenInstagramSecretKey({ nested: { cookie: "a=b" } })
    ).toBe(true)

    expect(() =>
      store.save({
        connectedAt: "2026-12-09T14:00:00.000Z",
        account: { username: "studio.ditto", name: "Ditto" },
        policy: DEFAULT_INSTAGRAM_LOCAL_POLICY,
        sessionid: "LEAKED_COOKIE",
      } as never)
    ).toThrow(/credentials or cookies/i)
    expect(store.read()).toBeNull()
  })

  it("refuses symlinks at the state file path", () => {
    const dir = makeTempDir()
    const decoy = join(dir, "decoy.json")
    writeFileSync(decoy, "{}")
    const store = new InstagramLocalStateStore(dir)
    symlinkSync(decoy, store.file)

    expect(store.read()).toBeNull()
    expect(() =>
      store.save({
        connectedAt: "2026-12-09T14:00:00.000Z",
        account: { username: "studio.ditto", name: "Ditto" },
        policy: DEFAULT_INSTAGRAM_LOCAL_POLICY,
      })
    ).toThrow(/symlink/i)
  })

  it("validates Instagram usernames strictly", () => {
    expect(isValidInstagramUsername("studio.ditto")).toBe(true)
    expect(isValidInstagramUsername("@builder_1")).toBe(true)
    expect(isValidInstagramUsername(".leadingdot")).toBe(false)
    expect(isValidInstagramUsername("trailingdot.")).toBe(false)
    expect(isValidInstagramUsername("double..dot")).toBe(false)
    expect(isValidInstagramUsername("has space")).toBe(false)
  })
})
