import type { createEmbedder } from "./embedding"
import {
  localTerms,
  type Passage,
  rankLocal,
  type TokenizedPassage,
} from "./privateRecall"

type Embed = ReturnType<typeof createEmbedder>
/** One memory or chat turn. `version` changes whenever its text can change. */
export type RecallSource = { id: string; version: string; text: string }
type Entry = {
  version: string
  passages: (TokenizedPassage & { vector: QuantizedVector })[]
}

/** How many excerpts the model is given. */
export const LIMIT = 5
/** One long memory must not take every excerpt the model is given. */
const PER_SOURCE = 2

// Prefer a break between words; fall back to a hard cut for unbroken text.
const chunks = (text: string) =>
  (text.match(/[\s\S]{1,400}(?=\s|$)|[\s\S]{1,400}/gu) ?? []).filter((chunk) =>
    chunk.trim()
  )

type QuantizedVector = { data: Int8Array; scale: number }
/** A quarter of the Float32 size, so a large account fits on a phone. */
function quantize(vector: Float32Array): QuantizedVector {
  let peak = 0
  for (const value of vector) peak = Math.max(peak, Math.abs(value))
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

/**
 * Search state for one unlocked view, held only in memory. Each memory is
 * split, tokenized and embedded once, then reused until it changes, so a
 * question costs a scan instead of a rebuild. Locking drops the whole index.
 */
export function createRecallIndex() {
  const terms = new Map<string, number>()
  const entries = new Map<string, Entry>()
  const intern = (text: string) => {
    const ids: number[] = []
    for (const term of localTerms(text)) {
      let id = terms.get(term)
      if (id === undefined) terms.set(term, (id = terms.size))
      ids.push(id)
    }
    return Uint32Array.from(ids)
  }

  return async function search(
    query: string,
    sources: RecallSource[],
    embed: Embed,
    guard: () => void,
    limit = LIMIT
  ): Promise<Passage[]> {
    guard()
    let started = performance.now()
    // Yield to typing and scrolling, and stop at once if the view locks.
    const pace = async () => {
      if (performance.now() - started <= 12) return
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
      guard()
      started = performance.now()
    }

    const present = new Set<string>()
    const passages: Entry["passages"] = []
    for (const source of sources) {
      present.add(source.id)
      let entry = entries.get(source.id)
      if (entry?.version !== source.version) {
        entry = { version: source.version, passages: [] }
        for (const text of chunks(source.text)) {
          await pace()
          entry.passages.push({
            item: { id: source.id, text },
            terms: intern(text),
            vector: quantize(embed(text)),
          })
        }
        entries.set(source.id, entry)
      }
      for (const passage of entry.passages) passages.push(passage)
    }
    for (const id of entries.keys()) if (!present.has(id)) entries.delete(id)
    await pace()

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
