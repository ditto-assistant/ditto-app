import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(resolve("src/components/v2/v2.css"), "utf8")

describe("Pending thread title", () => {
  it("reserves the row's line height so swapping text for the bar cannot reflow", () => {
    expect(styles).toMatch(
      /\.v2-thread-title-pending \{[^}]*min-height: 1\.35em;/
    )
    // Sized in em, not px: the same component renders in rows with different
    // font sizes, and a fixed pixel bar would sit wrong in some of them.
    expect(styles).toMatch(
      /\.v2-thread-title-pending__bar \{[^}]*height: 0\.72em;/
    )
  })

  it("animates so the row reads as loading rather than as an empty title", () => {
    expect(styles).toMatch(
      /\.v2-thread-title-pending__bar \{[^}]*animation:[^;]*v2-thread-title-sweep/
    )
    expect(styles).toMatch(/@keyframes v2-thread-title-sweep \{/)
  })

  it("stops animating under prefers-reduced-motion but stays visible", () => {
    const reduced =
      /@media \(prefers-reduced-motion: reduce\) \{\s*\.v2-thread-title-pending__bar \{([^}]*)\}/.exec(
        styles
      )
    expect(reduced).not.toBeNull()
    expect(reduced![1]).toMatch(/animation: none;/)
    // A bar with no animation and no colour would be invisible, which reads as
    // a broken row rather than as a title that has not arrived.
    expect(reduced![1]).toMatch(/background-color: color-mix\(/)
  })

  // Regression: the bar was first tinted with `--v2-raised`, which is exactly
  // what `--v2-control-selected` resolves to, so it vanished on the selected
  // row — and a just-sent chat is always the selected row.
  it("tints the bar from the ink, never from a surface token", () => {
    const bar = /\.v2-thread-title-pending__bar \{([^}]*)\}/.exec(styles)
    expect(bar).not.toBeNull()
    expect(bar![1]).toMatch(
      /background-color: color-mix\(in oklch, var\(--v2-ink\)/
    )
    expect(bar![1]).not.toMatch(/var\(--v2-raised\)/)
    // An opacity floor multiplied the translucent tint down to invisible.
    expect(bar![1]).not.toMatch(/v2-skeleton-pulse/)
  })
})
