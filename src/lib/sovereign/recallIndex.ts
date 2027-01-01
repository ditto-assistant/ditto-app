import type { createEmbedder } from "./embedding"
import {
  localTerms,
  type Passage,
  rankLocal,
  type TokenizedPassage,
} from "./privateRecall"
import {
  packVectors,
  type QuantizedVector,
  type SavedEntry,
  unpackVectors,
} from "./recallVectors"
import type { Bytes } from "@heyditto/sovereign-memory/bytes"

type Embed = ReturnType<typeof createEmbedder>
/** One memory or chat turn. `version` changes whenever its text can change. */
export type RecallSource = { id: string; version: string; text: string }
/** Where vectors are kept, encrypted, between unlocks. */
export type VectorStore = {
  load: () => Promise<Bytes | null>
  /**
   * `pack` leaves out memories that are no longer current, so check them when
   * nothing can change until the write is done.
   */
  save: (
    pack: (isCurrent: (id: string, version: string) => boolean) => Bytes
  ) => Promise<void>
}
type Entry = {
  version: string
  length: number
  passages: (TokenizedPassage & { vector: QuantizedVector })[]
}

/** How many excerpts the model is given. */
export const LIMIT = 5
/** New vectors worth writing all of them to this device again. */
const WORTH_SAVING = 64
/** One long memory must not take every excerpt the model is given. */
const PER_SOURCE = 2

// Prefer a break between words; fall back to a hard cut for unbroken text.
const chunks = (text: string) =>
  (text.match(/[\s\S]{1,400}(?=\s|$)|[\s\S]{1,400}/gu) ?? []).filter((chunk) =>
    chunk.trim()
  )

/** A quarter of the Float32 size, so a large account fits on a phone. */
function quantize(vector: Float32Array): QuantizedVector {
  let peak = 0
  for (let i = 0; i < vector.length; i++)
    peak = Math.max(peak, Math.abs(vector[i]!))
  const scale = peak / 127
  const data = new Int8Array(vector.length)
  if (scale)
    for (let i = 0; i < data.length; i++)
      data[i] = Math.round(vector[i]! / scale)
  return { data, scale }
}

function similarity(query: Float32Array, { data, scale }: QuantizedVector) {
  let sum = 0
  for (let i = 0; i < data.length; i++) sum += query[i]! * data[i]!
  return sum * scale
}

const nextTask = () => new Promise<void>((resolve) => setTimeout(resolve, 0))
// Browsers hold back repeated timers by 4 ms or more, a third of the time a
// large vault takes. This lets input and painting in without that wait.
const { scheduler } = globalThis as {
  scheduler?: { yield?: () => Promise<void> }
}
const yieldNow = () => scheduler?.yield?.() ?? nextTask()

/**
 * Search state for one unlocked view, held only in memory. Each memory is
 * split, tokenized and embedded once, then reused until it changes, so a
 * question costs a scan instead of a rebuild. Locking drops the whole index.
 * With a `store`, the vectors, which take longest, are read back next time.
 */
export function createRecallIndex(store?: VectorStore) {
  const terms = new Map<string, number>()
  const entries = new Map<string, Entry>()
  /** Words the model has split before. Like `terms`, gone when this is. */
  const seen = new Map<string, number[]>()
  const intern = (text: string) => {
    const ids: number[] = []
    for (const term of localTerms(text)) {
      let id = terms.get(term)
      if (id === undefined) terms.set(term, (id = terms.size))
      ids.push(id)
    }
    return Uint32Array.from(ids)
  }

  let saved: Map<string, SavedEntry> | undefined
  /** What the store holds: source id to version. */
  let onDisk = new Map<string, string>()
  let unsaved = 0
  async function load() {
    if (saved) return saved
    saved = new Map()
    try {
      const bytes = await store?.load()
      if (bytes) saved = unpackVectors(bytes)
    } catch {
      console.warn("Sovereign Memory: saved search unreadable")
    }
    onDisk = new Map([...saved].map(([id, { version }]) => [id, version]))
    return saved
  }
  /**
   * Never awaited here: the store may need the device lock, which a question
   * holds while it waits for its turn. Failing only costs time next unlock.
   */
  async function save() {
    if (!store) return
    const before = { onDisk, unsaved }
    unsaved = 0
    onDisk = new Map([...entries].map(([id, { version }]) => [id, version]))
    const vectors = new Map(
      [...entries].map(([id, { version, length, passages }]) => [
        id,
        { version, length, vectors: passages.map((p) => p.vector) },
      ])
    )
    try {
      await store.save((isCurrent) => {
        for (const [id, { version }] of vectors)
          if (!isCurrent(id, version)) vectors.delete(id)
        return packVectors(vectors)
      })
    } catch {
      // Tried again with the next question or conversation.
      onDisk = before.onDisk
      unsaved += before.unsaved
      console.warn("Sovereign Memory: search not saved")
    }
  }

  let questions = 0
  let last: Promise<unknown> = Promise.resolve()
  /** One reader at a time, so a question reuses what `prepare` has done. */
  function inTurn<T>(work: () => Promise<T>) {
    const next = last.then(work, work)
    last = next.catch(() => {})
    return next
  }
  // Yield to typing and scrolling, and stop at once if the view locks.
  function pacer(guard: () => void) {
    guard()
    let started = performance.now()
    return async () => {
      if (performance.now() - started <= 12) return
      await (questions ? yieldNow() : nextTask())
      guard()
      started = performance.now()
    }
  }
  type Pace = ReturnType<typeof pacer>

  async function read(sources: RecallSource[], embed: Embed, pace: Pace) {
    const earlier = await load()
    const present = new Set<string>()
    const passages: Entry["passages"] = []
    for (const source of sources) {
      present.add(source.id)
      let entry = entries.get(source.id)
      if (entry?.version !== source.version) {
        const { id, version } = source
        const { length } = source.text
        const texts = chunks(source.text)
        const old = earlier.get(id)
        const vectors =
          old?.version === version &&
          old.length === length &&
          old.vectors.length === texts.length
            ? old.vectors
            : undefined
        entry = { version, length, passages: [] }
        for (const [i, text] of texts.entries()) {
          await pace()
          entry.passages.push({
            item: { id, text },
            terms: intern(text),
            vector: vectors?.[i] ?? quantize(embed(text, seen)),
          })
        }
        if (!vectors) unsaved += texts.length
        entries.set(id, entry)
      }
      for (const passage of entry.passages) passages.push(passage)
    }
    for (const id of entries.keys()) if (!present.has(id)) entries.delete(id)
    await pace()
    return passages
  }

  /** Read the memories ahead of the first question, without hurrying. */
  const prepare = (
    sources: RecallSource[],
    embed: Embed,
    guard: () => void
  ): Promise<void> =>
    inTurn(async () => {
      await read(sources, embed, pacer(guard))
      let stale = false
      for (const [id, version] of onDisk)
        if (entries.get(id)?.version !== version) stale = true
      // Vectors of a removed or replaced memory do not stay on the device.
      if (stale || unsaved >= WORTH_SAVING) void save()
    })

  async function find(
    query: string,
    sources: RecallSource[],
    embed: Embed,
    guard: () => void,
    limit: number
  ): Promise<Passage[]> {
    const pace = pacer(guard)
    const passages = await read(sources, embed, pace)
    if (unsaved >= WORTH_SAVING) void save()
    const wanted = new Set<number>()
    for (const term of localTerms(query)) wanted.add(terms.get(term) ?? -1)
    const lexical = rankLocal(wanted, passages, terms.size)
    await pace()

    const q = embed(query)
    const hits: { score: number; item: Passage }[] = []
    for (let i = 0; i < passages.length; i++) {
      if (i % 1024 === 0) await pace()
      const { item, vector } = passages[i]!
      const score = similarity(q, vector)
      if (score >= 0.42) hits.push({ score, item })
    }
    hits.sort((a, b) => b.score - a.score || a.item.id.localeCompare(b.item.id))
    const semantic = hits
      .filter((hit) => hit.score >= hits[0]!.score * 0.8)
      .map((hit) => hit.item)
    guard()
    return merge(lexical, semantic, limit)
  }

  async function search(
    query: string,
    sources: RecallSource[],
    embed: Embed,
    guard: () => void,
    limit = LIMIT
  ) {
    questions++
    try {
      return await inTurn(() => find(query, sources, embed, guard, limit))
    } finally {
      questions--
    }
  }
  return { search, prepare }
}

/** Alternate the two rankings, skipping repeats and crowded sources. */
function merge(lexical: Passage[], semantic: Passage[], limit: number) {
  const picked: Passage[] = []
  const texts = new Set<string>()
  const perSource = new Map<string, number>()
  for (let i = 0; i < Math.max(lexical.length, semantic.length); i++)
    for (const hit of [lexical[i], semantic[i]]) {
      if (!hit || texts.has(hit.text)) continue
      const used = perSource.get(hit.id) ?? 0
      if (used >= PER_SOURCE) continue
      perSource.set(hit.id, used + 1)
      texts.add(hit.text)
      picked.push(hit)
      if (picked.length === limit) return picked
    }
  return picked
}
