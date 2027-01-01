import "@heyditto/sovereign-memory/testing/nodeWebCrypto"
import { expect, it, vi } from "vitest"
import { createMemoryDeviceStore, createMemoryRelay } from "@/test/memoryRelay"
import { generateRecoveryCode, verify } from "@heyditto/sovereign-memory/crypto"
import {
  privateModeMessage,
  type signPrivateMode,
} from "@heyditto/sovereign-memory/deviceProof"
import { openFactSession } from "./facts"
import {
  enrollSovereignVault,
  pushMemories,
  restoreFromRecovery,
} from "@heyditto/sovereign-memory/vault"
import { LocalModelUnavailableError, recallSources } from "./privateSession"
import {
  ApprovalRequired,
  desktopRelay,
  pairedDevices,
  pairedSession,
} from "./pairedRecall"
import { type Bytes, fromB64 } from "@heyditto/sovereign-memory/bytes"
import { createRecallIndex, type RecallSource } from "./recallIndex"
import { unpackVectors } from "./recallVectors"

const api = vi.hoisted(() => vi.fn())
vi.mock("@/lib/fetchDittoAPI", () => ({ fetchDittoAPIOrThrow: api }))
const guard = () => {}
const source = (id: string, text: string, version = "1"): RecallSource => ({
  id,
  text,
  version,
})
const nowhere = () => new Float32Array(256)
it("matches concepts locally and excludes secrets and other namespaces", async () => {
  const record = {
    id: "password",
    namespaceId: "personal",
    value: { text: "flight" },
    deleted: false,
    updatedAt: 1,
    deviceId: "d",
  }
  expect(
    recallSources(
      [record, { ...record, id: "about-you:v1:foo", namespaceId: "elsewhere" }],
      "personal"
    )
  ).toEqual([])
  const hits = await createRecallIndex().search(
    "Where do I live?",
    [source("a", "My residence is Austin"), source("b", "A flight to Rome")],
    nowhere,
    guard
  )
  expect(hits.map((h) => h.id)).toEqual(["a"])
})
it("requires encrypted relay readback and retrieves on a second device", async () => {
  const uid = "synthetic-private",
    kgId = "user_memories_" + uid
  const relay = createMemoryRelay(uid)
  const code = generateRecoveryCode()
  const ctx = {
    uid,
    store: createMemoryDeviceStore(),
    transport: relay.transport,
    current: () => true,
    platform: "desktop" as const,
  }
  await enrollSovereignVault({ ...ctx, kgId, recoveryCode: code })
  const request = { kind: "recovery" as const, code }
  const { recall } = await openFactSession(ctx, request)
  let enabled = false
  let sent: unknown
  api.mockImplementation(
    async (url: string, _schema: unknown, opts?: { body: unknown }) => {
      if (url.includes("private-memory-page"))
        return {
          next: "",
          records: [
            {
              id: "a",
              prompt: "home",
              response: "Austin",
              title: "",
              description: "",
            },
            {
              id: "b",
              prompt: "plane",
              response: "London",
              title: "",
              description: "",
            },
          ],
        }
      if (url.includes("private-mode")) {
        if (opts?.body) enabled = true
        return { enabled }
      }
      if (url.includes("hybrid/policy")) return {}
      if (url.includes("private-answer")) {
        sent = opts?.body
        return { answer: "Austin" }
      }
      throw new Error("unexpected")
    }
  )
  const pull = relay.transport.pull
  relay.transport.pull = async () => ({
    envelopes: [],
    nextCursor: 0,
    currentEpoch: 1,
    hasMore: false,
  })
  await expect(recall.migrate(() => {})).rejects.toThrow()
  expect(enabled).toBe(false)
  relay.transport.pull = pull
  await recall.migrate(() => {})
  expect(enabled).toBe(true)
  const phone = {
    ...ctx,
    platform: "web" as const,
    store: createMemoryDeviceStore(),
  }
  await restoreFromRecovery({ ...phone, code, kgIds: [kgId] })
  const other = await openFactSession(phone, request)
  const first = await other.recall.ask("Where do I live?")
  expect(first[0]?.answer).toBe("Austin")
  expect(sent).toEqual({
    thread: "main",
    question: "Where do I live?",
    history: [],
    passages: ["home\nAustin"],
  })
  expect(await recall.history()).toEqual(first)
  const second = await recall.ask("What state is that in?")
  expect(second).toHaveLength(2)
  expect(sent).toMatchObject({
    question: "What state is that in?",
    history: [{ question: "Where do I live?", answer: "Austin" }],
  })
  expect(await other.recall.history()).toEqual(second)
  await expect(recall.ask(" ")).rejects.toThrow()
  for (let i = 0; i < 6; i++) await recall.ask("Follow up " + i)
  expect(sent).toMatchObject({
    history: [
      { question: "What state is that in?", answer: "Austin" },
      ...Array.from({ length: 5 }, (_, i) => ({
        question: "Follow up " + i,
        answer: "Austin",
      })),
    ],
  })
  expect(await other.recall.history()).toHaveLength(8)
  expect(await recall.history("agent-b")).toEqual([])
  await recall.ask("home", "agent-b")
  // Recall spans conversations, as it did in the cloud. Only the running
  // transcript belongs to one conversation.
  expect(sent).toMatchObject({ thread: "agent-b", history: [] })
  expect((sent as { passages: string[] }).passages).toContain("home\nAustin")
  expect(await other.recall.history()).toHaveLength(8)
  const write = ctx.store.writeMemories
  ctx.store.writeMemories = async (user, rows) => {
    await write(user, rows)
    if (
      rows.some(
        (r) => (r.value as { question?: string })?.question === "Interrupted"
      )
    )
      ctx.current = () => false
  }
  await expect(recall.ask("Interrupted")).rejects.toThrow("Locked")
  ctx.store.writeMemories = write
  ctx.current = () => true
  const before = sent
  const reopened = await openFactSession(ctx, request)
  const recovered = await reopened.recall.ask("Interrupted")
  expect(sent).toBe(before)
  expect(recovered.filter((t) => t.question === "Interrupted")).toHaveLength(1)
  const records = await ctx.store.readMemories(uid)
  await write(uid, [
    ...records,
    { ...records[0]!, id: "personal-chat:v1:bad", value: {} },
  ])
  expect(await reopened.recall.history()).toEqual(recovered)
  await reopened.recall.ask("Interrupted")
  expect(sent).not.toBe(before)
  const last = sent
  phone.current = () => false
  await expect(other.recall.ask("Locked")).rejects.toThrow()
  expect(sent).toBe(last)
})

vi.mock("./modelLoader", () => ({
  loadEmbedder: async () => {
    const { readFileSync } = await import("node:fs")
    const { resolve } = await import("node:path")
    const { createEmbedder } = await import("./embedding")
    const root = resolve("node_modules/counterparts-model-potion")
    const buf = readFileSync(resolve(root, "model.safetensors"))
    return createEmbedder(
      Uint8Array.from(buf).buffer,
      readFileSync(resolve(root, "vocab.txt"), "utf8")
    )
  },
}))
it("matches a related passage with no matching keywords on this device", async () => {
  const { loadEmbedder } = await import("./modelLoader")
  const embed = await loadEmbedder()
  const { search } = createRecallIndex()
  const taxi = source("a", "I take a taxi before flying")
  const breakfast = source("b", "morning coffee and cereal with fruit")
  const question = "How do I get to the airport?"
  const hit = { id: taxi.id, text: taxi.text }
  expect(await search(question, [taxi, breakfast], embed, guard)).toEqual([hit])
  expect(await search(question, [], embed, guard)).toEqual([])
  await expect(
    search(question, [taxi], embed, () => {
      throw new Error("Locked")
    })
  ).rejects.toThrow("Locked")
})
it("reads each memory once until it changes, and forgets removed ones", async () => {
  const embed = vi.fn(nowhere)
  const { search } = createRecallIndex()
  const rows = [source("a", "Rome trip"), source("b", "Paris hotel")]
  await search("Rome", rows, embed, guard)
  embed.mockClear()
  await search("Paris", rows, embed, guard)
  // Only the question itself.
  expect(embed).toHaveBeenCalledTimes(1)
  const edited = [source("a", "Lisbon trip", "2"), rows[1]!]
  expect(await search("Rome", edited, embed, guard)).toEqual([])
  expect(await search("Lisbon", edited, embed, guard)).toEqual([
    { id: "a", text: "Lisbon trip" },
  ])
  expect(await search("Lisbon", [rows[1]!], embed, guard)).toEqual([])
})
it("lets a question reuse what was read ahead, even if that was cut short", async () => {
  const embed = vi.fn(nowhere)
  const rows = [source("a", "Rome trip"), source("b", "Paris hotel")]
  const { search, prepare } = createRecallIndex()
  const ahead = prepare(rows, embed, guard)
  expect(await search("Rome", rows, embed, guard)).toEqual([
    { id: "a", text: "Rome trip" },
  ])
  await ahead
  // Each memory once, then the question.
  expect(embed).toHaveBeenCalledTimes(3)
  await expect(
    prepare(rows, embed, () => {
      throw new Error("Locked")
    })
  ).rejects.toThrow("Locked")
  expect(await search("Paris", rows, embed, guard)).toEqual([
    { id: "b", text: "Paris hotel" },
  ])
})
it("leaves room for other memories when one is long", async () => {
  const long = Array.from(
    { length: 200 },
    (_, i) => "Rome itinerary day" + i
  ).join(" ")
  const hits = await createRecallIndex().search(
    "Rome itinerary",
    [source("long", long), source("short", "Rome budget for the itinerary")],
    nowhere,
    guard
  )
  expect(hits.filter((h) => h.id === "long")).toHaveLength(2)
  expect(hits.map((h) => h.id)).toContain("short")
  for (const { text } of hits) expect(text.length).toBeLessThanOrEqual(400)
})
it("copies memories saved to the cloud after the switch", async () => {
  const uid = "synthetic-later",
    kgId = "user_memories_" + uid
  const relay = createMemoryRelay(uid)
  const code = generateRecoveryCode()
  const ctx = {
    uid,
    store: createMemoryDeviceStore(),
    transport: relay.transport,
    current: () => true,
    platform: "desktop" as const,
  }
  await enrollSovereignVault({ ...ctx, kgId, recoveryCode: code })
  const request = { kind: "recovery" as const, code }
  const { recall } = await openFactSession(ctx, request)
  const record = (id: string, response: string) => ({
    id,
    prompt: "note",
    response,
    title: "",
    description: "",
  })
  const home = record("a", "Austin")
  let cloud = [home, record("b", "old plan"), record("fact:1", "Blue")]
  let changed = cloud
  let enabled = false
  let offline = false
  let sent: { passages: string[] } = { passages: [] }
  const since: (string | null)[] = []
  api.mockImplementation(
    async (url: string, _schema: unknown, opts?: { body: unknown }) => {
      if (url.includes("private-memory-page")) {
        if (offline) throw new Error("offline")
        const cursor = new URL(url, "https://x").searchParams.get("since")
        since.push(cursor)
        return {
          next: "",
          asOf: "t" + since.length,
          records: cursor ? changed : cloud,
          dates: {},
        }
      }
      if (url.includes("private-mode")) {
        if (opts?.body) enabled = true
        return { enabled }
      }
      if (url.includes("hybrid/policy")) return {}
      sent = opts?.body as typeof sent
      return { answer: "ok" }
    }
  )
  const stored = async () =>
    (await ctx.store.readMemories(uid))
      .filter((r) => !r.deleted && r.id.startsWith("personal-import:v1:"))
      .map((r) => r.id.slice("personal-import:v1:".length))
      .sort()

  await recall.migrate(() => {})
  expect(await stored()).toEqual(["a", "b", "fact:1"])
  expect(since).toEqual([null, null])

  // Opening a conversation asks only for what changed since the first copy. A
  // replaced fact is retired; a memory missing from a partial list is not.
  changed = [record("c", "Zanzibar ferry"), record("fact:2", "Green")]
  // The conversation opens without waiting for that copy, but a question asked
  // straight away does wait, and finds what it brought.
  await recall.history()
  expect(await stored()).toEqual(["a", "b", "fact:1"])
  await recall.ask("Zanzibar")
  expect(since.at(-1)).toBe("t1")
  expect(await stored()).toEqual(["a", "b", "c", "fact:2"])
  expect(sent.passages[0]).toBe("note\nZanzibar ferry")

  // A scheduled search covers the same memories as chat.
  expect(await recall.find(["Zanzibar"])).toContain("note\nZanzibar ferry")

  // Being offline does not hide the conversation.
  offline = true
  vi.spyOn(console, "warn").mockImplementation(() => {})
  expect(await recall.history()).toHaveLength(1)
  offline = false

  // A full check reports cloud deletions and waits for the owner.
  cloud = [home, ...changed]
  const result = await recall.refresh()
  expect(result).toEqual({
    copied: 0,
    removedFromCloud: ["personal-import:v1:b"],
  })
  expect(await stored()).toContain("b")
  await recall.forget(result.removedFromCloud)
  expect(await stored()).toEqual(["a", "c", "fact:2"])
  // Removed from the devices stays removed, even if the cloud lists it again.
  cloud = [home, record("b", "old plan"), ...changed]
  expect((await recall.refresh()).copied).toBe(0)
  expect(await stored()).toEqual(["a", "c", "fact:2"])
})
it("finishes the switch after a copied memory is deleted from the cloud", async () => {
  const uid = "synthetic-interrupted",
    kgId = "user_memories_" + uid
  const code = generateRecoveryCode()
  const ctx = {
    uid,
    store: createMemoryDeviceStore(),
    transport: createMemoryRelay(uid).transport,
    current: () => true,
    platform: "desktop" as const,
  }
  await enrollSovereignVault({ ...ctx, kgId, recoveryCode: code })
  const { recall } = await openFactSession(ctx, { kind: "recovery", code })
  const blank = { prompt: "p", response: "r", title: "", description: "" }
  let records = [
    { id: "a", ...blank },
    { id: "b", ...blank },
  ]
  let enabled = false
  let interrupted = true
  api.mockImplementation(
    async (url: string, _schema: unknown, opts?: { body: unknown }) => {
      if (url.includes("private-memory-page")) return { next: "", records }
      if (url.includes("hybrid/policy")) {
        if (interrupted) throw new Error("offline")
        return {}
      }
      if (opts?.body) enabled = true
      return { enabled }
    }
  )
  await expect(recall.migrate(() => {})).rejects.toThrow("offline")
  interrupted = false
  records = records.slice(0, 1)
  await recall.migrate(() => {})
  expect(enabled).toBe(true)
})

it("sends excerpts to be ordered only after the owner allows it", async () => {
  const uid = "synthetic-order",
    kgId = "user_memories_" + uid
  const relay = createMemoryRelay(uid)
  const code = generateRecoveryCode()
  const ctx = {
    uid,
    store: createMemoryDeviceStore(),
    transport: relay.transport,
    current: () => true,
    platform: "desktop" as const,
  }
  await enrollSovereignVault({ ...ctx, kgId, recoveryCode: code })
  const { recall } = await openFactSession(ctx, {
    kind: "recovery" as const,
    code,
  })
  let enabled = false
  let failing = false
  let duringPolicy = async () => {}
  const offered: string[][] = []
  let given: string[] = []
  api.mockImplementation(
    async (url: string, _schema: unknown, opts?: { body: unknown }) => {
      if (url.includes("private-memory-page"))
        return {
          next: "",
          records: Array.from({ length: 30 }, (_, i) => ({
            id: "m" + i,
            prompt: "garden plan " + i,
            response: "tomato bed number " + i,
            title: "",
            description: "",
          })),
        }
      if (url.includes("private-mode")) {
        if (opts?.body) enabled = true
        return { enabled }
      }
      if (url.includes("hybrid/policy")) {
        await duringPolicy()
        return {}
      }
      const body = opts?.body as { passages: string[] }
      if (url.includes("private-rerank")) {
        offered.push(body.passages)
        if (failing) throw new Error("unavailable")
        return { order: [19, 3, 3, 99, 0, 7, 8] }
      }
      given = body.passages
      return { answer: "Noted" }
    }
  )
  await recall.migrate(() => {})
  expect(await recall.serverOrder()).toBe(false)
  await recall.ask("Which tomato garden plan?")
  expect(offered).toHaveLength(0)
  expect(given).toHaveLength(5)

  expect(await recall.serverOrder(true)).toBe(true)
  await recall.ask("Which tomato garden plan?", "b")
  expect(offered).toHaveLength(1)
  const sent = offered[0]!
  expect(sent).toHaveLength(20)
  // Repeats and unknown positions are ignored.
  expect(given).toEqual([sent[19], sent[3], sent[0], sent[7], sent[8]])

  failing = true
  await recall.ask("Which tomato garden plan?", "c")
  expect(given).toEqual(offered[1]!.slice(0, 5))

  // Turning it off also stops a question that is already on its way.
  duringPolicy = async () => void (await recall.serverOrder(false))
  await recall.ask("Which tomato garden plan?", "d")
  expect(given).toHaveLength(5)
  expect(offered).toHaveLength(2)
})
it("saves several pages of the first copy together and leaves none out", async () => {
  const uid = "synthetic-pages",
    kgId = "user_memories_" + uid
  const relay = createMemoryRelay(uid)
  const code = generateRecoveryCode()
  const vectors = Promise.withResolvers<Bytes>()
  const store = {
    ...createMemoryDeviceStore(),
    writeVectors: async (_: string, bytes: Bytes | null) => {
      if (bytes) vectors.resolve(bytes)
    },
  }
  const ctx = {
    uid,
    store,
    transport: relay.transport,
    current: () => true,
    platform: "desktop" as const,
  }
  await enrollSovereignVault({ ...ctx, kgId, recoveryCode: code })
  const { recall } = await openFactSession(ctx, { kind: "recovery", code })
  const pages = 9
  let page = 0
  let enabled = false
  api.mockImplementation(
    async (url: string, _schema: unknown, opts?: { body: unknown }) => {
      if (url.includes("private-memory-page")) {
        const n = page++ % pages
        return {
          next: n < pages - 1 ? "p" + (n + 1) : "",
          asOf: "t",
          records: Array.from({ length: 256 }, (_, i) => ({
            id: `${n}-${i}`,
            prompt: "q",
            response: "a",
            title: "",
            description: "",
          })),
        }
      }
      if (url.includes("private-mode")) {
        if (opts?.body) enabled = true
        return { enabled }
      }
      if (url.includes("hybrid/policy")) return {}
      throw new Error("unexpected")
    }
  )
  const push = vi.spyOn(relay.transport, "push")
  await recall.migrate(() => {})
  expect(enabled).toBe(true)
  const saved = (await store.readMemories(uid)).filter(
    (r) => !r.deleted && r.id.startsWith("personal-import:v1:")
  )
  expect(saved).toHaveLength(pages * 256)
  // Two full batches and the rest, not one push per page.
  expect(push).toHaveBeenCalledTimes(3)
  // The search is ready, and kept, before the first question.
  expect(unpackVectors(await vectors.promise).size).toBe(pages * 256)
})
it("does not return a conversation once the view has locked", async () => {
  const uid = "synthetic-lock",
    kgId = "user_memories_" + uid
  const relay = createMemoryRelay(uid)
  const code = generateRecoveryCode()
  const inner = createMemoryDeviceStore()
  let locked = false
  let reads = 0
  let lockAt = 0
  const ctx = {
    uid,
    store: {
      ...inner,
      readMemories: async (id: string) => {
        const records = await inner.readMemories(id)
        if (++reads === lockAt) locked = true
        return records
      },
    },
    transport: relay.transport,
    current: () => !locked,
    platform: "desktop" as const,
  }
  await enrollSovereignVault({ ...ctx, kgId, recoveryCode: code })
  const { recall } = await openFactSession(ctx, { kind: "recovery", code })
  api.mockImplementation(async (url: string) =>
    url.includes("private-memory-page")
      ? { next: "", asOf: "t", records: [] }
      : { enabled: true }
  )
  const outcomes: string[] = []
  // Lock during each read in turn, until one comes after the conversation.
  for (let at = 1; at < 9 && outcomes.at(-1) !== "returned"; at++) {
    locked = false
    reads = 0
    lockAt = at
    outcomes.push(
      await recall.history().then(
        () => (locked ? "leaked" : "returned"),
        () => "refused"
      )
    )
  }
  expect(outcomes).toContain("refused")
  expect(outcomes).not.toContain("leaked")
})
it("does not save the vector of a memory removed while it was prepared", async () => {
  const uid = "synthetic-forget",
    kgId = "user_memories_" + uid
  const relay = createMemoryRelay(uid)
  const code = generateRecoveryCode()
  const inner = createMemoryDeviceStore()
  const loading = Promise.withResolvers<void>()
  const forgotten = Promise.withResolvers<void>()
  const saved = Promise.withResolvers<Bytes>()
  const ctx = {
    uid,
    store: {
      ...inner,
      // Preparing has its list of memories by now, and waits here.
      readVectors: async () => {
        loading.resolve()
        await forgotten.promise
        return null
      },
      writeVectors: async (_: string, bytes: Bytes | null) => {
        if (bytes) saved.resolve(bytes)
      },
    },
    transport: relay.transport,
    current: () => true,
    platform: "desktop" as const,
  }
  await enrollSovereignVault({ ...ctx, kgId, recoveryCode: code })
  const { recall } = await openFactSession(ctx, { kind: "recovery", code })
  const records = Array.from({ length: 100 }, (_, i) => ({
    id: "r" + i,
    prompt: "q",
    response: "a",
    title: "",
    description: "",
  }))
  api.mockImplementation(async (url: string) =>
    url.includes("private-memory-page")
      ? { next: "", asOf: "t", records }
      : { enabled: true }
  )
  await recall.migrate(() => {})
  await loading.promise
  await recall.forget(["personal-import:v1:r7"])
  forgotten.resolve()
  const vectors = unpackVectors(await saved.promise)
  expect(vectors.size).toBe(99)
  expect(vectors.has("personal-import:v1:r7")).toBe(false)
})

/** A vault, and a server whose memories, dates and failures a test sets. */
async function datedVault(uid: string) {
  const kgId = "user_memories_" + uid
  const relay = createMemoryRelay(uid)
  const code = generateRecoveryCode()
  const ctx = {
    uid,
    store: createMemoryDeviceStore(),
    transport: relay.transport,
    current: () => true,
    platform: "desktop" as const,
  }
  await enrollSovereignVault({ ...ctx, kgId, recoveryCode: code })
  const { recall } = await openFactSession(ctx, { kind: "recovery", code })
  const text = "personal-import:v1:"
  const detail = "personal-import-detail:v1:"
  const live = async (start: string, store = ctx.store) =>
    (await store.readMemories(uid)).filter(
      (r) => !r.deleted && r.id.startsWith(start)
    )
  const cloud = {
    ids: ["a", "b", "fact:1"],
    // A server before DITTO-4625 sends none.
    dates: undefined as Record<string, string> | undefined,
    size: 256,
    enabled: false,
    /** What the device sent to switch. */
    proof: undefined as unknown,
    since: [] as (string | null)[],
    /** Called for each page. It can throw or change what is sent. */
    onPage: (_n: number) => {},
  }
  let pages = 0
  api.mockImplementation(
    async (url: string, _schema: unknown, opts?: { body: unknown }) => {
      if (url.includes("private-memory-page")) {
        const query = new URL(url, "https://x").searchParams
        cloud.onPage(++pages)
        cloud.since.push(query.get("since"))
        const start = Number(query.get("after") || 0)
        const next = start + cloud.size
        return {
          next: next < cloud.ids.length ? String(next) : "",
          asOf: "t" + pages,
          records: cloud.ids.slice(start, next).map((id) => ({
            id,
            prompt: "note " + id,
            response: "r",
            title: "",
            description: "",
          })),
          dates: cloud.dates,
        }
      }
      if (url.includes("private-mode")) {
        if (opts?.body) {
          cloud.enabled = true
          cloud.proof = opts.body
        }
        return { enabled: cloud.enabled }
      }
      return {}
    }
  )
  return {
    ctx,
    kgId,
    code,
    relay,
    recall,
    cloud,
    state: () => ctx.store.loadState(uid),
    texts: async () =>
      (await live(text)).map((r) => r.id.slice(text.length)).sort(),
    dates: async (store = ctx.store) =>
      Object.fromEntries(
        (await live(detail, store)).map((r) => [
          r.id.slice(detail.length),
          (r.value as { at: string }).at,
        ])
      ),
    /** Write records as another version or device would. */
    write: (ops: Parameters<typeof pushMemories>[0]["ops"]) =>
      pushMemories({ ...ctx, kgId, ops, now: () => Date.now() + 1000 }),
  }
}
const DATES = {
  a: "2026-05-01T08:30:00Z",
  b: "2026-05-02T00:00:00Z",
  "fact:1": "2026-05-03T00:00:00Z",
}
it("completes an earlier copy once, by opening a conversation", async () => {
  const v = await datedVault("synthetic-dates")
  await v.recall.migrate(() => {})
  expect(await v.dates()).toEqual({})
  expect((await v.state()).recallCopyVersion).toBeUndefined()

  // The owner removes one, and the cloud loses another, before the update.
  await v.recall.forget(["personal-import:v1:a"])
  v.cloud.ids = ["a", "fact:1"]
  v.cloud.dates = DATES
  await v.recall.history()
  await vi.waitFor(async () =>
    expect((await v.state()).recallCopyVersion).toBe(1)
  )
  expect(v.cloud.since.at(-1)).toBeNull()
  // Nothing is removed for being absent, and what was removed stays removed.
  expect(await v.texts()).toEqual(["b", "fact:1"])
  expect(await v.dates()).toEqual({ "fact:1": DATES["fact:1"] })

  // After that, only what changed is asked for, and nothing is saved twice.
  const { recallCopiedAt } = await v.state()
  const pushed = v.relay.state.envelopes.length
  await v.recall.history()
  await vi.waitFor(async () =>
    expect((await v.state()).recallCopiedAt).not.toBe(recallCopiedAt)
  )
  expect(v.cloud.since.at(-1)).toBe(recallCopiedAt)
  expect(v.relay.state.envelopes.length).toBe(pushed)
})
it("finishes completing a copy that was interrupted", async () => {
  const v = await datedVault("synthetic-dates-cut")
  await v.recall.migrate(() => {})
  v.cloud.dates = DATES
  v.cloud.size = 2
  let calls = 0
  v.cloud.onPage = () => {
    if (++calls === 2) throw new Error("offline")
  }
  await expect(v.recall.refresh()).rejects.toThrow("offline")
  expect((await v.state()).recallCopyVersion).toBeUndefined()
  await v.recall.history()
  await vi.waitFor(async () => expect(await v.dates()).toEqual(DATES))
})
it("gives dates to other devices and removes them with their memory", async () => {
  const v = await datedVault("synthetic-dates-shared")
  v.cloud.dates = DATES
  await v.recall.migrate(() => {})
  const phone = {
    ...v.ctx,
    platform: "web" as const,
    store: createMemoryDeviceStore(),
  }
  const { restored } = await restoreFromRecovery({
    ...phone,
    code: v.code,
    kgIds: [v.kgId],
  })
  // Dates are not counted as memories, and memories read as they did before.
  expect(restored).toBe(3)
  expect(await v.dates(phone.store)).toEqual(DATES)
  const rows = await phone.store.readMemories(v.ctx.uid)
  expect(recallSources(rows, rows[0]!.namespaceId).map((r) => r.id)).toEqual([
    "personal-import:v1:a",
    "personal-import:v1:b",
    "personal-import:v1:fact:1",
  ])

  await v.recall.forget(["personal-import:v1:a"])
  expect(await v.dates()).toEqual({ b: DATES.b, "fact:1": DATES["fact:1"] })
  // An app from before dates removes only the memory. A fact is replaced.
  await v.write([{ id: "personal-import:v1:b", value: null, deleted: true }])
  v.cloud.ids = ["a", "b", "fact:2"]
  v.cloud.dates = { ...DATES, "fact:2": "new" }
  await v.recall.refresh()
  expect(await v.texts()).toEqual(["fact:2"])
  expect(await v.dates()).toEqual({ "fact:2": "new" })
})
it("switches with dates on every page, and not while they change", async () => {
  const v = await datedVault("synthetic-dates-first")
  v.cloud.size = 2
  v.cloud.onPage = (n) => (v.cloud.dates = { ...DATES, a: "at " + n })
  await expect(v.recall.migrate(() => {})).rejects.toThrow("changed")
  expect(v.cloud.enabled).toBe(false)
  v.cloud.onPage = () => {}
  v.cloud.dates = DATES
  await v.recall.migrate(() => {})
  expect(v.cloud.enabled).toBe(true)
  expect(await v.dates()).toEqual(DATES)
  // The copy is complete, so the next open does not list everything again.
  expect((await v.state()).recallCopyVersion).toBe(1)
  // The server switches only for a device of this vault.
  const device = (await v.ctx.store.loadDevice(v.ctx.uid))!
  const proof = v.cloud.proof as Awaited<ReturnType<typeof signPrivateMode>>
  expect(proof).toMatchObject({ verified: true, deviceId: device.deviceId })
  expect(Math.abs(Date.now() - proof.timestamp)).toBeLessThan(60_000)
  const message = privateModeMessage(
    v.ctx.uid,
    device.deviceId,
    proof.timestamp
  )
  const publicKey = device.signing.publicKey
  expect(await verify(publicKey, fromB64(proof.signature), message)).toBe(true)
})
it.each([
  [
    "missing",
    { id: "personal-import-detail:v1:a", value: null, deleted: true },
  ],
  ["wrong", { id: "personal-import-detail:v1:a", value: { id: "a", at: "x" } }],
  ["extra", { id: "personal-import-detail:v1:z", value: { id: "z", at: "x" } }],
])("does not switch when a date is %s in the vault", async (kind, op) => {
  const v = await datedVault("synthetic-dates-" + kind)
  v.cloud.dates = DATES
  const push = v.relay.transport.push.bind(v.relay.transport)
  let changed = false
  vi.spyOn(v.relay.transport, "push").mockImplementation(async (envelopes) => {
    const result = await push(envelopes)
    if (!changed) {
      changed = true
      const other = createMemoryDeviceStore()
      await restoreFromRecovery({
        ...v.ctx,
        store: other,
        platform: "web",
        code: v.code,
        kgIds: [v.kgId],
      })
      await pushMemories({
        ...v.ctx,
        store: other,
        kgId: v.kgId,
        ops: [op],
        now: () => Date.now() + 1000,
      })
    }
    return result
  })
  await expect(v.recall.migrate(() => {})).rejects.toThrow(
    "Verification failed"
  )
  expect(v.cloud.enabled).toBe(false)
})
it("switches after an attempt met a server that sends no dates", async () => {
  const v = await datedVault("synthetic-dates-back")
  // Each attempt saves its copy and then fails before the switch.
  for (const dates of [DATES, undefined]) {
    v.cloud.dates = dates
    let calls = 0
    v.cloud.onPage = () => {
      if (++calls === 2) throw new Error("offline")
    }
    await expect(v.recall.migrate(() => {})).rejects.toThrow("offline")
    expect(await v.dates()).toEqual(dates ?? {})
  }
  v.cloud.onPage = () => {}
  v.cloud.dates = DATES
  await v.recall.migrate(() => {})
  expect(v.cloud.enabled).toBe(true)
  expect(await v.dates()).toEqual(DATES)
})
it("gets the dates of what it copied while the server sent none", async () => {
  const v = await datedVault("synthetic-dates-gap")
  v.cloud.dates = DATES
  await v.recall.migrate(() => {})
  const { recallCopiedAt } = await v.state()
  v.cloud.ids = ["c", "fact:1"]
  v.cloud.dates = undefined
  await v.recall.history()
  await vi.waitFor(async () => expect(await v.texts()).toContain("c"))
  await v.recall.refresh()
  expect((await v.state()).recallCopiedAt).toBe(recallCopiedAt)
  v.cloud.dates = { ...DATES, c: "later" }
  await v.recall.history()
  await vi.waitFor(async () =>
    expect(await v.dates()).toEqual({ ...DATES, c: "later" })
  )
  expect(v.cloud.since.at(-1)).toBe(recallCopiedAt)
})

it("runs strictly via Desktop local model IPC in local mode, fails closed, and routes paired mobile turns locally", async () => {
  const uid = "synthetic-local-mode",
    kgId = "user_memories_" + uid
  const relay = createMemoryRelay(uid)
  const code = generateRecoveryCode()
  const desktopCtx = {
    uid,
    store: createMemoryDeviceStore(),
    transport: relay.transport,
    current: () => true,
    platform: "desktop" as const,
  }
  await enrollSovereignVault({ ...desktopCtx, kgId, recoveryCode: code })
  const request = { kind: "recovery" as const, code }
  const { recall } = await openFactSession(desktopCtx, request)

  // Seed one personal memory locally in the vault.
  await pushMemories({
    ...desktopCtx,
    kgId,
    ops: [
      {
        id: "personal-import:v1:home",
        value: {
          id: "home",
          prompt: "home",
          response: "Austin",
          title: "",
          description: "",
        },
      },
    ],
  })

  // Switch vault inferenceMode to local.
  expect(await recall.inferenceMode()).toBe("cloud_zdr")
  expect(await recall.inferenceMode("local")).toBe("local")
  expect(await recall.inferenceMode()).toBe("local")

  // Cloud endpoints must NEVER be called in local mode (even if serverOrder is enabled).
  await recall.serverOrder(true)
  const cloudCalls: string[] = []
  api.mockImplementation(async (url: string) => {
    cloudCalls.push(url)
    throw new Error(`Unexpected cloud API call in local mode: ${url}`)
  })

  // 1. Fail-closed when Desktop IPC is absent (NEVER falls back to cloud).
  const prevWindow = (globalThis as { window?: unknown }).window
  ;(globalThis as { window?: unknown }).window = {}
  try {
    await expect(recall.ask("Where do I live?")).rejects.toBeInstanceOf(
      LocalModelUnavailableError
    )
    expect(cloudCalls).toEqual([])

    // 2. Wire mock Desktop capabilities bridge and verify local execution + streaming + vault write.
    const ipcRequests: Array<Record<string, unknown>> = []
    let eventCb: ((event: Record<string, unknown>) => void) | null = null
    let nextIpcResult:
      | { ok: true; value: Record<string, unknown> }
      | { ok: false; code?: string; message?: string } = {
      ok: true,
      value: { runId: "r-1", answer: "You live in Austin.", rounds: 1 },
    }

    ;(globalThis as { window?: unknown }).window = {
      dittoDesktop: {
        capabilities: {
          onEvent: (cb: (event: Record<string, unknown>) => void) => {
            eventCb = cb
            return () => {
              eventCb = null
            }
          },
          sovereignLocalAnswer: async (
            _accountId: string,
            req: Record<string, unknown>
          ) => {
            ipcRequests.push(req)
            if (nextIpcResult.ok && typeof req.runId === "string") {
              eventCb?.({
                scope: "sovereign-local",
                type: "delta",
                runId: req.runId,
                delta: "You live in ",
              })
              eventCb?.({
                scope: "sovereign-local",
                type: "delta",
                runId: req.runId,
                delta: "Austin.",
              })
            }
            return nextIpcResult
          },
        },
      },
    }

    const streamed: string[] = []
    const turns = await recall.ask(
      "Where do I live?",
      "main",
      undefined,
      () => true,
      (partial) => streamed.push(partial)
    )
    expect(cloudCalls).toEqual([])
    expect(ipcRequests).toHaveLength(1)
    expect(ipcRequests[0]).toMatchObject({
      question: "Where do I live?",
      passages: ["home\nAustin"],
      stream: true,
    })
    expect(streamed).toContain("You live in ")
    expect(streamed.at(-1)).toBe("You live in Austin.")
    expect(turns).toHaveLength(1)
    expect(turns[0]?.answer).toBe("You live in Austin.")

    // Verify turn was written into encrypted OPFS vault (`personal-chat:v1:*`).
    const vaultRecords = await desktopCtx.store.readMemories(uid)
    expect(
      vaultRecords.some(
        (r) => !r.deleted && r.id.startsWith("personal-chat:v1:")
      )
    ).toBe(true)

    // 3. Approval-gated local search_web pauses and surfaces ApprovalRequired.
    nextIpcResult = {
      ok: true,
      value: {
        runId: "r-approval",
        approval: { query: "Austin weather" },
        rounds: 1,
      },
    }
    await expect(recall.ask("Weather in Austin?")).rejects.toMatchObject({
      query: "Austin weather",
    })
    await expect(recall.ask("Weather in Austin?")).rejects.toBeInstanceOf(
      ApprovalRequired
    )

    // 4. Local runtime error fails closed with LocalModelUnavailableError (still zero cloud LLM calls).
    nextIpcResult = {
      ok: false,
      code: "sovereign_local_runtime_unavailable",
      message: "No local model running",
    }
    await expect(recall.ask("Still local?")).rejects.toBeInstanceOf(
      LocalModelUnavailableError
    )
    expect(cloudCalls).toEqual([])

    // 5. Paired mobile/web turn over /private-relay automatically routes through Desktop's local 2B/9B model!
    nextIpcResult = {
      ok: true,
      value: {
        runId: "r-relay",
        answer: "Local 9B answer for phone",
        rounds: 1,
      },
    }
    const phoneCtx = {
      ...desktopCtx,
      platform: "web" as const,
      store: createMemoryDeviceStore(),
    }
    await restoreFromRecovery({ ...phoneCtx, code, kgIds: [kgId] })
    const { device: phoneDevice, peers } = await pairedDevices(phoneCtx)
    const relayHost = desktopRelay(
      desktopCtx,
      async (q, thread, approved, active, reply) => {
        const result = await recall.ask(q, thread, approved, active, reply)
        reply(result.at(-1)?.answer || "")
      }
    )
    const { head } = await relayHost.settings()
    await relayHost.settings({ head, peers: [phoneDevice] })

    const signal = new AbortController().signal
    const phoneSession = pairedSession(phoneCtx, peers[0]!, signal)
    type RelayPacket = Parameters<typeof relayHost.handle>[0]
    let outgoing: RelayPacket | undefined
    const relayApiCalls: string[] = []
    api.mockImplementation(
      async (
        url: string,
        _schema: unknown,
        opts?: { body?: { action?: string; packet?: RelayPacket } }
      ) => {
        relayApiCalls.push(url)
        // Only encrypted /private-relay transport is allowed; NEVER hybrid/policy, private-answer, or private-rerank.
        expect(url).toContain("private-relay")
        expect(url).not.toContain("private-answer")
        expect(url).not.toContain("private-rerank")
        expect(url).not.toContain("hybrid/policy")
        if (opts?.body?.action === "reply") {
          outgoing = opts.body.packet
          return { packet: null }
        }
        await relayHost.handle(opts!.body!.packet!, signal)
        return { packet: outgoing }
      }
    )

    const phoneReply = await phoneSession.ask(
      "Where do I live?",
      "phone-thread"
    )
    expect(phoneReply.at(-1)?.answer).toBe("Local 9B answer for phone")
    expect(relayApiCalls.length).toBeGreaterThan(0)
    expect(ipcRequests.some((r) => r.question === "Where do I live?")).toBe(
      true
    )

    // 6. Offline local-mode answer still saves locally to OPFS vault & queues snapshot.
    const prevKeybag = relay.transport.keybag
    const prevPush = relay.transport.push
    relay.transport.keybag = async () => {
      throw new Error("Failed to fetch (offline)")
    }
    relay.transport.push = async () => {
      throw new Error("Failed to fetch (offline)")
    }
    try {
      nextIpcResult = {
        ok: true,
        value: {
          runId: "r-offline",
          answer: "Saved locally while offline.",
          rounds: 1,
        },
      }
      const offlineTurns = await recall.ask("Are we offline?", "offline-thread")
      expect(offlineTurns.at(-1)?.answer).toBe("Saved locally while offline.")
      const offlineState = await desktopCtx.store.loadState(uid)
      expect(offlineState.pendingSnapshots.length).toBeGreaterThan(0)
    } finally {
      relay.transport.keybag = prevKeybag
      relay.transport.push = prevPush
    }

    // 6b. Non-network relay errors during pull or push MUST propagate (never masked as offline).
    const prevKeybagErr = relay.transport.keybag
    relay.transport.keybag = async () => {
      throw new Error("Invalid relay signature")
    }
    try {
      await expect(
        recall.ask("Should propagate pull error?", "err-pull-thread")
      ).rejects.toThrow("Invalid relay signature")
    } finally {
      relay.transport.keybag = prevKeybagErr
    }

    const prevPushErr = relay.transport.push
    relay.transport.push = async () => {
      throw new Error("Relay rejected envelope")
    }
    try {
      nextIpcResult = {
        ok: true,
        value: {
          runId: "r-push-err",
          answer: "Local answer before push rejection",
          rounds: 1,
        },
      }
      await expect(
        recall.ask("Should propagate push error?", "err-push-thread")
      ).rejects.toThrow("Relay rejected envelope")
    } finally {
      relay.transport.push = prevPushErr
    }

    // 7. Local sync-state errors (Sync unavailable) must NOT be misclassified as offline.
    const stateBeforeRotation = await desktopCtx.store.loadState(uid)
    stateBeforeRotation.pendingRotation = {
      targetDeviceId: "revoked-dev",
      namespaces: Object.values(stateBeforeRotation.namespaces),
    }
    await desktopCtx.store.saveState(uid, stateBeforeRotation)
    try {
      await expect(recall.ask("During rotation?")).rejects.toThrow(
        "Sync unavailable"
      )
    } finally {
      const cleanState = await desktopCtx.store.loadState(uid)
      cleanState.pendingRotation = null
      await desktopCtx.store.saveState(uid, cleanState)
    }

    // 8. sovereign-local delta listener ignores deltas once inactive/superseded.
    let isActive = true
    const receivedDeltas: string[] = []
    ;(globalThis as { window?: unknown }).window = {
      dittoDesktop: {
        capabilities: {
          onEvent: (cb: (event: Record<string, unknown>) => void) => {
            eventCb = cb
            return () => {
              eventCb = null
            }
          },
          sovereignLocalAnswer: async (
            _accountId: string,
            req: Record<string, unknown>
          ) => {
            eventCb?.({
              scope: "sovereign-local",
              type: "delta",
              runId: req.runId,
              delta: "before-pause ",
            })
            isActive = false
            // Late delta after inactive must be ignored cleanly without throwing.
            eventCb?.({
              scope: "sovereign-local",
              type: "delta",
              runId: req.runId,
              delta: "after-pause",
            })
            return {
              ok: true,
              value: { runId: String(req.runId), answer: "done", rounds: 1 },
            }
          },
        },
      },
    }
    await expect(
      recall.ask(
        "Superseded delta test",
        "delta-thread",
        undefined,
        () => isActive,
        (partial) => receivedDeltas.push(partial)
      )
    ).rejects.toThrow("Paused")
    expect(receivedDeltas).toEqual(["before-pause "])

    // 9. sovereign-local delta listener also ignores deltas when session is locked/superseded (ctx.current() -> false).
    const lockedDeltas: string[] = []
    let isCurrent = true
    desktopCtx.current = () => isCurrent
    ;(globalThis as { window?: unknown }).window = {
      dittoDesktop: {
        capabilities: {
          onEvent: (cb: (event: Record<string, unknown>) => void) => {
            eventCb = cb
            return () => {
              eventCb = null
            }
          },
          sovereignLocalAnswer: async (
            _accountId: string,
            req: Record<string, unknown>
          ) => {
            eventCb?.({
              scope: "sovereign-local",
              type: "delta",
              runId: req.runId,
              delta: "before-lock ",
            })
            isCurrent = false
            eventCb?.({
              scope: "sovereign-local",
              type: "delta",
              runId: req.runId,
              delta: "after-lock",
            })
            return {
              ok: true,
              value: { runId: String(req.runId), answer: "done", rounds: 1 },
            }
          },
        },
      },
    }
    try {
      await expect(
        recall.ask(
          "Locked delta test",
          "delta-lock-thread",
          undefined,
          () => true,
          (partial) => lockedDeltas.push(partial)
        )
      ).rejects.toThrow("Locked")
      expect(lockedDeltas).toEqual(["before-lock "])
    } finally {
      desktopCtx.current = () => true
    }
  } finally {
    ;(globalThis as { window?: unknown }).window = prevWindow
  }
})
