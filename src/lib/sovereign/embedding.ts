import { plainWords } from "./plainWords"

/** Lowercase words without accents. */
export const modelWords = (text: string): string[] =>
  plainWords(text) ??
  text
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .match(/[\p{L}\p{N}]+/gu) ??
  []

const SIZE = 256
/** Adds rows of `weights`. Eight at once takes half as long as one by one. */
function addRows(sum: Float32Array, weights: Float32Array, rows: number[]) {
  let n = 0
  for (; n + 8 <= rows.length; n += 8) {
    const a = rows[n]! * SIZE
    const b = rows[n + 1]! * SIZE
    const c = rows[n + 2]! * SIZE
    const d = rows[n + 3]! * SIZE
    const e = rows[n + 4]! * SIZE
    const f = rows[n + 5]! * SIZE
    const g = rows[n + 6]! * SIZE
    const h = rows[n + 7]! * SIZE
    for (let i = 0; i < SIZE; i++)
      sum[i] =
        sum[i]! +
        weights[a + i]! +
        weights[b + i]! +
        weights[c + i]! +
        weights[d + i]! +
        weights[e + i]! +
        weights[f + i]! +
        weights[g + i]! +
        weights[h + i]!
  }
  for (; n < rows.length; n++) {
    const a = rows[n]! * SIZE
    for (let i = 0; i < SIZE; i++) sum[i] = sum[i]! + weights[a + i]!
  }
}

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
  /** The model's rows for a word, or none if a part of it is unknown. */
  function split(word: string) {
    const pieces: number[] = []
    if (word.length > 64) return pieces
    let start = 0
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
      if (end === start) return []
      start = end
    }
    return pieces
  }
  /**
   * `seen` saves splitting a word again. It holds words of the text, so it
   * belongs to the caller: this embedder outlives the unlocked view.
   */
  return (text: string, seen?: Map<string, number[]>) => {
    const vector = new Float32Array(256)
    const rows: number[] = []
    for (const word of modelWords(text)) {
      let pieces = seen?.get(word)
      if (!pieces) {
        pieces = split(word)
        seen?.set(word, pieces)
      }
      for (const id of pieces) rows.push(id)
    }
    addRows(vector, weights, rows)
    let norm = 0
    for (let i = 0; i < 256; i++) norm += vector[i]! * vector[i]!
    norm = Math.sqrt(norm)
    if (norm > 0) for (let i = 0; i < 256; i++) vector[i] = vector[i]! / norm
    return vector
  }
}
