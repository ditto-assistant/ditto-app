import { ApprovalRequired, desktopRelay } from "./pairedRecall"
import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { isConnectionError } from "@/lib/errors"
import {
  getSovereignHybridPolicy,
  type SovereignTransport,
} from "@/api/sovereignMemory"
import { utf8 } from "@heyditto/sovereign-memory/bytes"
import { type LogicalOp, SyncError } from "@heyditto/sovereign-memory/dse1"
import { withDeviceLock } from "@heyditto/sovereign-memory/deviceLock"
import { signPrivateMode } from "@heyditto/sovereign-memory/deviceProof"
import {
  COPY_DETAIL_PREFIX as detailPrefix,
  emptyVaultState,
  type LocalMemory,
  type SovereignDeviceStore,
} from "@heyditto/sovereign-memory/opfsStore"
import {
  pullAndMerge,
  pushMemories,
  VaultError,
} from "@heyditto/sovereign-memory/vault"
import { createRecallIndex, LIMIT, type RecallSource } from "./recallIndex"
import { rankPassagesWithCompanionModel } from "./localRetrieval"
import { MemoryFactSchema } from "@/api/memoryFacts"

export type SovereignInferenceMode = "local" | "cloud_zdr"

/**
 * Thrown when Sovereign Inference Mode is set to `local` (Zero cloud LLM) and
 * the on-device loopback model runtime is unavailable or fails.
 * Fail-closed: NEVER silently falls back to cloud LLMs.
 */
export class LocalModelUnavailableError extends Error {
  constructor(readonly code = "sovereign_local_runtime_unavailable") {
    super("Local Sovereign model unavailable")
    this.name = "LocalModelUnavailableError"
  }
}

const turnPrefix = "personal-chat:v1:"
const exchange = z
  .object({
    thread: z.string().optional(),
    question: z.string().min(1),
    answer: z.string().min(1),
  })
  .strict()
export type Exchange = z.infer<typeof exchange>
type Turn = Exchange & { id: string }
function allTurns(rows: LocalMemory[], ns: string): Turn[] {
  return rows
    .filter(
      (r) => r.namespaceId === ns && !r.deleted && r.id.startsWith(turnPrefix)
    )
    .sort((a, b) => a.updatedAt - b.updatedAt || a.id.localeCompare(b.id))
    .flatMap((r) => {
      const parsed = exchange.safeParse(r.value)
      return parsed.success ? [{ id: r.id, ...parsed.data }] : []
    })
}
const inThread = (turns: Turn[], thread: string) =>
  turns.filter((t) => (t.thread ?? "main") === thread)
const transcript = (rows: LocalMemory[], ns: string, thread: string) =>
  inThread(allTurns(rows, ns), thread)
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
/** Raised when copies hold more than before, so each device completes its copy. */
const COPY_VERSION = 1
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
/**
 * What a copied memory has besides its text, in a record of its own: a released
 * app refuses a copied memory with a field it does not know, but skips a record
 * whose prefix it does not know.
 */
const detail = z
  .object({ id: z.string().min(1), at: z.string().min(1) })
  .strict()
const page = z.object({
  records: z.array(row),
  /** When each record is from, by id. Servers before DITTO-4625 leave it out. */
  dates: z.record(z.string(), z.string()).optional(),
  next: z.string(),
  asOf: z.string().optional(),
})
type Row = z.infer<typeof row>
/** A record to keep in the vault, with the value it must have there. */
type Copy = { id: string; value: Record<string, unknown> }
/** The records one cloud memory becomes. */
function copiesOf(r: Row, dates: Record<string, string> | undefined): Copy[] {
  const at = dates && Object.hasOwn(dates, r.id) ? dates[r.id] : undefined
  return [
    { id: prefix + r.id, value: r },
    ...(at ? [{ id: detailPrefix + r.id, value: { id: r.id, at } }] : []),
  ]
}
/** Run requests together. Wait for all, so none outlives the device lock. */
async function together<A, B>(a: Promise<A>, b: Promise<B>): Promise<[A, B]> {
  await Promise.allSettled([a, b])
  return [await a, await b]
}
function advance(seen: Set<string>, next: string) {
  if (next && seen.has(next)) throw new Error("Stalled")
  seen.add(next)
  return next
}
const errorName = (error: unknown) =>
  error instanceof Error ? error.name : "unknown"
const mode = z.object({ enabled: z.boolean() })
type Ctx = {
  uid: string
  store: SovereignDeviceStore
  transport: SovereignTransport
  current: () => boolean
}
const model = "openai/gpt-4.1-mini"
/** Rows held in memory, unsaved, while many pages are being copied. */
const MIN_BATCH_ROWS = 1024
const MAX_BATCH_ROWS = 4096
/** How many excerpts leave the device when the owner allows server ordering. */
const CANDIDATES = 20
const ordered = z.object({ order: z.array(z.number().int().nonnegative()) })

/** What recall may search in one record, or null for any other record. */
const versionOf = (m: LocalMemory) => m.updatedAt + ":" + m.deviceId
function recallSource(m: LocalMemory): RecallSource | null {
  const { id } = m
  const version = versionOf(m)
  if (id.startsWith("about-you:v1:")) {
    const f = MemoryFactSchema.parse(m.value)
    return { id, version, text: [f.topic, f.entity, f.value].join(" ") }
  }
  if (id.startsWith(prefix)) {
    const v = row.parse(m.value)
    if (id !== prefix + v.id) throw new Error("Inconsistent record")
    return {
      id,
      version,
      text: [v.title, v.description, v.prompt, v.response]
        .filter(Boolean)
        .join("\n"),
    }
  }
  if (id.startsWith(turnPrefix)) {
    const turn = exchange.safeParse(m.value)
    if (turn.success)
      return {
        id,
        version,
        text: turn.data.question + "\n" + turn.data.answer,
      }
  }
  return null
}
/** Records are replaced, never edited, so each one is checked only once. */
const checked = new WeakMap<LocalMemory, RecallSource | null>()

/**
 * Everything recall may search: saved facts, copied memories and earlier chat
 * turns, from every conversation. The turns already sent as history are left
 * out by the caller through `skip`.
 */
export function recallSources(
  records: LocalMemory[],
  ns: string,
  skip: ReadonlySet<string> = new Set()
) {
  const sources: RecallSource[] = []
  for (const m of records) {
    if (m.namespaceId !== ns || m.deleted || skip.has(m.id)) continue
    let source = checked.get(m)
    if (source === undefined) {
      source = recallSource(m)
      checked.set(m, source)
    }
    if (source) sources.push(source)
  }
  return sources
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
  /**
   * Recognize genuine network/connectivity failures so offline local-mode
   * fallback never silently masks relay HTTP, auth, validation, or vault
   * security errors.
   */
  function isRelayConnectivityError(error: unknown): boolean {
    if (error instanceof VaultError || error instanceof SyncError) return false
    if (isConnectionError(error)) return true
    if (
      error instanceof Error &&
      /\b(?:econnrefused|enotfound|eai_again|enetunreach|ehostunreach)\b/i.test(
        error.message
      )
    ) {
      return true
    }
    return false
  }
  /**
   * Local-mode sync: pull encrypted relay updates when reachable, fall back
   * to the local OPFS vault copy only on connectivity errors, and propagate
   * non-network relay, vault, or security errors.
   */
  async function syncOrReadLocal(): Promise<{
    rows: LocalMemory[]
    offline: boolean
  }> {
    check()
    let offline = false
    try {
      await pullAndMerge(ctx)
    } catch (error) {
      if (!isRelayConnectivityError(error)) {
        throw error
      }
      offline = true
    }
    const state = await ctx.store.loadState(ctx.uid)
    check()
    if (
      state.pendingRotation ||
      state.namespaces[kgId] !== ns ||
      !state.epochs[ns]
    ) {
      throw new Error("Sync unavailable")
    }
    const rows = (await ctx.store.readMemories(ctx.uid)).filter(
      (r) => r.namespaceId === ns
    )
    return { rows, offline }
  }
  // Rows are listed by id, so a row that exists throughout is never skipped.
  // Answers when the listing started, and whether the server sent dates.
  async function list(
    since: string,
    visit: (
      rows: Row[],
      dates: Record<string, string> | undefined
    ) => Promise<void>
  ) {
    let dated = true
    const cursors = new Set<string>()
    let after = ""
    let asOf: string | undefined
    do {
      check()
      const params = new URLSearchParams({ after })
      if (since) params.set("since", since)
      const data = await fetchDittoAPIOrThrow(
        base + "/private-memory-page?" + params.toString(),
        page
      )
      check()
      asOf ??= data.asOf
      after = advance(cursors, data.next)
      dated &&= data.dates !== undefined
      await visit(data.records, data.dates)
    } while (after)
    return { asOf, dated }
  }
  async function copiedAt(
    asOf: string | undefined,
    { full, dated }: { full: boolean; dated: boolean }
  ) {
    if (!asOf) return
    const state = await ctx.store.loadState(ctx.uid)
    check()
    // This device had dates, but the server sent none: it runs an earlier
    // version again. Ask for the same changes next time, to get their dates.
    if (!dated && (state.recallCopyVersion ?? 0) >= COPY_VERSION) return
    state.recallCopiedAt = asOf
    if (full && dated) state.recallCopyVersion = COPY_VERSION
    await ctx.store.saveState(ctx.uid, state)
  }
  const starting = (records: LocalMemory[], start: string) =>
    records.filter(
      (r) => r.namespaceId === ns && !r.deleted && r.id.startsWith(start)
    )
  const imported = (records: LocalMemory[]) => starting(records, prefix)
  const details = (records: LocalMemory[]) => starting(records, detailPrefix)
  const push = async (ops: LogicalOp[], records: LocalMemory[]) => {
    check()
    if (!ops.length) return
    // Sort after what this vault already holds, whatever this clock says.
    const now = records.reduce(
      (max, r) => Math.max(max, r.updatedAt + 1),
      Date.now()
    )
    await pushMemories({ ...ctx, kgId, ops, now: () => now })
  }
  /**
   * Collects rows from several pages before each push, because every push
   * seals the whole vault on this device again. As the vault grows, so do the
   * batches, and an interrupted copy repeats no more than it had saved.
   */
  const batches = (records: LocalMemory[]) => {
    let waiting: LogicalOp[] = []
    let saved = records.length
    const flush = async () => {
      const ops = waiting
      waiting = []
      await push(ops, records)
      saved += ops.length
    }
    return {
      flush,
      async add(ops: LogicalOp[]) {
        waiting.push(...ops)
        if (
          waiting.length >=
          Math.min(MAX_BATCH_ROWS, Math.max(MIN_BATCH_ROWS, saved))
        )
          await flush()
      },
    }
  }
  const canonical = (id: string, value: unknown) =>
    JSON.stringify((id.startsWith(detailPrefix) ? detail : row).parse(value))

  async function migrate(progress: (n: number) => void) {
    await withDeviceLock(ctx.uid, async () => {
      const records = await sync()
      const known = new Map(records.map((r) => [r.id, r]))
      const expected = new Map<string, string>()
      const batch = batches(records)
      let listed = 0
      const { asOf, dated } = await list("", async (rows, dates) => {
        const ops: LogicalOp[] = []
        for (const { id, value } of rows.flatMap((r) => copiesOf(r, dates))) {
          if (expected.has(id)) throw new Error("Duplicate")
          expected.set(id, canonical(id, value))
          const prev = known.get(id)
          // Only the owner removes a memory. A detail also goes when the server
          // sent none during an interrupted attempt, and then comes back.
          if (prev?.deleted && !id.startsWith(detailPrefix))
            throw new Error("Removed locally")
          if (
            !prev ||
            prev.deleted ||
            canonical(id, prev.value) !== expected.get(id)
          )
            ops.push({ id, value })
        }
        await batch.add(ops)
        listed += rows.length
        progress(listed)
      })
      const all = (from: LocalMemory[]) => [...imported(from), ...details(from)]
      await batch.flush()
      // Until the switch the cloud is the original, so a row it dropped after
      // an interrupted attempt is dropped here too.
      await push(
        all(records)
          .filter((r) => !expected.has(r.id))
          .map((r) => ({ id: r.id, value: null, deleted: true })),
        records
      )
      check()
      const verified = await replay(ctx)
      check()
      // Compare the complete set, including extra rows left by interrupted attempts.
      const restored = new Map<string, string>()
      for (const r of all(verified)) {
        const value = canonical(r.id, r.value)
        if (expected.get(r.id) !== value) throw new Error("Verification failed")
        restored.set(r.id, value)
      }
      if (restored.size !== expected.size)
        throw new Error("Verification failed")
      // Detect edits and insertions behind the cursor while encryption ran.
      // No cutover on a partial read, account switch or changed source.
      await list("", async (rows, dates) => {
        for (const { id, value } of rows.flatMap((r) => copiesOf(r, dates))) {
          if (restored.get(id) !== canonical(id, value))
            throw new Error("Cloud records changed")
          restored.delete(id)
        }
      })
      if (restored.size) throw new Error("Cloud records changed")
      await copiedAt(asOf, { full: true, dated })
      await getSovereignHybridPolicy(model)
      check()
      const device = await ctx.store.loadDevice(ctx.uid)
      if (!device) throw new Error("Not on this device")
      const body = await signPrivateMode(ctx.uid, device)
      check()
      const result = await fetchDittoAPIOrThrow(base + "/private-mode", mode, {
        method: "POST",
        body,
        expectedUserID: ctx.uid,
      })
      check()
      if (!result.enabled) throw new Error("Activation paused")
    })
    // The conversation opens next, and its first question needs every memory
    // read. Start now, while the owner is still here.
    void warmUp()
  }

  /**
   * After the switch, connected apps and tools still save to the cloud. Copy
   * what they added or changed since the last copy into the vault. Call with
   * the device lock held.
   */
  async function copyChanges(
    records: LocalMemory[],
    full: boolean,
    progress?: (n: number) => void
  ) {
    const known = new Map(records.map((r) => [r.id, r]))
    const listed = new Set<string>()
    const state = await ctx.store.loadState(ctx.uid)
    // A copy made by an earlier version has less in it. List everything once,
    // so that what is missing is added.
    const since =
      full || (state.recallCopyVersion ?? 0) < COPY_VERSION
        ? ""
        : (state.recallCopiedAt ?? "")
    let copied = 0
    const batch = batches(records)
    const { asOf, dated } = await list(since, async (rows, dates) => {
      const ops: LogicalOp[] = []
      for (const r of rows) {
        listed.add(prefix + r.id)
        // The owner removed this one from their devices. Keep it removed.
        if (known.get(prefix + r.id)?.deleted) continue
        const changed = copiesOf(r, dates).filter(({ id, value }) => {
          const prev = known.get(id)
          return (
            !prev ||
            prev.deleted ||
            canonical(id, prev.value) !== canonical(id, value)
          )
        })
        ops.push(...changed)
        if (changed.length) copied++
      }
      await batch.add(ops)
      progress?.(listed.size)
    })
    await batch.flush()
    const missing = imported(records).filter((r) => !listed.has(r.id))
    // Every listing ends with all current facts. One that is gone was replaced
    // by a newer fact, so the old one must not be recalled any more.
    const retired = missing.filter((r) => r.id.startsWith(prefix + "fact:"))
    const gone = new Set([
      ...retired.map((r) => r.id),
      ...records.filter((r) => r.deleted).map((r) => r.id),
    ])
    // An app from before details removes only the memory. Remove the rest here.
    const orphans = details(records).filter((r) =>
      gone.has(prefix + r.id.slice(detailPrefix.length))
    )
    await push(
      [...retired, ...orphans].map((r) => ({
        id: r.id,
        value: null,
        deleted: true,
      })),
      records
    )
    await copiedAt(asOf, { full: since === "", dated })
    return {
      copied,
      // A partial listing says nothing about what it leaves out. For a full
      // one, the owner decides: this may be the last copy of the memory.
      removedFromCloud:
        since === ""
          ? missing
              .filter((r) => !r.id.startsWith(prefix + "fact:"))
              .map((r) => r.id)
          : [],
    }
  }
  /** Copy everything new or changed, and report what the cloud no longer has. */
  async function refresh(progress?: (n: number) => void) {
    return withDeviceLock(ctx.uid, async () => {
      const [on, records] = await together(read(), sync())
      if (!on) throw new Error("Migration required")
      return copyChanges(records, true, progress)
    })
  }
  /** Remove copied memories from every trusted device. */
  async function forget(ids: string[]) {
    return withDeviceLock(ctx.uid, async () => {
      const records = await sync()
      const chosen = new Set(
        ids.flatMap((id) =>
          id.startsWith(prefix)
            ? [id, detailPrefix + id.slice(prefix.length)]
            : [id]
        )
      )
      await push(
        [...imported(records), ...details(records)]
          .filter((r) => chosen.has(r.id))
          .map((r) => ({ id: r.id, value: null, deleted: true })),
        records
      )
      await ctx.store.writeVectors?.(ctx.uid, null)
    })
  }
  const { search, prepare } = createRecallIndex({
    load: async () => (await ctx.store.readVectors?.(ctx.uid)) ?? null,
    // A memory may have been removed, here or in another tab, while its vector
    // was worked out. Under the lock nothing changes between check and write.
    save: (pack) =>
      withDeviceLock(ctx.uid, async () => {
        if (!ctx.store.writeVectors) return
        const current = new Map<string, string>()
        for (const m of await ctx.store.readMemories(ctx.uid))
          if (m.namespaceId === ns && !m.deleted)
            current.set(m.id, versionOf(m))
        check()
        await ctx.store.writeVectors(
          ctx.uid,
          pack((id, version) => current.get(id) === version)
        )
      }),
  })
  /** Whether this device may send excerpts to the server to be ordered. */
  async function serverOrder(allow?: boolean) {
    return withDeviceLock(ctx.uid, async () => {
      const state = await ctx.store.loadState(ctx.uid)
      check()
      if (allow !== undefined) {
        state.recallRerank = allow
        await ctx.store.saveState(ctx.uid, state)
      }
      return state.recallRerank === true
    })
  }
  /** Read or update this device's Sovereign Inference Mode (`local` vs `cloud_zdr`). */
  async function inferenceMode(next?: SovereignInferenceMode) {
    return withDeviceLock(ctx.uid, async () => {
      const state = await ctx.store.loadState(ctx.uid)
      check()
      if (next === "local" || next === "cloud_zdr") {
        state.inferenceMode = next
        await ctx.store.saveState(ctx.uid, state)
      }
      return state.inferenceMode === "local" ? "local" : "cloud_zdr"
    })
  }
  /** The best excerpts for the model. Any failure keeps this device's order. */
  async function choose(question: string, thread: string, found: string[]) {
    if (found.length <= LIMIT) return found
    try {
      const { order } = await fetchDittoAPIOrThrow(
        base + "/private-rerank",
        ordered,
        {
          method: "POST",
          body: { question, thread, passages: found },
          signal: AbortSignal.timeout(4000),
        }
      )
      const best = [...new Set(order)].flatMap((i) => found[i] ?? [])
      if (best.length) return best.slice(0, LIMIT)
    } catch (error) {
      console.warn("Sovereign Memory: server order skipped", errorName(error))
    }
    return found.slice(0, LIMIT)
  }
  /**
   * The conversation as this device has it. New cloud memories are copied
   * after it is returned, with the device lock still held, so a question asked
   * meanwhile waits for them.
   */
  function history(thread = "main") {
    return new Promise<Turn[]>((resolve, reject) => {
      withDeviceLock(ctx.uid, async () => {
        const [on, rows] = await together(read(), sync())
        if (!on) throw new Error("Migration required")
        const turns = allTurns(rows, ns)
        check()
        resolve(inThread(turns, thread))
        try {
          await copyChanges(rows, false)
          // The model is on this device once a question has been asked.
          if (turns.length) void warmUp()
        } catch (error) {
          // The conversation is still readable. The next open copies again.
          console.warn("Sovereign Memory: copy postponed", errorName(error))
        }
      }).catch(reject)
    })
  }
  /** Get the search ready while the owner reads and types. */
  async function warmUp() {
    try {
      const { loadEmbedder } = await import("./modelLoader")
      const embed = await loadEmbedder()
      check()
      const rows = await ctx.store.readMemories(ctx.uid)
      await prepare(recallSources(rows, ns), embed, check)
    } catch (error) {
      console.warn("Sovereign Memory: search not ready yet", errorName(error))
    }
  }
  /** The best passages for each query, best first, for a scheduled search. */
  async function find(queries: string[]) {
    // Before the switch, memories are still searched in the cloud.
    if (!(await read())) return []
    return withDeviceLock(ctx.uid, async () => {
      const sources = recallSources(await sync(), ns)
      const { loadEmbedder } = await import("./modelLoader")
      const embed = await loadEmbedder()
      const texts = new Set<string>()
      for (const query of queries)
        for (const hit of await search(query, sources, embed, check))
          texts.add(hit.text)
      return [...texts]
    })
  }
  /**
   * `onAnswer` gets the answer as soon as it arrives. The turn is saved when
   * the returned promise resolves, not before.
   */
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
      const initialState = await ctx.store.loadState(ctx.uid)
      guard()
      const currentMode: SovereignInferenceMode =
        initialState.inferenceMode === "local" ? "local" : "cloud_zdr"
      let rows: LocalMemory[]
      if (currentMode === "local") {
        // Local mode makes zero cloud LLM/policy calls; sync encrypted relay
        // if reachable and fall back to the local OPFS vault copy when offline,
        // without swallowing local sync-state or vault security errors.
        const synced = await syncOrReadLocal()
        rows = synced.rows
        guard()
      } else {
        const [on, syncedRows] = await together(read(), sync())
        if (!on) throw new Error("Migration required")
        guard()
        rows = syncedRows
      }
      const turns = transcript(rows, ns, thread)
      const state = await ctx.store.loadState(ctx.uid)
      guard()
      // Reconcile only unacknowledged local writes or the exact signed remote
      // operation. Deliberate repeats after a successful send are new turns.
      const pending = remoteOperation ? [id] : (state.pendingRecallTurns ?? [])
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
      const allowed = currentMode === "cloud_zdr" && state.recallRerank === true
      const { loadEmbedder } = await import("./modelLoader")
      const embed = await loadEmbedder()
      const hits = await search(
        question,
        recallSources(rows, ns, new Set(turns.slice(-6).map((t) => t.id))),
        embed,
        guard,
        allowed || currentMode === "local" ? CANDIDATES : LIMIT
      )
      return {
        mode: currentMode,
        localModelId: state.localModelId,
        allowed,
        request: {
          question,
          thread,
          approvedSearch,
          history,
          passages: hits.map((hit) => hit.text),
        },
      }
    })
    guard()
    if (prepared.saved) return prepared.saved
    const request = prepared.request

    let answerText = ""
    if (prepared.mode === "local") {
      // Zero-Cloud-LLM Sovereign Local Mode:
      // Skip getSovereignHybridPolicy(), /private-rerank, and /private-answer.
      // Fail closed if Desktop IPC or loopback local runtime is unavailable.
      const caps =
        typeof window !== "undefined"
          ? window.dittoDesktop?.capabilities
          : undefined
      if (!caps?.sovereignLocalAnswer) {
        throw new LocalModelUnavailableError("sovereign_local_desktop_required")
      }
      const ranked = await rankPassagesWithCompanionModel(
        ctx.uid,
        question,
        request.passages,
        LIMIT
      )
      guard()
      const runId = crypto.randomUUID()
      let streamedText = ""
      const unsubscribe = caps.onEvent?.((event) => {
        if (
          event.scope === "sovereign-local" &&
          event.runId === runId &&
          event.type === "delta" &&
          event.delta
        ) {
          try {
            guard()
          } catch {
            return
          }
          streamedText += event.delta
          onAnswer?.(streamedText)
        }
      })
      try {
        const localResult = await caps.sovereignLocalAnswer(ctx.uid, {
          runId,
          question,
          thread,
          approvedSearch,
          history: request.history,
          passages: ranked.passages,
          model: prepared.localModelId,
          stream: true,
        })
        guard()
        if (!localResult.ok) {
          throw new LocalModelUnavailableError(localResult.code)
        }
        if (localResult.value.approval?.query) {
          throw new ApprovalRequired(localResult.value.approval.query)
        }
        if (!localResult.value.answer) {
          throw new LocalModelUnavailableError("sovereign_local_empty_answer")
        }
        answerText = localResult.value.answer
      } finally {
        unsubscribe?.()
      }
    } else {
      await getSovereignHybridPolicy(model)
      guard()
      // Ask again right before sending: the owner may have just turned it off.
      request.passages =
        prepared.allowed && (await serverOrder())
          ? await choose(question, thread, request.passages)
          : request.passages.slice(0, LIMIT)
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
      if ("approval" in result)
        throw new ApprovalRequired(result.approval.query)
      answerText = result.answer
    }

    onAnswer?.(answerText)
    return withDeviceLock(ctx.uid, async () => {
      let rows: LocalMemory[]
      let offline = false
      if (prepared.mode === "local") {
        const synced = await syncOrReadLocal()
        rows = synced.rows
        offline = synced.offline
      } else {
        rows = await sync()
      }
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
      const value = { thread, question, answer: answerText }
      let pushed = false
      if (!offline) {
        try {
          await pushMemories({
            ...ctx,
            kgId,
            ops: [{ id, value }],
            now: () => now,
          })
          pushed = true
        } catch (error) {
          if (prepared.mode !== "local" || !isRelayConnectivityError(error)) {
            throw error
          }
          offline = true
        }
      }
      if (!pushed && prepared.mode === "local") {
        // Persist the local-mode answer in the encrypted OPFS vault even while
        // the relay is offline, and queue a namespace snapshot so the next
        // online push syncs all offline turns to other enrolled devices.
        const device = await ctx.store.loadDevice(ctx.uid)
        if (!device) throw new VaultError("not_enrolled_here")
        const existing = await ctx.store.readMemories(ctx.uid)
        guard()
        const localRow: LocalMemory = {
          id,
          namespaceId: ns,
          value,
          deleted: false,
          updatedAt: now,
          deviceId: device.deviceId,
        }
        await ctx.store.writeMemories(ctx.uid, [
          ...existing.filter((r) => !(r.namespaceId === ns && r.id === id)),
          localRow,
        ])
        guard()
        const latestState = await ctx.store.loadState(ctx.uid)
        guard()
        if (!latestState.pendingSnapshots.includes(ns)) {
          latestState.pendingSnapshots = [...latestState.pendingSnapshots, ns]
          await ctx.store.saveState(ctx.uid, latestState)
          guard()
        }
      }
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
      return saved
    })
  }
  return {
    read,
    migrate,
    refresh,
    forget,
    history,
    find,
    ask,
    serverOrder,
    inferenceMode,
    relay: desktopRelay(ctx, ask),
  }
}
