// Only plaintext from the unlocked personal namespace enters this index.
// Sparse second-order vectors use words that occur together in the user's
// own passages. No remote embedding calls or persisted search history.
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
const words = (s: string) =>
  new Set(
    (
      s
        .toLowerCase()
        .normalize("NFKC")
        .match(/[\p{L}\p{N}]+/gu) ?? []
    )
      .filter((t) => !stop.has(t))
      .map((t) => names.get(t) ?? t)
  )
export function rankLocal(query: string, items: Passage[]) {
  const terms = words(query)
  if (!terms.size) return []
  const freq = new Map<string, number>()
  const neighbors = new Map<string, number>()
  const docs = items.map((item) => {
    const tokens = words(item.text)
    let matches = 0
    for (const t of tokens) {
      freq.set(t, (freq.get(t) ?? 0) + 1)
      if (terms.has(t)) matches++
    }
    if (matches)
      for (const t of tokens) neighbors.set(t, (neighbors.get(t) ?? 0) + 1)
    return { item, tokens }
  })
  const ranked: { item: Passage; score: number }[] = []
  for (const { item, tokens } of docs) {
    let direct = 0,
      related = 0,
      links = 0
    for (const t of tokens) {
      const n = freq.get(t)!
      const weight = Math.log(1 + items.length / n)
      if (terms.has(t)) direct += weight
      else if (n > 1 && n < items.length / 2 && neighbors.has(t)) {
        links++
        related += (weight * neighbors.get(t)!) / n
      }
    }
    if (!direct && links < 2) continue
    const score =
      (direct + Math.min(related * 0.12, 1)) / Math.sqrt(4 + tokens.size)
    ranked.push({ item, score })
  }
  ranked.sort((a, b) => b.score - a.score)
  return ranked
    .filter((r) => r.score >= ranked[0]!.score * 0.35)
    .slice(0, 5)
    .map((r) => r.item)
}
