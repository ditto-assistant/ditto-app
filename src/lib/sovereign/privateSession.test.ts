import "@/test/nodeWebCrypto"
import { expect, it, vi } from "vitest"
import {
  createMemoryDeviceStore,
  createMemoryRelay,
} from "@/test/sovereignRelay"
import { generateRecoveryCode } from "./crypto"
import { openFactSession } from "./facts"
import { enrollSovereignVault, restoreFromRecovery } from "./vault"
import { recallSources } from "./privateSession"
import type { Bytes } from "./bytes"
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

it("keeps when each memory is from, and completes a copy that lacks it", async () => {
  const uid = "synthetic-dates",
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
  const record = (id: string) => ({
    id,
    prompt: "note " + id,
    response: "r",
    title: "",
    description: "",
  })
  let cloud = [record("a"), record("b"), record("fact:1")]
  // The server at first sends no dates, like the one before DITTO-4625.
  let dates: Record<string, string> | undefined
  let enabled = false
  const since: (string | null)[] = []
  api.mockImplementation(
    async (url: string, _schema: unknown, opts?: { body: unknown }) => {
      if (url.includes("private-memory-page")) {
        since.push(new URL(url, "https://x").searchParams.get("since"))
        return { next: "", asOf: "t", records: cloud, dates }
      }
      if (url.includes("private-mode")) {
        if (opts?.body) enabled = true
        return { enabled }
      }
      return {}
    }
  )
  const detail = "personal-import-detail:v1:"
  const saved = async (store = ctx.store) =>
    Object.fromEntries(
      (await store.readMemories(uid))
        .filter((r) => !r.deleted && r.id.startsWith(detail))
        .map((r) => [r.id.slice(detail.length), (r.value as { at: string }).at])
    )
  await recall.migrate(() => {})
  expect(await saved()).toEqual({})

  // The next open lists everything once and adds what the first copy lacked.
  dates = {
    a: "2026-05-01T08:30:00Z",
    b: "2026-05-02T00:00:00Z",
    "fact:1": "x",
  }
  await recall.history()
  await recall.refresh()
  expect(await saved()).toEqual(dates)
  const pushed = relay.state.envelopes.length
  // After that, only what changed is asked for, and nothing is saved twice.
  await recall.history()
  await vi.waitFor(() => expect(since.at(-1)).toBe("t"))
  await recall.refresh()
  expect(relay.state.envelopes.length).toBe(pushed)

  // A second device gets the dates, and memories read as they did before.
  const phone = {
    ...ctx,
    platform: "web" as const,
    store: createMemoryDeviceStore(),
  }
  await restoreFromRecovery({ ...phone, code, kgIds: [kgId] })
  expect(await saved(phone.store)).toEqual(dates)
  const rows = await phone.store.readMemories(uid)
  const ns = rows[0]!.namespaceId
  expect(recallSources(rows, ns).map((r) => r.id)).toEqual([
    "personal-import:v1:a",
    "personal-import:v1:b",
    "personal-import:v1:fact:1",
  ])

  // A removed memory and a replaced fact take their dates with them.
  await recall.forget(["personal-import:v1:a"])
  cloud = [record("a"), record("b"), record("fact:2")]
  dates = { ...dates, "fact:2": "y" }
  await recall.refresh()
  expect(await saved()).toEqual({ b: dates.b, "fact:2": "y" })
})
it("switches with dates, and not while they change", async () => {
  const uid = "synthetic-dates-first",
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
  const records = [
    { id: "a", prompt: "p", response: "r", title: "", description: "" },
  ]
  let enabled = false
  let stable = false
  let listings = 0
  api.mockImplementation(
    async (url: string, _schema: unknown, opts?: { body: unknown }) => {
      if (url.includes("private-memory-page")) {
        listings++
        return {
          next: "",
          asOf: "t",
          records,
          dates: { a: stable ? "same" : "at " + listings },
        }
      }
      if (url.includes("private-mode")) {
        if (opts?.body) enabled = true
        return { enabled }
      }
      return {}
    }
  )
  await expect(recall.migrate(() => {})).rejects.toThrow("changed")
  expect(enabled).toBe(false)
  stable = true
  await recall.migrate(() => {})
  expect(enabled).toBe(true)
  // The copy is complete, so the next open does not list everything again.
  expect((await ctx.store.loadState(uid)).recallCopyVersion).toBe(1)
})
