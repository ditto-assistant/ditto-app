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
    let norm = 0
    for (let i = 0; i < 256; i++) norm += vector[i]! * vector[i]!
    norm = Math.sqrt(norm)
    if (norm > 0) for (let i = 0; i < 256; i++) vector[i] = vector[i]! / norm
    return vector
  }
}
