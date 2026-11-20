/**
 * DITTO-3034: gzip sizes of a production build, split into the initial load
 * (index.html's module script and modulepreloads, plus their static imports)
 * and lazy chunks, with the chunks that carry each markdown library named.
 *
 *   bun scripts/bench/markdown-bundle-size.ts <build dir> [label]
 */
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { gzipSync } from "node:zlib"

const dir = process.argv[2] ?? "build"
const label = process.argv[3] ?? dir
const assets = join(dir, "assets")
const html = readFileSync(join(dir, "index.html"), "utf8")

const gz = (file: string) => gzipSync(readFileSync(file), { level: 9 }).length
const js = readdirSync(assets).filter((name) => name.endsWith(".js"))

// The initial graph: entry + modulepreloads, then every static import of
// those chunks, transitively.
const referenced = [
  ...html.matchAll(/(?:src|href)="\/?assets\/([^"]+\.js)"/g),
].map((match) => match[1])
const initial = new Set<string>()
const queue = [...referenced]
while (queue.length > 0) {
  const name = queue.pop()!
  if (initial.has(name) || !js.includes(name)) continue
  initial.add(name)
  const source = readFileSync(join(assets, name), "utf8")
  for (const match of source.matchAll(
    /(?:^|[;\n}])\s*import\s*(?:[\w${},\s*]+from\s*)?["']\.\/([^"']+\.js)["']/g
  ))
    queue.push(match[1])
}

const markers: Record<string, RegExp> = {
  words: /AGFzbQEAAAAB|@pierre\/words|data-markdown-incomplete/,
  marked:
    /marked\(\): input parameter|Please report this to https:\/\/github\.com\/markedjs/,
  dompurify: /DOMPurify|ALLOWED_TAGS/,
  katex: /KaTeX parse error|katex-display/,
}

const chunks = js.map((name) => {
  const file = join(assets, name)
  const source = readFileSync(file, "utf8")
  return {
    name,
    initial: initial.has(name),
    raw: source.length,
    gzip: gz(file),
    contains: Object.entries(markers)
      .filter(([, pattern]) => pattern.test(source))
      .map(([library]) => library),
  }
})

const total = (list: typeof chunks) => ({
  files: list.length,
  rawKB: Number((list.reduce((a, c) => a + c.raw, 0) / 1024).toFixed(1)),
  gzipKB: Number((list.reduce((a, c) => a + c.gzip, 0) / 1024).toFixed(1)),
})
const css = readdirSync(assets).filter((name) => name.endsWith(".css"))

console.log(
  JSON.stringify(
    {
      label,
      initialJs: total(chunks.filter((c) => c.initial)),
      lazyJs: total(chunks.filter((c) => !c.initial)),
      allJs: total(chunks),
      css: {
        files: css.length,
        gzipKB: Number(
          (
            css.reduce((a, name) => a + gz(join(assets, name)), 0) / 1024
          ).toFixed(1)
        ),
      },
      markdownChunks: chunks
        .filter((c) => c.contains.length > 0)
        .map((c) => ({
          name: c.name,
          initial: c.initial,
          rawKB: Number((c.raw / 1024).toFixed(1)),
          gzipKB: Number((c.gzip / 1024).toFixed(1)),
          contains: c.contains,
        })),
    },
    null,
    2
  )
)
