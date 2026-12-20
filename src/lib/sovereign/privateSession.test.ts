import "@/test/nodeWebCrypto"
import { expect, it, vi } from "vitest"
import {
  createMemoryDeviceStore,
  createMemoryRelay,
} from "@/test/sovereignRelay"
import { generateRecoveryCode } from "./crypto"
import { openFactSession } from "./facts"
import { enrollSovereignVault, restoreFromRecovery } from "./vault"
import { rankLocal } from "./privateRecall"
import { personalPassages } from "./privateSession"

const api = vi.hoisted(() => vi.fn())
vi.mock("@/lib/fetchDittoAPI", () => ({ fetchDittoAPIOrThrow: api }))
it("matches concepts locally and excludes secrets and other namespaces", () => {
  const record = {
    id: "password",
    namespaceId: "personal",
    value: { text: "flight" },
    deleted: false,
    updatedAt: 1,
    deviceId: "d",
  }
  expect(
    personalPassages(
      [record, { ...record, id: "about-you:v1:foo", namespaceId: "elsewhere" }],
      "personal"
    )
  ).toEqual([])
  expect(
    rankLocal("Where do I live?", [
      { id: "a", text: "My residence is Austin" },
      { id: "b", text: "A flight to Rome" },
    ]).map((h) => h.id)
  ).toEqual(["a"])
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
  expect(sent).toMatchObject({ thread: "agent-b", history: [], passages: [] })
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
  const { semanticIndex } = await import("./embedding")
  const { loadEmbedder } = await import("./modelLoader")
  const search = semanticIndex(await loadEmbedder())
  const taxi = { id: "a", text: "I take a taxi before flying" }
  const question = "How do I get to the airport?"
  expect(
    await search(
      question,
      [taxi, { id: "b", text: "morning coffee and cereal with fruit" }],
      () => true
    )
  ).toEqual([taxi])
  const copy = { ...taxi, id: "b" }
  expect(await search(question, [copy, taxi], () => true)).toEqual([taxi, copy])
  await expect(
    search(question, [{ ...copy, text: "x".repeat(1601) }], () => true)
  ).rejects.toThrow("Passage too long")
  expect(await search(question, [], () => true)).toEqual([])
  await expect(search(question, [taxi], () => false)).rejects.toThrow("Locked")
})
