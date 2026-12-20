import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { flush } from "solid-js"
import { describe, expect, it } from "vitest"
import { floatingChatYielded, yieldFloatingChat } from "./floatingChatYield"

describe("floating chat yield (FB-152)", () => {
  it("steps the mini chat aside until every artifact chat gives it back", () => {
    expect(floatingChatYielded()).toBe(false)
    const first = yieldFloatingChat()
    const second = yieldFloatingChat()
    flush()
    expect(floatingChatYielded()).toBe(true)
    first()
    first()
    flush()
    expect(floatingChatYielded()).toBe(true)
    second()
    flush()
    expect(floatingChatYielded()).toBe(false)
  })

  it("hides the floating window without unmounting the conversation", () => {
    const css = readFileSync(
      resolve("src/components/shell/StudioShell.css"),
      "utf8"
    )
    const rule = css.match(
      /\.shell-stage\[data-floating\]\[data-chat-yielded\]\s*>\s*main#main-content\s*\{([^}]*)\}/
    )?.[1]
    expect(rule).toBeDefined()
    expect(rule).toMatch(/visibility:\s*hidden/)
    expect(rule).toMatch(/opacity:\s*0/)
    expect(rule).toMatch(/pointer-events:\s*none/)
    expect(rule).not.toMatch(/display:\s*none/)

    const shell = readFileSync(
      resolve("src/components/shell/Shell.tsx"),
      "utf8"
    )
    expect(shell).toMatch(/data-chat-yielded=\{chatYielded\(\)/)
    expect(shell).toMatch(/inert=\{chatYielded\(\) \? true : undefined\}/)

    const preview = readFileSync(
      resolve("src/components/files/FilePreview.tsx"),
      "utf8"
    )
    expect(preview).toMatch(
      /createEffect\(assistantOpen, \(open\) => \{\s*if \(open\) return yieldFloatingChat\(\)/
    )
  })
})
