import { ApprovalRequired, desktopRelay } from "./pairedRecall"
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

const turnPrefix = "personal-chat:v1:"
const exchange = z
  .object({
    thread: z.string().optional(),
    question: z.string().min(1),
    answer: z.string().min(1),
  })
  .strict()
export type Exchange = z.infer<typeof exchange>
function transcript(rows: LocalMemory[], ns: string, thread: string) {
  return rows
    .filter(
      (r) => r.namespaceId === ns && !r.deleted && r.id.startsWith(turnPrefix)
    )
    .sort((a, b) => a.updatedAt - b.updatedAt || a.id.localeCompare(b.id))
    .flatMap((r) => {
      const parsed = exchange.safeParse(r.value)
      return parsed.success ? [{ id: r.id, ...parsed.data }] : []
    })
    .filter((t) => (t.thread ?? "main") === thread)
}
function boundedText(text: string) {
  // Bound the UTF-8 payload without splitting a code point.
  let bytes = 0,
    result = ""
  for (const char of text) {
    bytes += utf8(char).length
    if (bytes > 4096) break
    result += char
  }
  return result
}
const prefix = "personal-import:v1:"
const row = z
  .object({
    id: z.string().min(1),
    thread: z.string().optional(),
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

export function personalPassages(
  records: LocalMemory[],
  ns: string,
  thread = "main"
) {
  const passages: Passage[] = []
  for (const m of records) {
    if (m.namespaceId !== ns || m.deleted) continue
    if (m.id.startsWith("about-you:v1:")) {
      const f = MemoryFactSchema.parse(m.value)
      passages.push({ id: m.id, text: [f.topic, f.entity, f.value].join(" ") })
    } else if (m.id.startsWith(prefix)) {
      const v = row.parse(m.value)
      if (m.id !== prefix + v.id) throw new Error("Inconsistent record")
      if (!v.id.startsWith("fact:") && (v.thread ?? "main") !== thread) continue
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
  async function history(thread = "main") {
    return withDeviceLock(ctx.uid, async () => {
      if (!(await read())) throw new Error("Migration required")
      const rows = await sync()
      check()
      return transcript(rows, ns, thread)
    })
  }
  async function ask(
    question: string,
    thread = "main",
    approvedSearch?: string,
    active = () => true,
    onAnswer?: (answer: string) => void,
    remoteOperation?: string
  ) {
    const guard = () => {
      check()
      if (!active()) throw new Error("Paused")
    }
    guard()
    if (!question.trim() || utf8(question).length > 4096)
      throw new Error("Invalid question")
    const id = turnPrefix + (remoteOperation ?? crypto.randomUUID())
    async function acknowledge(key: string) {
      const state = await ctx.store.loadState(ctx.uid)
      guard()
      state.pendingRecallTurns = state.pendingRecallTurns?.filter(
        (x) => x !== key
      )
      await ctx.store.saveState(ctx.uid, state)
      guard()
    }
    const prepared = await withDeviceLock(ctx.uid, async () => {
      if (!(await read())) throw new Error("Migration required")
      const rows = await sync()
      guard()
      const turns = transcript(rows, ns, thread)
      // Reconcile only unacknowledged local writes or the exact signed remote
      // operation. Deliberate repeats after a successful send are new turns.
      const pending = remoteOperation
        ? [id]
        : ((await ctx.store.loadState(ctx.uid)).pendingRecallTurns ?? [])
      guard()
      const previous = turns.find(
        (t) => pending.includes(t.id) && t.question === question
      )
      if (previous) {
        if (!remoteOperation) await acknowledge(previous.id)
        onAnswer?.(previous.answer)
        return { saved: turns } as const
      }
      if (rows.some((r) => r.id === id)) throw new Error("Operation conflict")
      const history = turns.slice(-6).map(({ question, answer }) => ({
        question,
        answer: boundedText(answer),
      }))
      const query = question
      const items = personalPassages(rows, ns, thread).filter(
        (p) => utf8(p.text).length <= 1600
      )
      for (const turn of turns.slice(0, -6)) {
        for (const text of (turn.question + "\n" + turn.answer).match(
          /[\s\S]{1,400}/gu
        ) ?? [])
          items.push({ id: turn.id, text })
      }
      const lexical = rankLocal(query, items)
      if (!index) {
        const { loadEmbedder } = await import("./modelLoader")
        const embed = await loadEmbedder()
        guard()
        index = semanticIndex(embed)
      }
      const semantic = await index(query, items, ctx.current)
      guard()
      const unique = new Map<string, Passage>()
      for (let i = 0; i < 5; i++) {
        for (const hit of [lexical[i], semantic[i]])
          if (hit) unique.set(JSON.stringify([hit.id, hit.text]), hit)
      }
      return {
        request: {
          question,
          thread,
          approvedSearch,
          history,
          passages: [
            ...new Set(Array.from(unique.values(), (hit) => hit.text)),
          ].slice(0, 5),
        },
      }
    })
    guard()
    if (prepared.saved) return prepared.saved
    const request = prepared.request
    await getSovereignHybridPolicy(model)
    guard()
    const result = await fetchDittoAPIOrThrow(
      base + "/private-answer",
      z.union([
        z.object({ answer: z.string().min(1) }),
        z.object({ approval: z.object({ query: z.string().min(1) }) }),
      ]),
      { method: "POST", body: request }
    )
    guard()
    if ("approval" in result) throw new ApprovalRequired(result.approval.query)
    return withDeviceLock(ctx.uid, async () => {
      const rows = await sync()
      guard()
      const now = rows.reduce(
        (max, r) => Math.max(max, r.updatedAt + 1),
        Date.now()
      )
      if (rows.some((r) => r.id === id)) throw new Error("Operation conflict")
      if (!remoteOperation) {
        const state = await ctx.store.loadState(ctx.uid)
        guard()
        state.pendingRecallTurns = [
          ...(state.pendingRecallTurns ?? []).slice(-31),
          id,
        ]
        await ctx.store.saveState(ctx.uid, state)
        guard()
      }
      const value = { thread, question, answer: result.answer }
      await pushMemories({ ...ctx, kgId, ops: [{ id, value }], now: () => now })
      guard()
      const saved = transcript(
        await ctx.store.readMemories(ctx.uid),
        ns,
        thread
      )
      guard()
      if (!saved.some((turn) => turn.id === id))
        throw new Error("Sync unavailable")
      if (!remoteOperation) await acknowledge(id)
      onAnswer?.(result.answer)
      return saved
    })
  }
  return { read, migrate, history, ask, relay: desktopRelay(ctx, ask) }
}
