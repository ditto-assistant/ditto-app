import { parseAst, type Plugin } from "vite"

/**
 * A browser keeps a script's source for as long as the page is open, at one
 * byte per character until the first one outside Latin-1 and at two bytes for
 * all of it from then on. An ellipsis or an emoji in a label doubled the 1.4 MB
 * boot file, and nearly every other file. This writes those characters as
 * escapes, which mean the same in strings, templates, patterns and names.
 */

/** Files with more than this share, such as Japanese text, would only grow. */
const MAX_WIDE_SHARE = 0.02

// eslint-disable-next-line no-control-regex -- every character past Latin-1
const WIDE = /[^\u0000-\u00ff]/g
// eslint-disable-next-line no-control-regex -- as above, after backslashes
const WIDE_WITH_SLASHES = /(\\*)([^\u0000-\u00ff])/g

type Node = { type?: string; quasi?: { quasis: { value: { raw: string } }[] } }

/** A tag such as `String.raw` can see how its text was written. */
function readsRawWideText(node: unknown): boolean {
  if (Array.isArray(node)) return node.some(readsRawWideText)
  if (!node || typeof node !== "object") return false
  const { type, quasi } = node as Node
  if (
    type === "TaggedTemplateExpression" &&
    quasi?.quasis.some(({ value }) => value.raw.search(WIDE) >= 0)
  )
    return true
  return Object.values(node).some(readsRawWideText)
}

export function toOneByteScript(code: string): string {
  const wide = code.match(WIDE)?.length ?? 0
  if (wide === 0 || wide > code.length * MAX_WIDE_SHARE) return code
  if (readsRawWideText(parseAst(code))) return code
  const escaped = code.replace(WIDE_WITH_SLASHES, (_, slashes, character) => {
    const escape = `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`
    // An odd backslash already escapes the character, and would escape ours.
    return slashes.length % 2 ? slashes.slice(1) + escape : slashes + escape
  })
  try {
    parseAst(escaped)
    return escaped
  } catch {
    return code
  }
}

export function oneByteScriptsPlugin(): Plugin {
  return {
    name: "heyditto-one-byte-scripts",
    apply: "build",
    // Not renderChunk: the minifier runs after it and writes them back.
    generateBundle: {
      order: "post",
      handler(_, bundle) {
        for (const file of Object.values(bundle))
          if (file.type === "chunk") file.code = toOneByteScript(file.code)
      },
    },
  }
}
