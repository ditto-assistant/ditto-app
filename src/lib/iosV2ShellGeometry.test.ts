import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const capacitorConfig = readFileSync(resolve("capacitor.config.ts"), "utf8")
const index = readFileSync(resolve("index.html"), "utf8")
const styles = readFileSync(resolve("src/components/v2/v2.css"), "utf8")

describe("native iOS V2 shell geometry", () => {
  it("lets CSS own the safe area instead of adding a UIKit content inset", () => {
    expect(capacitorConfig).toMatch(
      /ios:\s*\{[\s\S]*?contentInset:\s*"never",[\s\S]*?\}/
    )
    expect(index).toContain("viewport-fit=cover")
    expect(styles).toMatch(
      /\.v2-shell-header\s*\{[\s\S]*?min-height:\s*calc\(64px \+ env\(safe-area-inset-top\)\);[\s\S]*?padding:\s*env\(safe-area-inset-top\) 16px 0;/
    )
  })

  it("paints the selected V2 canvas behind the transparent iOS status bar", () => {
    expect(styles).toMatch(
      /\.v2-product-shell\s*\{[\s\S]*?position:\s*fixed;[\s\S]*?inset:\s*0;[\s\S]*?background:\s*var\(--v2-canvas\);/
    )
  })

  it("does not stop the Chats directory above the command drawer", () => {
    expect(styles).toMatch(
      /@media \(max-width: 1023px\) \{[\s\S]*?\.v2-product-shell \.v2-home-surface \{[\s\S]*?padding-block-start:\s*0;[\s\S]*?padding-block-end:\s*0;/
    )
  })
})
