import { strict as assert } from "node:assert"
import { readFileSync } from "node:fs"
import test from "node:test"

/**
 * DITTO-2242: a tab still on the previous build asks for a content-hashed chunk
 * the deploy deleted. When the SPA rewrite caught `/assets/**`, Hosting answered
 * 200 text/html (index.html), the module import failed on its MIME type, and
 * the app went blank. A missing asset must be a plain 404 so the import rejects
 * cleanly and the client's stale-chunk recovery reloads into the new build.
 *
 * Superstatic (the Hosting emulator) matches `source` with minimatch, where a
 * leading `!` negates the whole pattern.
 */
interface HostingRule {
  source?: string
  regex?: string
  destination?: string
}

const configs = ["firebase.json", "firebase.v2.json"].map((file) => ({
  file,
  hosting: JSON.parse(
    readFileSync(new URL(`../../${file}`, import.meta.url), "utf8")
  ).hosting as { rewrites?: HostingRule[] },
}))

for (const { file, hosting } of configs) {
  test(`${file}: the SPA fallback never answers for /assets/**`, () => {
    const rewrites = hosting.rewrites ?? []
    const spa = rewrites.filter((rule) => rule.destination === "/index.html")
    assert.equal(spa.length, 1, "exactly one SPA rewrite")
    assert.equal(spa[0].source, "!/assets/**")
    for (const rule of rewrites) {
      assert.notEqual(
        rule.source,
        "**",
        "a catch-all rewrite would match /assets"
      )
      assert.equal(
        rule.regex,
        undefined,
        "regex rewrites need their own review"
      )
    }
  })
}
