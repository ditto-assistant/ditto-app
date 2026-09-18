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
    // A bar with no animation AND no opacity would be invisible, which reads
    // as a broken row rather than a title that has not arrived.
    expect(reduced![1]).toMatch(/opacity: 0\.55;/)
  })
})
