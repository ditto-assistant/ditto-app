// Run against the desktop-shaped simulator build. No login or backend.
import assert from "node:assert/strict"
import { chromium } from "playwright"
import { preview } from "vite"

const server = await preview({
  configFile: false,
  build: { outDir: "build" },
  preview: { host: "127.0.0.1", port: 0 },
})
const origin = "http://127.0.0.1:" + server.httpServer.address().port
let browser
try {
  browser = await chromium.launch()
  for (let i = 0; i < 6; i++) {
    // Alternate the original browser baseline and the desktop picker. A
    // desktop-shaped bundle alone still takes the browser keyboard path.
    const desktop = i % 2 === 1
    const page = await browser.newPage({
      serviceWorkers: "block",
      viewport: { width: 1320, height: 850 },
    })
    await page.route("**/*", (r) =>
      new URL(r.request().url()).origin === origin ? r.continue() : r.abort()
    )
    await page.addInitScript((desktop) => {
      if (desktop) {
        window.dittoDesktop = {
          platform: "electron",
          onCommand: () => () => {},
        }
        sessionStorage.setItem(
          "ditto-simulator-flags",
          JSON.stringify({ agent_mentions: true })
        )
      }
      const agentName = "Main Ditto"
      const metrics = (window.desktopProbe = {})
      document.addEventListener(
        "keydown",
        (event) => {
          if (event.key === "@") metrics.at = event.timeStamp
        },
        true
      )
      // Measure a presented, selectable label. The loading skeleton and
      // listbox mount do not tell us when a result becomes usable.
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (entry.identifier !== "mention-label" || !entry.renderTime)
            continue
          const label = entry.element
          const rect = entry.intersectionRect
          if (!label?.isConnected || !rect.width || !rect.height) continue
          if (desktop && label.textContent.trim() !== agentName) continue
          const hit = document.elementFromPoint(
            rect.x + rect.width / 2,
            rect.y + rect.height / 2
          )
          if (label.contains(hit)) metrics.presented ??= entry.renderTime
        }
      }).observe({ type: "element", buffered: true })
      new MutationObserver(() => {
        if (
          !metrics.editor &&
          document.querySelector('[data-testid="chat-composer-textarea"]') &&
          document.querySelector(".bot-primary__card")
        ) {
          metrics.editor = performance.now()
          metrics.scripts = performance
            .getEntriesByType("resource")
            .filter((entry) => entry.name.endsWith(".js")).length
        }
        if (!metrics.at) return
        const choices = [
          ...document.querySelectorAll('[id^="composer-mention-option-"]'),
        ]
        if (!metrics.presented) {
          for (const option of choices) {
            if (option.getAttribute("aria-disabled") === "true") continue
            const label = option.querySelector("span.font-medium")
            const name = label?.textContent.trim()
            if (!name || (desktop && name !== agentName)) continue
            metrics.first ??= performance.now()
            if (!label.hasAttribute("elementtiming"))
              label.setAttribute("elementtiming", "mention-label")
          }
        }
        if (choices.some((e) => e.textContent.includes("notes/ditto-app/")))
          metrics.file ??= performance.now()
      }).observe(document, { childList: true, subtree: true })
    }, desktop)
    await page.goto(origin + "/?simWire=1&simLatency=180")
    await page.waitForFunction(
      () => window.__dittoSimulator && window.desktopProbe.editor
    )
    await page.evaluate(() => window.__dittoSimulator.openNewChat())
    const editor = page.getByTestId("chat-composer-textarea")
    await editor.click()
    await page.keyboard.type("@")
    await page.waitForFunction(() => window.desktopProbe.presented, null, {
      timeout: 5000,
    })
    assert.equal(
      await page.evaluate(
        () => document.documentElement.dataset.interfaceInput
      ),
      "pointer",
      "typing @ after a click must not restyle the shell for keyboard navigation"
    )
    assert.equal(
      await editor.innerText().then((s) => s.trim()),
      "@",
      "expected exactly one mention trigger"
    )
    await page.keyboard.type("ditto-ap", { delay: 38 })
    await page
      .locator('[id^="composer-mention-option-"]')
      .filter({ hasText: "notes/ditto-app/" })
      .first()
      .waitFor({ timeout: 5000 })
    await page.waitForFunction(
      () =>
        window.__dittoSimRequests.some(
          (r) =>
            new URL(r.path, location.origin).searchParams.get("q") ===
            "ditto-ap"
        ),
      null,
      { timeout: 5000 }
    )
    const sample = await page.evaluate(() => {
      const m = window.desktopProbe
      const searches = window.__dittoSimRequests
        .map((r) => new URL(r.path, location.origin))
        .filter(
          (u) =>
            u.pathname.endsWith("/artifacts/mentions") &&
            u.searchParams.get("q")
        )
      return {
        shellDomMs: Math.round(m.editor),
        scripts: m.scripts,
        firstOptionPaintMs: Math.round(m.presented - m.at),
        firstOptionDomMs: Math.round(m.first - m.at),
        firstMatchingFileFromAtMs: Math.round(m.file - m.at),
        searches: searches.length,
        finalTerm: searches.at(-1)?.searchParams.get("q"),
      }
    })
    console.log(
      JSON.stringify({
        path: desktop ? "desktop-agent" : "browser",
        ...sample,
        under100: sample.firstOptionPaintMs < 100,
      })
    )
    assert.ok(
      sample.firstOptionPaintMs > 0 && sample.firstOptionPaintMs < 250,
      "mention label paint exceeded the offline budget"
    )
    assert.equal(sample.finalTerm, "ditto-ap")
    assert.ok(
      sample.searches <= 3,
      "unexpected per-keystroke file search burst"
    )
    assert.ok(
      sample.firstOptionDomMs >= 0 && sample.firstMatchingFileFromAtMs >= 0
    )
    assert.ok(sample.scripts < 150, "unexpected desktop startup module fan-out")
    await page.close()
  }
} finally {
  await browser?.close()
  await server.close()
}
