// MinishLab potion-base-8M. The pinned data-only package ships one F32
// tensor and its WordPiece vocabulary. Inputs never leave this process.
export function createEmbedder(data: ArrayBuffer, vocab: string) {
  const words = vocab.trimEnd().split("\n")
  if (
    data.byteLength !== 30236760 ||
    words.length !== 29528 ||
    new DataView(data).getUint32(0, true) !== 80
  )
    throw new Error("Invalid local model")
  const ids = new Map(words.map((word, i) => [word, i]))
  const weights = new Float32Array(data, 88)
  return (text: string) => {
    const vector = new Float32Array(256)
    for (const word of text
      .toLowerCase()
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .match(/[\p{L}\p{N}]+/gu) ?? []) {
      if (word.length > 64) continue
      let start = 0
      const pieces: number[] = []
      while (start < word.length) {
        let end = word.length
        while (end > start) {
          const idx = ids.get((start ? "##" : "") + word.slice(start, end))
          if (idx !== undefined) {
            pieces.push(idx)
            break
          }
          end--
        }
        if (end === start) {
          pieces.length = 0
          break
        }
        start = end
      }
      for (const id of pieces)
        for (let i = 0; i < 256; i++)
          vector[i] = vector[i]! + weights[id * 256 + i]!
    }
    const norm = Math.sqrt(dot(vector, vector))
    if (norm > 0)
      for (let i = 0; i < vector.length; i++) vector[i] = vector[i]! / norm
    return vector
  }
}
export function dot(a: Float32Array, b: Float32Array) {
  let similarity = 0
  for (let i = 0; i < a.length; i++) similarity += a[i]! * b[i]!
  return similarity
}

// Only retain derived vectors for the lifetime of an unlocked view. Bound
// the cache on mobile. Reconcile edits, deletions and rotation on every sync.
export function semanticIndex(embed: ReturnType<typeof createEmbedder>) {
  const cache = new Map<string, Float32Array>()
  return async function search(
    query: string,
    items: { id: string; text: string }[],
    current: () => boolean
  ) {
    if (!current()) throw new Error("Locked")
    if (query.length > 4096) throw new Error("Question too long")
    const q = embed(query)
    const hits: { score: number; item: { id: string; text: string } }[] = []
    const seen = new Set<string>()
    let start = performance.now()
    for (const item of items) {
      if (performance.now() - start > 12) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0))
        if (!current()) throw new Error("Locked")
        start = performance.now()
      }
      const key = item.text
      if (key.length > 1600) throw new Error("Passage too long")
      seen.add(key)
      const vector = cache.get(key) ?? embed(key)
      if (cache.size < 16384) cache.set(key, vector)
      const score = dot(q, vector)
      if (score >= 0.42) {
        hits.push({ score, item })
        hits.sort(
          (a, b) => b.score - a.score || a.item.id.localeCompare(b.item.id)
        )
        if (hits.length > 5) hits.pop()
      }
    }
    for (const key of cache.keys()) if (!seen.has(key)) cache.delete(key)
    return hits
      .filter((h) => h.score >= hits[0]!.score * 0.8)
      .map((h) => h.item)
  }
}
