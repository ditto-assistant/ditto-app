import { plainWords } from "./plainWords"

// Only plaintext from the unlocked personal namespace is ranked here.
// Sparse second-order vectors use words that occur together in the user's
// own passages. No remote embedding calls or persisted search history. This
// file is public: Ditto's trained ranker stays on the server and is not here.
export type Passage = { id: string; text: string }
const stop = new Set(
  "the a an of in to for is on and my we that you me what where when do did how have this was with from about".split(
    " "
  )
)
const concepts = [
  "airfare flight flights airplane flying flew",
  "home hometown residence reside live lives living address",
  "birthday born birthdate",
  "dog dogs canine puppy",
  "job work employer workplace company",
  "doctor physician medical",
  "car automobile vehicle",
  "meeting appointment schedule calendar",
  "trip vacation holiday travel",
  "bought purchase purchased buy",
]
const names = new Map(
  concepts.flatMap((c) =>
    c.split(" ").map((t) => [t, c.split(" ")[0]!] as const)
  )
)
/** The distinct search terms of a text, with common synonyms folded together. */
export const localTerms = (s: string) =>
  new Set(
    (
      plainWords(s) ??
      s
        .toLowerCase()
        .normalize("NFKC")
        .match(/[\p{L}\p{N}]+/gu) ??
      []
    )
      .filter((t) => !stop.has(t))
      .map((t) => names.get(t) ?? t)
  )
/** `terms` holds each distinct term once, as an id below `termCount`. */
export type TokenizedPassage = { item: Passage; terms: Uint32Array }
export function rankLocal(
  wanted: ReadonlySet<number>,
  docs: readonly TokenizedPassage[],
  termCount: number
) {
  if (!wanted.size) return []
  const freq = new Uint32Array(termCount)
  const neighbors = new Uint32Array(termCount)
  const queried = new Uint8Array(termCount)
  for (const id of wanted) if (id >= 0) queried[id] = 1
  for (const { terms } of docs) {
    let matches = false
    for (const t of terms) {
      freq[t]!++
      if (queried[t]) matches = true
    }
    if (matches) for (const t of terms) neighbors[t]!++
  }
  const ranked: { item: Passage; score: number }[] = []
  for (const { item, terms } of docs) {
    let direct = 0,
      related = 0,
      links = 0
    for (const t of terms) {
      const near = neighbors[t]!
      if (!near) continue
      const n = freq[t]!
      const weight = Math.log(1 + docs.length / n)
      if (queried[t]) direct += weight
      else if (n > 1 && n < docs.length / 2) {
        links++
        related += (weight * near) / n
      }
    }
    if (!direct && links < 2) continue
    const score =
      (direct + Math.min(related * 0.12, 1)) / Math.sqrt(4 + terms.length)
    ranked.push({ item, score })
  }
  ranked.sort((a, b) => b.score - a.score)
  return ranked
    .filter((r) => r.score >= ranked[0]!.score * 0.35)
    .map((r) => r.item)
}
