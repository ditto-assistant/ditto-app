import { expect, it, vi } from "vitest"
import { type Bytes, utf8 } from "@heyditto/sovereign-memory/bytes"
import {
  createRecallIndex,
  type RecallSource,
  type VectorStore,
} from "./recallIndex"
import { packVectors, unpackVectors } from "./recallVectors"

const guard = () => {}
const rows = (count: number, version = "1"): RecallSource[] =>
  Array.from({ length: count }, (_, i) => ({
    id: "m" + i,
    version,
    text: `memory number ${i}`,
  }))
const embedder = () =>
  vi.fn((text: string) => {
    const vector = new Float32Array(256)
    vector[text.length % 256] = 1
    return vector
  })
function store(initial: Bytes | null = null) {
  const disk = { bytes: initial, saves: 0 }
  return {
    disk,
    load: async () => disk.bytes,
    save: async (pack: Parameters<VectorStore["save"]>[0]) => {
      disk.bytes = pack(() => true)
      disk.saves++
    },
  }
}

it("returns the same vectors, whatever the header's length", () => {
  for (const id of ["a", "ab", "abc", "é"]) {
    const vectors = [1, 2].map((n) => ({
      data: new Int8Array(256).fill(n - 3),
      scale: n / 8,
    }))
    const entry = { version: "1", length: 9, vectors }
    expect(unpackVectors(packVectors(new Map([[id, entry]])))).toEqual(
      new Map([[id, entry]])
    )
  }
})

it("ignores vectors from another model or layout", () => {
  const header = utf8('{"format":"older","rows":[["a","1",3,1]]} ')
  const bytes = new Uint8Array(4 + header.length)
  new DataView(bytes.buffer).setUint32(0, header.length, true)
  bytes.set(header, 4)
  expect(unpackVectors(bytes).size).toBe(0)
})

it("reads vectors back after an unlock and works out only what changed", async () => {
  const kept = store()
  const embed = embedder()
  await createRecallIndex(kept).prepare(rows(100), embed, guard)
  expect(embed).toHaveBeenCalledTimes(100)
  expect(kept.disk.saves).toBe(1)

  embed.mockClear()
  const later = createRecallIndex(kept)
  const edited = [...rows(99), { id: "m99", version: "2", text: "edited" }]
  const [hit] = await later.search("edited", edited, embed, guard)
  expect(hit).toEqual({ id: "m99", text: "edited" })
  // The edited memory and the question.
  expect(embed).toHaveBeenCalledTimes(2)
  expect(kept.disk.saves).toBe(1)
})

it("removes the vectors of a deleted or replaced memory", async () => {
  const kept = store()
  await createRecallIndex(kept).prepare(rows(100), embedder(), guard)
  await createRecallIndex(kept).prepare(rows(99), embedder(), guard)
  expect(unpackVectors(kept.disk.bytes!).has("m99")).toBe(false)
  await createRecallIndex(kept).prepare(rows(99), embedder(), guard)
  expect(kept.disk.saves).toBe(2)
})

it("saves again after a failed save", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {})
  const kept = store()
  const save = vi
    .fn(kept.save)
    .mockImplementationOnce(() => Promise.reject(new Error("full")))
  const { prepare } = createRecallIndex({ ...kept, save })
  await prepare(rows(100), embedder(), guard)
  expect(kept.disk.bytes).toBeNull()
  await prepare(rows(100), embedder(), guard)
  expect(unpackVectors(kept.disk.bytes!).size).toBe(100)
  await prepare(rows(100), embedder(), guard)
  expect(save).toHaveBeenCalledTimes(2)
})

it("still searches when the store fails, and never waits for it to save", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {})
  const { search } = createRecallIndex({
    load: async () => {
      throw new Error("unreadable")
    },
    save: () => new Promise(() => {}),
  })
  const [hit] = await search("number 7", rows(100), embedder(), guard)
  expect(hit?.id).toBe("m7")
})
