import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

/**
 * The service-worker configuration is the thing that decides whether a deploy
 * can reload someone mid-sentence, so it is pinned here rather than left to a
 * code review.
 *
 * The premise is checked too, not assumed: the first test reads
 * vite-plugin-pwa's own shipped register client and confirms that auto mode
 * really does reload the page by itself. If a future version of the plugin
 * stops doing that, this test fails and the reasoning below can be revisited
 * instead of silently becoming folklore.
 */

const readRepoFile = (relative: string): string =>
  readFileSync(resolve(import.meta.dirname, "../..", relative), "utf8")

describe("vite-plugin-pwa auto mode (the premise)", () => {
  it("reloads the page itself on activation, with no callback the app can veto", () => {
    const client = readRepoFile(
      "node_modules/vite-plugin-pwa/dist/client/build/register.js"
    )
    // In auto mode the plugin installs this listener...
    expect(client).toContain('wb.addEventListener("activated"')
    // ...and the branch it takes reloads the page.
    const autoBranch = client.slice(
      client.indexOf('wb.addEventListener("activated"'),
      client.indexOf('wb.addEventListener("installed"')
    )
    expect(autoBranch).toContain("window.location.reload()")
    // `onNeedRefresh` — the callback that drives our "Update Now / Later"
    // prompt — is reachable ONLY in the non-auto branch. This is why the
    // prompt was dead code in production while registerType was "autoUpdate".
    expect(autoBranch).not.toContain("onNeedRefresh")
  })
})

describe("Ditto PWA update configuration", () => {
  const config = readRepoFile("vite.config.ts")

  it("uses prompt mode so a routine update needs the user's consent", () => {
    expect(config).toContain('registerType: "prompt"')
    expect(config).not.toContain('registerType: "autoUpdate"')
  })

  it("leaves a new worker waiting so deferring an update stays safe", () => {
    // With skipWaiting the new worker claims the page immediately and
    // cleanupOutdatedCaches deletes the chunks the RUNNING build still needs,
    // so pressing "Later" would trade a surprise reload for a chunk error.
    expect(config).toContain("skipWaiting: false")
    expect(config).toContain("clientsClaim: false")
    expect(config).not.toContain("skipWaiting: true")
    expect(config).not.toContain("clientsClaim: true")
  })
})
