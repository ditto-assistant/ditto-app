import { readFile } from "node:fs/promises"
import { basename, extname } from "node:path"
import type { Plugin } from "vite"

/** Cloudflare Pages refuses to publish a file over 25 MiB. */
export const MAX_PART_BYTES = 16 * 1024 * 1024

export function splitBytes(bytes: Uint8Array, size = MAX_PART_BYTES) {
  const parts: Uint8Array[] = []
  for (let at = 0; at < bytes.length; at += size)
    parts.push(bytes.subarray(at, at + size))
  return parts
}

const QUERY = "?parts"

/**
 * `import urls from "./big.bin?parts"` gives the ordered URLs of a file that is
 * too large to publish whole. Joining their bytes gives the original. The dev
 * server has no size limit, so there it is one URL for the whole file.
 */
export function splitLargeAssetPlugin(): Plugin {
  let serve = false
  return {
    name: "ditto-split-large-asset",
    enforce: "pre",
    configResolved(config) {
      serve = config.command === "serve"
    },
    async resolveId(source, importer) {
      if (!source.endsWith(QUERY)) return
      const file = await this.resolve(source.slice(0, -QUERY.length), importer)
      return file && `${file.id}${QUERY}`
    },
    async load(id) {
      if (!id.endsWith(QUERY)) return
      const file = id.slice(0, -QUERY.length)
      if (serve)
        return `import url from ${JSON.stringify(`${file}?url`)}\nexport default [url]`
      const extension = extname(file)
      const name = basename(file, extension)
      const urls = splitBytes(await readFile(file)).map((source, index) => {
        const ref = this.emitFile({
          type: "asset",
          name: `${name}-${index}${extension}`,
          source,
        })
        return `import.meta.ROLLUP_FILE_URL_${ref}`
      })
      return `export default [${urls.join(", ")}]`
    },
  }
}
