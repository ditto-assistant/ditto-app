// @vitest-environment jsdom
import parser from "postcss-selector-parser"
import postcss from "postcss"
import { describe, expect, it } from "vitest"
import {
  bucketSelectorLists,
  bucketSelectorListsPlugin,
  specificity,
} from "./bucket-selector-lists"

const levels = (selector: string) =>
  parser()
    .astSync(selector)
    .nodes.map((node) => specificity(node)?.join())

describe("bucketSelectorLists", () => {
  it("writes a trailing list out one alternative at a time", () => {
    expect(bucketSelectorLists(".shell :is(.a, .b)")).toEqual([
      ".shell :is(.a)",
      ".shell :is(.b)",
    ])
    expect(bucketSelectorLists(".x > :where(button, .b):hover")).toEqual([
      ".x > :where(button):hover",
      ".x > :where(.b):hover",
    ])
  })

  it("still matches an element that carries the padding names", () => {
    document.body.innerHTML = `<p class="shell"><b class="weak _" id="_"></b></p>`
    const weak = document.querySelector(".weak")!
    for (const strong of ["#foo", ".foo.bar", "nav#foo.bar", "nav a"]) {
      const written = bucketSelectorLists(`.shell :is(${strong}, .weak, b)`)
      expect(written.some((selector) => weak.matches(selector))).toBe(true)
    }
  })

  it("leaves selectors that already end in a key alone", () => {
    for (const selector of [
      ":is(.a, .b) .c",
      ".c:is(.a, .b)",
      "button:is(:hover, :focus)",
      ".a:has(.b, .c)",
      ":is(.a)",
      '[data-x=":is(a, b)"]',
    ])
      expect(bucketSelectorLists(selector)).toEqual([selector])
  })

  it.each([
    ":is(.a, .b.c)",
    ":is(button, [role=button])",
    ":is(#a, p)",
    ".s :is(h1, .x h2, a)::before",
    ":is(ul li, p)",
    ":is(.a:not(.b, #c), nav a)",
    ":is(.a:is(.b, .c .d), .e):hover",
    ":is(:where(.a) b, .c)",
  ])("keeps the specificity of %s", (selector) => {
    const written = bucketSelectorLists(selector)
    expect(written.length).toBeGreaterThan(1)
    expect(new Set(written.flatMap(levels))).toEqual(new Set(levels(selector)))
  })

  it("leaves a list alone when it cannot tell how specific it is", () => {
    for (const selector of [":is(li:nth-child(2 of .a), .b)", ":is(&, .b)"])
      expect(bucketSelectorLists(selector)).toEqual([selector])
  })

  it("matches the same elements", () => {
    document.body.innerHTML = `
      <div class="s"><h1 class="a">x</h1><p class="b c"><a id="i">y</a></p>
      <ul><li><button role="button">z</button></li></ul></div><h1>out</h1>`
    for (const selector of [
      ".s :is(h1, .b.c, #i)",
      ":is(ul li, p a, [role=button])",
      ".s > :is(.a, ul):not(.b)",
      ":where(h1, li) > :is(button, .none)",
    ]) {
      const expected = [...document.querySelectorAll(selector)]
      expect(expected.length).toBeGreaterThan(0)
      expect([
        ...document.querySelectorAll(bucketSelectorLists(selector).join(",")),
      ]).toEqual(expected)
    }
  })

  it("rewrites rules inside media queries and keeps their declarations", () => {
    const css = "@media print { .s :is(.a, .b) { color: red } }"
    const { css: out } = postcss([bucketSelectorListsPlugin()]).process(css, {
      from: undefined,
    })
    expect(out).toBe("@media print { .s :is(.a), .s :is(.b) { color: red } }")
  })
})
