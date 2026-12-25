import { readdirSync, readFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { describe, expect, it } from "vitest"
import { markStudioShell } from "./studioShellMark"

const marked = () => "studioShell" in document.documentElement.dataset

describe("markStudioShell", () => {
  it("stays until the last shell is gone", () => {
    const first = markStudioShell()
    const second = markStudioShell()
    first()
    first()
    expect(marked()).toBe(true)
    second()
    expect(marked()).toBe(false)
  })
})

it("keeps :has() off html, body and .product-shell in every stylesheet", () => {
  const root = resolve("src")
  const found = readdirSync(root, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".css"))
    .flatMap((file) =>
      (
        readFileSync(join(root, file), "utf8")
          .replace(/\/\*[\s\S]*?\*\//g, "")
          .match(
            /(?<![\w-])(?:html|body|:root|\.product-shell|\.studio-shell)(?:[.[:](?!has\()[\w-]+(?:\([^)]*\))?[^\s>+~,{]*?)?(?::not\()?:has\(/g
          ) ?? []
      ).map((selector) => `${file}: ${selector}`)
    )
  expect(found).toEqual([])
})
