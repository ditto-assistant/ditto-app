import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(resolve("src/components/v2/v2.css"), "utf8")

describe("V2 composer theme styles", () => {
  it("keeps ready and queued dark-mode send actions on the inverted action pair", () => {
    expect(styles).toMatch(
      /html\.dark\s+\.v2-product-shell\s+\.composer-form-body\s+\.v2-composer-send-slot:is\([\s\S]*?data-composer-mode="ready"[\s\S]*?data-composer-mode="queue"[\s\S]*?\)\s+button\s*\{[\s\S]*?background: var\(--v2-action\) !important;[\s\S]*?color: var\(--v2-action-ink\) !important;[\s\S]*?opacity: 1 !important;/
    )
  })

  it("keeps the empty dark-mode send action inverted but visibly disabled", () => {
    expect(styles).toMatch(
      /html\.dark\s+\.v2-product-shell\s+\.composer-form-body\s+\.v2-composer-send-slot\[data-composer-mode="idle"\]\s+button\s*\{[\s\S]*?background: var\(--v2-action\) !important;[\s\S]*?color: var\(--v2-action-ink\) !important;[\s\S]*?opacity: 0\.58 !important;/
    )
  })
})
