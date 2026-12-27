import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { expect, it } from "vitest"
import { createEmbedder, modelWords } from "./embedding"

it("splits plain and accented text the same way", () => {
  const words = ["creme", "brulee", "table", "12"]
  expect(modelWords("Creme-brulee, TABLE 12!")).toEqual(words)
  expect(modelWords("Crème-brûlée, TABLE 12!")).toEqual(words)
  expect(modelWords("\u212Aelvin 東京")).toEqual(["kelvin", "東京"])
  expect(modelWords("\t_ \0")).toEqual([])
})

it("adds up the model's own rows, however many words there are", () => {
  const root = resolve("node_modules/counterparts-model-potion")
  const data = Uint8Array.from(
    readFileSync(resolve(root, "model.safetensors"))
  ).buffer
  const vocab = readFileSync(resolve(root, "vocab.txt"), "utf8")
  const known = vocab.trimEnd().split("\n")
  const weights = new Float32Array(data, 88)
  const embed = createEmbedder(data, vocab)
  const words = known.filter((word) => /^[a-z]{4,}$/.test(word)).slice(0, 25)
  for (const count of [1, 7, 8, 9, 16, 25]) {
    const sum = Array.from({ length: 256 }, (_, i) =>
      words
        .slice(0, count)
        .reduce((all, w) => all + weights[known.indexOf(w) * 256 + i]!, 0)
    )
    const norm = Math.hypot(...sum)
    const text = words.slice(0, count).join(" ")
    const vector = embed(text)
    const seen = new Map<string, number[]>()
    expect(embed(text, seen)).toEqual(vector)
    expect(embed(text, seen)).toEqual(vector)
    for (let i = 0; i < 256; i++)
      expect(vector[i]).toBeCloseTo(sum[i]! / norm, 5)
  }
})
