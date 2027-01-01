import "./testing/nodeWebCrypto"
import "fake-indexeddb/auto"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { randomBytes, toB64u, utf8 } from "./bytes"
import { generateKemKey, generateSigningKey, sign, verify } from "./crypto"
import {
  createBrowserDeviceStore,
  type DeviceRecord,
  emptyVaultState,
  epochKeyBytes,
  storeEpochKey,
} from "./opfsStore"

/** A minimal in-memory Origin Private File System. */
function memoryOpfs() {
  const files = new Map<string, string>()
  const dir = (path: string): FileSystemDirectoryHandle =>
    ({
      async getDirectoryHandle(name: string, options?: { create?: boolean }) {
        const next = `${path}/${name}`
        const exists = [...files.keys()].some((key) =>
          key.startsWith(`${next}/`)
        )
        if (!exists && !options?.create)
          throw new DOMException("missing", "NotFoundError")
        return dir(next)
      },
      async getFileHandle(name: string, options?: { create?: boolean }) {
        const key = `${path}/${name}`
        if (!files.has(key)) {
          if (!options?.create)
            throw new DOMException("missing", "NotFoundError")
          files.set(key, "")
        }
        return {
          async getFile() {
            return { text: async () => files.get(key) ?? "" }
          },
          async createWritable() {
            let buffer = ""
            return {
              async write(value: string) {
                buffer += value
              },
              async close() {
                files.set(key, buffer)
              },
            }
          },
        }
      },
      async removeEntry(name: string) {
        for (const key of [...files.keys()])
          if (key.startsWith(`${path}/${name}/`)) files.delete(key)
      },
    }) as unknown as FileSystemDirectoryHandle
  return { files, root: dir("") }
}

const uid = "user-a"

async function device(): Promise<DeviceRecord> {
  return {
    uid,
    deviceId: `dev_${"a".repeat(32)}`,
    platform: "web",
    signing: await generateSigningKey(),
    kem: await generateKemKey(),
    identityPub: toB64u(randomBytes(32)),
    recoveryKemPub: toB64u(randomBytes(32)),
    createdAt: "2026-12-15T00:00:00.000Z",
  }
}

afterEach(async () => {
  vi.unstubAllGlobals()
  await createBrowserDeviceStore().wipe(uid)
})

describe("browser device store with OPFS", () => {
  let opfs: ReturnType<typeof memoryOpfs>
  beforeEach(() => {
    opfs = memoryOpfs()
    vi.stubGlobal("navigator", {
      storage: {
        getDirectory: async () => opfs.root,
        persisted: async () => false,
        persist: async () => true,
      },
    })
  })

  it("keeps device keys non-extractable and usable after reload", async () => {
    const store = createBrowserDeviceStore()
    const record = await device()
    await store.saveDevice(record)
    const loaded = await createBrowserDeviceStore().loadDevice(uid)
    expect(loaded?.deviceId).toBe(record.deviceId)
    expect(loaded?.signing.privateKey.extractable).toBe(false)
    expect(loaded?.kem.privateKey.extractable).toBe(false)
    const signature = await sign(loaded!.signing.privateKey, utf8("hello"))
    expect(
      await verify(record.signing.publicKey, signature, utf8("hello"))
    ).toBe(true)
  })

  it("persists only device fields and isolates restored accounts", async () => {
    const store = createBrowserDeviceStore()
    const record = await device()
    const input = {
      ...record,
      recoveryCode: "synthetic",
      passphrase: "synthetic",
      rootKey: randomBytes(32),
    }
    await store.saveDevice(input)
    const reopened = createBrowserDeviceStore()
    expect(Object.keys((await reopened.loadDevice(uid))!).sort()).toEqual(
      Object.keys(record).sort()
    )
    expect(await reopened.loadDevice(uid + "-other")).toBeNull()
    await reopened.wipe(uid + "-other")
    expect((await reopened.loadDevice(uid))?.deviceId).toBe(record.deviceId)
  })

  it("saves a device and its state together or not at all", async () => {
    const store = createBrowserDeviceStore()
    const first = await device()
    await store.saveDevice(first, {
      ...emptyVaultState(),
      pendingJoin: first.deviceId,
    })
    expect((await store.loadState(uid)).pendingJoin).toBe(first.deviceId)
    // The state is written first, then the device can't be stored.
    const second = {
      ...(await device()),
      deviceId: `dev_${"b".repeat(32)}`,
      platform: (() => {}) as never,
    }
    await expect(
      store.saveDevice(second, {
        ...emptyVaultState(),
        pendingJoin: second.deviceId,
      })
    ).rejects.toThrow()
    expect((await store.loadDevice(uid))?.deviceId).toBe(first.deviceId)
    expect((await store.loadState(uid)).pendingJoin).toBe(first.deviceId)
  })

  it("refuses exportable private keys before writing a device", async () => {
    const store = createBrowserDeviceStore()
    const record = await device()
    for (const [field, name, usage] of [
      ["signing", "Ed25519", "sign"],
      ["kem", "X25519", "deriveBits"],
    ] as const) {
      const pair = (await crypto.subtle.generateKey({ name }, true, [
        usage,
      ])) as CryptoKeyPair
      await expect(
        store.saveDevice({
          ...record,
          [field]: { ...record[field], privateKey: pair.privateKey },
        })
      ).rejects.toThrow("Invalid Sovereign storage key")
      expect(await store.loadDevice(uid)).toBeNull()
    }
  })

  it("seals epoch keys and memories at rest", async () => {
    const store = createBrowserDeviceStore()
    const key = randomBytes(32)
    const state = storeEpochKey(emptyVaultState(), "n".repeat(64), 3, key)
    await store.saveState(uid, state)
    const loaded = await store.loadState(uid)
    expect(loaded.epochs["n".repeat(64)]?.epoch).toBe(3)
    expect(epochKeyBytes(loaded, "n".repeat(64))).toEqual(key)

    await store.writeMemories(uid, [
      {
        id: "m1",
        namespaceId: "n".repeat(64),
        value: { text: "Allergic to penicillin" },
        deleted: false,
        updatedAt: 1,
        deviceId: `dev_${"a".repeat(32)}`,
      },
    ])
    const onDisk = [...opfs.files.values()].join("")
    expect(onDisk.length).toBeGreaterThan(0)
    expect(onDisk).not.toContain("penicillin")
    expect([...opfs.files.keys()].join("")).not.toContain(uid)
    expect((await store.readMemories(uid))[0]?.value).toEqual({
      text: "Allergic to penicillin",
    })
    expect(await store.storageTier()).toEqual({
      backend: "opfs",
      persisted: false,
      ephemeral: true,
    })
  })

  it("seals search vectors, and removes them with the vault", async () => {
    const store = createBrowserDeviceStore()
    const vectors = utf8("vectors of a private memory")
    // Without a vault there is nothing to search.
    await store.writeVectors!(uid, vectors)
    expect(await store.readVectors!(uid)).toBeNull()

    await store.writeMemories(uid, [])
    await store.writeVectors!(uid, vectors)
    expect(await createBrowserDeviceStore().readVectors!(uid)).toEqual(vectors)
    expect(await store.readVectors!(uid + "-other")).toBeNull()
    const put = vi.spyOn(IDBObjectStore.prototype, "put")
    await store.writeVectors!(uid, vectors)
    const [written] = put.mock.calls[0] as [{ ciphertext: Uint8Array }]
    expect(new TextDecoder().decode(written.ciphertext)).not.toContain(
      "private memory"
    )
    put.mockRestore()

    await store.writeVectors!(uid, null)
    expect(await store.readVectors!(uid)).toBeNull()
    await store.writeVectors!(uid, vectors)
    await store.wipe(uid)
    expect(await store.readVectors!(uid)).toBeNull()
  })

  it("wipes everything for the account", async () => {
    const store = createBrowserDeviceStore()
    await store.saveDevice(await device())
    await store.writeMemories(uid, [])
    await store.wipe(uid)
    expect(await store.loadDevice(uid)).toBeNull()
    expect(await store.readMemories(uid)).toEqual([])
    expect(opfs.files.size).toBe(0)
  })
})

describe("browser device store when OPFS misbehaves", () => {
  const memory = (text: string) => ({
    id: "m1",
    namespaceId: "n".repeat(64),
    value: { text },
    deleted: false,
    updatedAt: 1,
    deviceId: `dev_${"a".repeat(32)}`,
  })

  it("keeps the local key when the sealed memories cannot be removed", async () => {
    const opfs = memoryOpfs()
    const failing = {
      ...opfs.root,
      getDirectoryHandle: async (name: string) => ({
        ...(await opfs.root.getDirectoryHandle(name, { create: true })),
        removeEntry: async () => {
          throw new DOMException("busy", "NoModificationAllowedError")
        },
      }),
    } as unknown as FileSystemDirectoryHandle
    vi.stubGlobal("navigator", {
      storage: { getDirectory: async () => opfs.root },
    })
    const store = createBrowserDeviceStore()
    await store.saveDevice(await device())
    await store.writeMemories(uid, [memory("still readable")])
    vi.stubGlobal("navigator", {
      storage: { getDirectory: async () => failing },
    })
    await expect(store.wipe(uid)).rejects.toThrow("busy")
    // Nothing was deleted, so the memories still open with their key.
    vi.stubGlobal("navigator", {
      storage: { getDirectory: async () => opfs.root },
    })
    expect((await store.readMemories(uid))[0]?.value).toEqual({
      text: "still readable",
    })
  })

  it("never lets an older OPFS copy shadow a write made while OPFS was unavailable", async () => {
    const opfs = memoryOpfs()
    vi.stubGlobal("navigator", {
      storage: { getDirectory: async () => opfs.root },
    })
    const store = createBrowserDeviceStore()
    await store.writeMemories(uid, [memory("old")])
    vi.stubGlobal("navigator", { storage: {} })
    await store.writeMemories(uid, [memory("new while OPFS was away")])
    vi.stubGlobal("navigator", {
      storage: { getDirectory: async () => opfs.root },
    })
    expect((await store.readMemories(uid))[0]?.value).toEqual({
      text: "new while OPFS was away",
    })
  })
})

describe("browser device store with a damaged OPFS copy", () => {
  it.each([
    ["is not JSON", "{not json"],
    [
      "does not open",
      JSON.stringify({
        nonce: "AAAA",
        ciphertext: "AAAA",
        writtenAt: Number.MAX_SAFE_INTEGER,
      }),
    ],
  ])(
    "falls back to the IndexedDB copy when the OPFS file %s",
    async (_case, damaged) => {
      const opfs = memoryOpfs()
      vi.stubGlobal("navigator", {
        storage: { getDirectory: async () => opfs.root },
      })
      const store = createBrowserDeviceStore()
      await store.writeMemories(uid, [
        {
          id: "m1",
          namespaceId: "n".repeat(64),
          value: { text: "intact" },
          deleted: false,
          updatedAt: 1,
          deviceId: `dev_${"a".repeat(32)}`,
        },
      ])
      for (const key of opfs.files.keys()) opfs.files.set(key, damaged)
      expect((await store.readMemories(uid))[0]?.value).toEqual({
        text: "intact",
      })
    }
  )
})

describe("browser device store without OPFS", () => {
  it("falls back to IndexedDB and says so", async () => {
    vi.stubGlobal("navigator", { storage: {} })
    const store = createBrowserDeviceStore()
    await store.writeMemories(uid, [
      {
        id: "m1",
        namespaceId: "n".repeat(64),
        value: { text: "kept" },
        deleted: false,
        updatedAt: 1,
        deviceId: `dev_${"a".repeat(32)}`,
      },
    ])
    expect((await store.readMemories(uid))[0]?.value).toEqual({ text: "kept" })
    expect((await store.storageTier()).backend).toBe("indexeddb")
  })
})

describe("browser device store that keeps memories open", () => {
  const memory = (id: string) => ({
    id,
    namespaceId: "n".repeat(64),
    value: { text: id },
    deleted: false,
    updatedAt: 1,
    deviceId: `dev_${"a".repeat(32)}`,
  })
  const ids = async (store: ReturnType<typeof createBrowserDeviceStore>) =>
    (await store.readMemories(uid)).map((m) => m.id)
  let opened: ReturnType<typeof vi.spyOn>
  beforeEach(() => {
    vi.stubGlobal("navigator", { storage: {} })
    opened = vi.spyOn(crypto.subtle, "decrypt")
  })
  afterEach(() => opened.mockRestore())

  it("decrypts once, and never again after its own write", async () => {
    await createBrowserDeviceStore().writeMemories(uid, [memory("a")])
    const store = createBrowserDeviceStore({ keepMemories: true })
    expect(await ids(store)).toEqual(["a"])
    expect(await ids(store)).toEqual(["a"])
    expect(opened).toHaveBeenCalledTimes(1)
    await store.writeMemories(uid, [memory("a"), memory("b")])
    expect(await ids(store)).toEqual(["a", "b"])
    expect(opened).toHaveBeenCalledTimes(1)
    expect(await ids(createBrowserDeviceStore())).toEqual(["a", "b"])
  })

  it("sees what another tab wrote or wiped", async () => {
    const store = createBrowserDeviceStore({ keepMemories: true })
    await store.writeMemories(uid, [memory("a")])
    const tab = createBrowserDeviceStore()
    await tab.writeMemories(uid, [memory("b")])
    expect(await ids(store)).toEqual(["b"])
    await tab.wipe(uid)
    expect(await ids(store)).toEqual([])
  })

  it("keeps nothing unless asked, and never mixes accounts", async () => {
    const plain = createBrowserDeviceStore()
    await plain.writeMemories(uid, [memory("a")])
    await ids(plain)
    await ids(plain)
    expect(opened).toHaveBeenCalledTimes(2)
    const store = createBrowserDeviceStore({ keepMemories: true })
    await store.writeMemories(uid, [memory("a")])
    expect(await store.readMemories(uid + "-other")).toEqual([])
    expect(await ids(store)).toEqual(["a"])
  })

  it("is not changed by what a caller does to the list", async () => {
    const store = createBrowserDeviceStore({ keepMemories: true })
    const written = [memory("a")]
    await store.writeMemories(uid, written)
    written.push(memory("b"))
    ;(await store.readMemories(uid)).push(memory("c"))
    expect(await ids(store)).toEqual(["a"])
  })
})
