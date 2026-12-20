import { semanticIndex } from "./embedding"
import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import {
  getSovereignHybridPolicy,
  type SovereignTransport,
} from "@/api/sovereignMemory"
import { utf8 } from "./bytes"
import { withDeviceLock } from "./deviceLock"
import {
  emptyVaultState,
  type LocalMemory,
  type SovereignDeviceStore,
} from "./opfsStore"
import { pullAndMerge, pushMemories } from "./vault"
import { type Passage, rankLocal } from "./privateRecall"
import { MemoryFactSchema } from "@/api/memoryFacts"

const prefix = "personal-import:v1:"
const row = z
  .object({
    id: z.string().min(1),
    title: z.string(),
    description: z.string(),
    prompt: z.string(),
    response: z.string(),
  })
  .strict()
const page = z.object({ records: z.array(row), next: z.string() })
function advance(seen: Set<string>, next: string) {
  if (next && seen.has(next)) throw new Error("Stalled")
  seen.add(next)
  return next
}
const mode = z.object({ enabled: z.boolean() })
type Ctx = {
  uid: string
  store: SovereignDeviceStore
  transport: SovereignTransport
  current: () => boolean
}
const model = "openai/gpt-4.1-mini"

export function personalPassages(records: LocalMemory[], ns: string) {
  const passages: Passage[] = []
  for (const m of records) {
    if (m.namespaceId !== ns || m.deleted) continue
    if (m.id.startsWith("about-you:v1:")) {
      const f = MemoryFactSchema.parse(m.value)
      passages.push({ id: m.id, text: [f.topic, f.entity, f.value].join(" ") })
    } else if (m.id.startsWith(prefix)) {
      const v = row.parse(m.value)
      if (m.id !== prefix + v.id) throw new Error("Inconsistent record")
      const text = [v.title, v.description, v.prompt, v.response]
        .filter(Boolean)
        .join("\n")
      for (const chunk of text.match(/[\s\S]{1,400}/gu) ?? [])
        passages.push({ id: m.id, text: chunk })
    }
  }
  return passages
}

// Replay the signed relay into an empty, disposable view. A local write or a
// successful push by itself is not evidence that the cloud copy is readable.
async function replay(ctx: Ctx) {
  let records: LocalMemory[] = []
  const state = emptyVaultState()
  state.revokedCutoffs = (await ctx.store.loadState(ctx.uid)).revokedCutoffs
  const reject = async () => {
    throw new Error("Read-only verification")
  }
  const store: SovereignDeviceStore = {
    loadDevice: (uid) => ctx.store.loadDevice(uid),
    saveDevice: reject,
    wipe: reject,
    storageTier: reject,
    loadState: async () => state,
    saveState: async () => {},
    readMemories: async () => records,
    writeMemories: async (_, v) => {
      records = v
    },
  }
  await pullAndMerge({ ...ctx, store })
  return records
}
export function privateSession(ctx: Ctx, kgId: string, ns: string) {
  const base = "/api/v2/users/" + encodeURIComponent(ctx.uid)
  function check() {
    if (!ctx.current()) throw new Error("Locked")
  }
  async function read() {
    check()
    const result = await fetchDittoAPIOrThrow(base + "/private-mode", mode)
    check()
    return result.enabled
  }
  async function sync() {
    check()
    await pullAndMerge(ctx)
    const state = await ctx.store.loadState(ctx.uid)
    check()
    if (
      state.pendingRotation ||
      state.namespaces[kgId] !== ns ||
      !state.epochs[ns]
    )
      throw new Error("Sync unavailable")
    return (await ctx.store.readMemories(ctx.uid)).filter(
      (r) => r.namespaceId === ns
    )
  }
  async function migrate(progress: (n: number) => void) {
    return withDeviceLock(ctx.uid, async () => {
      const records = await sync()
      const known = new Map(records.map((r) => [r.id, r]))
      const expected = new Map<string, string>()
      const cursors = new Set<string>()
      let after = ""
      do {
        check()
        const data = await fetchDittoAPIOrThrow(
          base + "/private-memory-page?after=" + encodeURIComponent(after),
          page
        )
        check()
        after = advance(cursors, data.next)
        const ops = []
        for (const r of data.records) {
          const id = prefix + r.id
          if (expected.has(id)) throw new Error("Duplicate")
          expected.set(id, JSON.stringify(row.parse(r)))
          const prev = known.get(id)
          if (prev?.deleted) throw new Error("Removed locally")
          if (
            !prev ||
            JSON.stringify(row.parse(prev.value)) !==
              JSON.stringify(row.parse(r))
          )
            ops.push({ id, value: r })
        }
        check()
        if (ops.length) await pushMemories({ ...ctx, kgId, ops })
        progress(expected.size)
      } while (after)
      check()
      const verified = await replay(ctx)
      check()
      // Compare the complete set, including extra rows left by interrupted attempts.
      const restored = new Map<string, string>()
      for (const r of verified) {
        if (r.namespaceId !== ns || r.deleted || !r.id.startsWith(prefix))
          continue
        const canonical = JSON.stringify(row.parse(r.value))
        if (expected.get(r.id) !== canonical)
          throw new Error("Verification failed")
        restored.set(r.id, canonical)
      }
      if (restored.size !== expected.size)
        throw new Error("Verification failed")
      // Detect edits and insertions behind the cursor while encryption ran.
      // No cutover on a partial read, account switch or changed source.
      cursors.clear()
      after = ""
      do {
        check()
        const again = await fetchDittoAPIOrThrow(
          base + "/private-memory-page?after=" + encodeURIComponent(after),
          page
        )
        check()
        after = advance(cursors, again.next)
        for (const r of again.records) {
          const id = prefix + r.id
          if (restored.get(id) !== JSON.stringify(row.parse(r)))
            throw new Error("Cloud records changed")
          restored.delete(id)
        }
      } while (after)
      if (restored.size) throw new Error("Cloud records changed")
      await getSovereignHybridPolicy(model)
      check()
      const result = await fetchDittoAPIOrThrow(base + "/private-mode", mode, {
        method: "POST",
        body: { verified: true },
      })
      check()
      if (!result.enabled) throw new Error("Activation paused")
    })
  }
  let index: ReturnType<typeof semanticIndex> | undefined
  async function search(query: string) {
    return withDeviceLock(ctx.uid, async () => {
      if (!(await read())) throw new Error("Migration required")
      const rows = await sync()
      check()
      const items = personalPassages(rows, ns).filter(
        (p) => utf8(p.text).length <= 1600
      )
      const lexical = rankLocal(query, items)
      if (!index) {
        const { loadEmbedder } = await import("./modelLoader")
        const embed = await loadEmbedder()
        check()
        index = semanticIndex(embed)
      }
      const semantic = await index(query, items, ctx.current)
      check()
      const unique = new Map<string, Passage>()
      for (let i = 0; i < 5; i++) {
        for (const hit of [lexical[i], semantic[i]])
          if (hit) unique.set(JSON.stringify([hit.id, hit.text]), hit)
      }
      return [...unique.values()].slice(0, 5)
    })
  }
  async function ask(question: string, approved: Passage[]) {
    if (utf8(question).length > 4096 || !question.trim())
      throw new Error("Question too long")
    const latest = await search(question)
    if (
      approved.some(
        (p) => !latest.some((hit) => hit.id === p.id && hit.text === p.text)
      )
    )
      throw new Error("Selection changed")
    await getSovereignHybridPolicy(model)
    check()
    const result = await fetchDittoAPIOrThrow(
      base + "/private-answer",
      z.object({ answer: z.string() }),
      {
        method: "POST",
        body: { question, passages: approved.map((p) => p.text) },
      }
    )
    check()
    return result.answer
  }
  return { read, migrate, search, ask }
}
