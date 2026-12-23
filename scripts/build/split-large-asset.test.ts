import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { build } from "vite"
import { expect, it } from "vitest"
import {
  MAX_PART_BYTES,
  splitBytes,
  splitLargeAssetPlugin,
} from "./split-large-asset"

it("publishes a large file as ordered parts that join to the original", async () => {
  const root = await mkdtemp(join(tmpdir(), "split-asset-"))
  try {
    const original = new Uint8Array(MAX_PART_BYTES + 5).map((_, i) => i % 251)
    await writeFile(join(root, "big.bin"), original)
    await writeFile(
      join(root, "entry.js"),
      `import urls from "./big.bin?parts"\nglobalThis.urls = urls`
    )
    const result = await build({
      root,
      configFile: false,
      logLevel: "silent",
      plugins: [splitLargeAssetPlugin()],
      build: { write: false, rollupOptions: { input: join(root, "entry.js") } },
    })
    if (Array.isArray(result) || !("output" in result))
      throw new Error("unexpected build result")
    const parts = result.output.filter((file) =>
      /big-\d-.*\.bin$/.test(file.fileName)
    )
    expect(parts).toHaveLength(2)
    const code = result.output.find((file) => file.type === "chunk")!.code
    const ordered = parts.sort((a, b) =>
      code.indexOf(a.fileName.split("/").pop()!) <
      code.indexOf(b.fileName.split("/").pop()!)
        ? -1
        : 1
    )
    const joined = Buffer.concat(
      ordered.map((file) =>
        Buffer.from((file as { source: Uint8Array }).source)
      )
    )
    expect(joined.equals(Buffer.from(original))).toBe(true)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it("keeps every part under the limit and loses no bytes", () => {
  expect(splitBytes(new Uint8Array(10), 4).map((p) => p.length)).toEqual([
    4, 4, 2,
  ])
  expect(splitBytes(new Uint8Array(8), 4)).toHaveLength(2)
})
