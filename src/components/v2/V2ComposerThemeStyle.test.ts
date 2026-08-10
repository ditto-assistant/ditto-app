import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(resolve("src/components/v2/v2.css"), "utf8")

describe("V2 composer theme styles", () => {
  it("restores the flat dark action treatment for ready and queued sends", () => {
    const block = styles.match(
      /html\.dark\s+\.v2-product-shell\s+\.composer-form-body\s+\.v2-composer-send-slot:is\([\s\S]*?data-composer-mode="ready"[\s\S]*?data-composer-mode="queue"[\s\S]*?\)\s+button\s*\{([^}]*)\}/
    )?.[1]

    expect(block).toContain("border: 0 !important;")
    expect(block).toContain("var(--v2-action) 82%")
    expect(block).toContain("var(--v2-raised)")
    expect(block).toContain("color: var(--v2-action-ink) !important;")
    expect(block).toContain("opacity: 1 !important;")
    expect(block).toContain("box-shadow: none !important;")
  })

  it("keeps idle dark and quiet instead of styling it as an action", () => {
    const block = styles.match(
      /html\.dark\s+\.v2-product-shell\s+\.composer-form-body\s+\.v2-composer-send-slot\[data-composer-mode="idle"\]\s+button\s*\{([^}]*)\}/
    )?.[1]

    expect(block).toContain("border: 0 !important;")
    expect(block).toContain("var(--v2-raised) 68%")
    expect(block).toContain("transparent")
    expect(block).toContain("color: var(--v2-muted) !important;")
    expect(block).toContain("opacity: 1 !important;")
    expect(block).toContain("box-shadow: none !important;")
    expect(block).not.toContain("var(--v2-action)")
  })

  it("preserves the destructive stop action after the dark material rules", () => {
    const block = styles.match(
      /html\.dark\s+\.v2-product-shell\s+\.composer-form-body\s+\.v2-composer-send-slot\[data-composer-mode="stop"\]\s+button\s*\{([^}]*)\}/
    )?.[1]

    expect(block).toContain("border: 0 !important;")
    expect(block).toContain("background: var(--v2-danger) !important;")
    expect(block).toContain("color: var(--v2-surface) !important;")
    expect(block).toContain("opacity: 1 !important;")
    expect(block).toContain("box-shadow: none !important;")
  })
})
