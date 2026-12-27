import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { compile } from "@tailwindcss/node"
import { describe, expect, it } from "vitest"

/**
 * Tailwind drops a class it does not know without an error, so a utility
 * missing from `@theme` in variables.css ships as no CSS at all. That is how
 * the loading placeholders stopped pulsing after the move to Tailwind v4.
 */
const STYLES = join(process.cwd(), "src/styles")

async function generated(classes: string[]) {
  const compiler = await compile(
    readFileSync(join(STYLES, "global.css"), "utf8"),
    { base: STYLES, onDependency: () => {} }
  )
  const css = compiler.build(classes)
  return classes.filter((name) => css.includes(`.${name} {`))
}

function animationClasses(): string[] {
  const found = new Set<string>()
  for (const file of readdirSync(join(process.cwd(), "src"), {
    recursive: true,
    encoding: "utf8",
  })) {
    if (!file.endsWith(".tsx") || file.endsWith(".test.tsx")) continue
    const source = readFileSync(join(process.cwd(), "src", file), "utf8")
    for (const [, name] of source.matchAll(
      /(?<=["'`\s:])(animate-[a-z]+(?:-[a-z]+)*)(?=["'`\s])/g
    ))
      found.add(name!)
  }
  return [...found].sort()
}

describe("theme utilities", () => {
  it("generates CSS for every animation class the app uses", async () => {
    const used = animationClasses()
    expect(used).toContain("animate-skeleton-pulse")
    expect(await generated(used)).toEqual(used)
  })

  it("generates the link color", async () => {
    expect(await generated(["text-link"])).toEqual(["text-link"])
  })
})
