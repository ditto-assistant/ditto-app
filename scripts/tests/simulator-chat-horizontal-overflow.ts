#!/usr/bin/env bun
/**
 * Browser layout probe: the chat never scrolls sideways. Long content (a long
 * URL, a long code line, file names such as `article-ramp-training.md`, a long
 * italic sentence with an unbroken token, a wide table, and agent-message
 * cards nested inside an MCP exchange) wraps, truncates, or scrolls inside its
 * own bounded box, never the page, the feed, or the audit dialog.
 *
 *   SIMULATOR_URL=http://127.0.0.1:3001 bun scripts/tests/simulator-chat-horizontal-overflow.ts
 *   bun run test:simulator-chat-horizontal-overflow:ci   # builds and serves the simulator
 *
 * It opens the `sim-chat-overflow` thread (src/simulator/chatOverflowFixture.ts)
 * at phone and desktop widths, with link previews off and on, and measures:
 *  - the feed, with the agent-activity group and every handoff card expanded;
 *  - the "Message from Cursor via MCP" audit dialog, whose reply holds an
 *    expanded handoff card (the deepest nesting: feed, group, note, dialog,
 *    reply, handoff thread, reply markdown, table and code);
 *  - the "Message from Source Checker via Ditto" audit dialog.
 *
 * For each surface: the document, and every ancestor of the surface, must not
 * scroll sideways; no rendered descendant may cross the surface's edges unless
 * a bounded scroller inside the surface contains it; and the fixture content
 * must be present (a long code line actually overflowing its own `pre`, the
 * long URL, the file name, the italic token, the nested card). A missing
 * surface, missing content, or zero measured surfaces is a failure.
 *
 * VERIFY_HARNESS=1 injects `white-space: nowrap` into the replies and requires
 * the probe to report overflow on every surface; it exits non-zero when the
 * probe cannot see an overflow. SCREENSHOT_DIR=<dir> saves one screenshot per
 * surface.
 */
import { mkdir } from "node:fs/promises"
import { chromium, type Page } from "playwright"

const url = process.env.SIMULATOR_URL
if (!url) throw new Error("SIMULATOR_URL is required")
const verifyHarness = process.env.VERIFY_HARNESS === "1"
const screenshotDir = process.env.SCREENSHOT_DIR

const THREAD = "sim-chat-overflow"
const LONG_URL_PREFIX = "https://research.example.com/source-checker/"
const FILE_NAME = "article-ramp-training.md"
const ITALIC_TOKEN = "ramp_training_cohort_2026_q4_retention_lift"
const VIEWPORTS = [
  { name: "phone-390", width: 390, height: 844, mobile: true },
  { name: "desktop-1280", width: 1280, height: 900, mobile: false },
]
const PREVIEW_MODES = [
  { name: "previews-off", linkPreviews: false },
  { name: "previews-on", linkPreviews: true },
]
const DIALOGS = [
  { name: "cursor-mcp", label: "Message from Cursor via MCP", nested: true },
  {
    name: "source-checker-peer",
    label: "Message from Source Checker via Ditto",
    nested: false,
  },
]
const DIALOG_BODY = '[data-testid="agent-activity-dialog-body"]'

type Measurement = {
  missing?: string
  rootWidth: number
  document: { scrollWidth: number; clientWidth: number }
  sideways: { el: string; scrollWidth: number; clientWidth: number }[]
  offenders: {
    el: string
    left: number
    right: number
    edgeLeft: number
    edgeRight: number
    whiteSpace: string
    text: string
  }[]
  coverage: {
    longUrlLinks: number
    codeScrollsInOwnBox: number
    fileNameCode: number
    italicToken: number
    nestedHandoffReplies: number
    linkPreviewCards: number
  }
}

/** Geometry of one surface, measured in the page. */
async function measure(page: Page, rootSelector: string) {
  return page.evaluate(
    ({ rootSelector, LONG_URL_PREFIX, FILE_NAME, ITALIC_TOKEN }) => {
      const root = document.querySelector<HTMLElement>(rootSelector)
      if (!root) return { missing: rootSelector } as Measurement
      const describe = (el: Element) => {
        const node = el as HTMLElement
        const cls =
          typeof node.className === "string"
            ? node.className.split(/\s+/).filter(Boolean).slice(0, 3)
            : []
        const id = node.dataset?.testid ? `[${node.dataset.testid}]` : ""
        return [el.tagName.toLowerCase(), ...cls].join(".") + id
      }
      const edge = root.getBoundingClientRect()
      const within = (r: DOMRect) =>
        r.right <= edge.right + 1 && r.left >= edge.left - 1

      // The surface and everything above it: none may scroll sideways.
      const sideways: Measurement["sideways"] = []
      for (let el: HTMLElement | null = root; el; el = el.parentElement) {
        if (el.scrollWidth > el.clientWidth + 1)
          sideways.push({
            el: describe(el),
            scrollWidth: el.scrollWidth,
            clientWidth: el.clientWidth,
          })
      }

      // A descendant may cross the surface's edges only inside a bounded
      // box (a scrolling `pre` or table, a clipped chip) that itself fits.
      const contained = (el: Element) => {
        for (
          let a = el.parentElement;
          a && a !== root && root.contains(a);
          a = a.parentElement
        ) {
          if (getComputedStyle(a).overflowX === "visible") continue
          if (within(a.getBoundingClientRect())) return true
        }
        return false
      }
      const offenders: Measurement["offenders"] = []
      for (const el of Array.from(root.querySelectorAll("*"))) {
        const r = el.getBoundingClientRect()
        if (!r.width || !r.height || within(r) || contained(el)) continue
        // Name the outermost offender only; its children follow it out.
        const parent = el.parentElement
        if (
          parent &&
          parent !== root &&
          !within(parent.getBoundingClientRect()) &&
          !contained(parent)
        )
          continue
        offenders.push({
          el: describe(el),
          left: Math.round(r.left),
          right: Math.round(r.right),
          edgeLeft: Math.round(edge.left),
          edgeRight: Math.round(edge.right),
          whiteSpace: getComputedStyle(el).whiteSpace,
          text: (el.textContent ?? "").trim().slice(0, 60),
        })
      }

      const count = (selector: string, test: (el: HTMLElement) => boolean) =>
        Array.from(root.querySelectorAll<HTMLElement>(selector)).filter(test)
          .length
      return {
        rootWidth: edge.width,
        document: {
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
        },
        sideways,
        offenders,
        coverage: {
          longUrlLinks: count("a[href]", (a) =>
            a.getAttribute("href")!.startsWith(LONG_URL_PREFIX)
          ),
          // The long line really is longer than its box, and that box (the
          // `pre` or the code block wrapping it) scrolls inside the surface.
          codeScrollsInOwnBox: count("pre", (pre) => {
            for (
              let box: HTMLElement | null = pre;
              box && box !== root;
              box = box.parentElement
            ) {
              if (!["auto", "scroll"].includes(getComputedStyle(box).overflowX))
                continue
              return (
                box.scrollWidth > box.clientWidth + 20 &&
                within(box.getBoundingClientRect())
              )
            }
            return false
          }),
          fileNameCode: count("code", (c) =>
            (c.textContent ?? "").includes(FILE_NAME)
          ),
          italicToken: count("em", (em) =>
            (em.textContent ?? "").includes(ITALIC_TOKEN)
          ),
          nestedHandoffReplies: count(
            '.agent-handoff[data-reply-state="answered"] .agent-handoff-reply',
            (el) => el.getBoundingClientRect().height > 0
          ),
          linkPreviewCards: count(
            '[data-testid="link-preview-card"]',
            (el) => el.getBoundingClientRect().width > 0
          ),
        },
      } satisfies Measurement
    },
    { rootSelector, LONG_URL_PREFIX, FILE_NAME, ITALIC_TOKEN }
  )
}

/** Open every collapsed agent-activity group and handoff card in scope. */
async function expandAll(page: Page, scope: string) {
  let opened = 0
  for (let round = 0; round < 6; round++) {
    const closed = page.locator(
      `${scope} [data-testid="agent-activity-group-trigger"][aria-expanded="false"], ${scope} .cross-agent-reply-trigger[aria-expanded="false"]`
    )
    if (!(await closed.count())) break
    const target = await closed.first().elementHandle()
    if (!target) break
    await target.click()
    await page.waitForTimeout(400)
    // The click must have opened it, or this loop would spin on it.
    if ((await target.getAttribute("aria-expanded")) !== "true")
      throw new Error(`expand did not open a trigger in ${scope}`)
    await target.dispose()
    opened++
  }
  return opened
}

const failures: string[] = []
let measured = 0
let expectedSurfaces = 0

function judge(
  surface: string,
  m: Measurement,
  expect: { nested: boolean; linkPreviews: boolean }
) {
  if (m.missing) {
    failures.push(`${surface}: missing-structure ${m.missing}`)
    return
  }
  measured++
  if (m.rootWidth < 100)
    failures.push(`${surface}: not-rendered width=${m.rootWidth}`)
  if (m.document.scrollWidth > m.document.clientWidth + 1)
    failures.push(
      `${surface}: document-overflow scrollWidth=${m.document.scrollWidth} clientWidth=${m.document.clientWidth}`
    )
  for (const s of m.sideways)
    failures.push(
      `${surface}: scrolls-sideways ${s.el} scrollWidth=${s.scrollWidth} clientWidth=${s.clientWidth}`
    )
  for (const o of m.offenders.slice(0, 5))
    failures.push(
      `${surface}: overflow ${o.el} [${o.left},${o.right}] outside [${o.edgeLeft},${o.edgeRight}] white-space=${o.whiteSpace} "${o.text}"`
    )
  if (m.offenders.length > 5)
    failures.push(`${surface}: overflow +${m.offenders.length - 5} more`)
  const c = m.coverage
  const need: [string, boolean][] = [
    ["long-url-link", c.longUrlLinks >= 1],
    ["code-scrolls-in-own-box", c.codeScrollsInOwnBox >= 1],
    ["file-name-code", c.fileNameCode >= 1],
    ["italic-token", c.italicToken >= 1],
  ]
  if (expect.nested)
    need.push(["nested-handoff-reply", c.nestedHandoffReplies >= 1])
  if (expect.linkPreviews)
    need.push(["link-preview-card", c.linkPreviewCards >= 1])
  for (const [name, ok] of need)
    if (!ok) failures.push(`${surface}: coverage ${name} ${JSON.stringify(c)}`)
}

const browser = await chromium.launch()
try {
  for (const viewport of VIEWPORTS) {
    for (const mode of PREVIEW_MODES) {
      const prefix = `${viewport.name}/${mode.name}`
      expectedSurfaces += 1 + DIALOGS.length
      const context = await browser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
        isMobile: viewport.mobile,
        hasTouch: viewport.mobile,
      })
      const page = await context.newPage()
      const pageErrors: string[] = []
      page.on("pageerror", (error) => pageErrors.push(String(error)))
      const shot = async (name: string) => {
        if (!screenshotDir) return
        await mkdir(screenshotDir, { recursive: true })
        await page.screenshot({
          path: `${screenshotDir}/${prefix.replace("/", "-")}-${name}.png`,
        })
      }
      try {
        await page.goto(url)
        await page.locator("#main-content").waitFor({ timeout: 30_000 })
        await page.waitForFunction(() => !!window.__dittoSimulator)
        await page.evaluate(
          (on) => window.__dittoSimulator?.setFlags({ chat_link_previews: on }),
          mode.linkPreviews
        )
        await page.waitForTimeout(1000)
        if (verifyHarness)
          await page.addStyleTag({
            content:
              ".markdown-content p, .markdown-content li { white-space: nowrap !important; }",
          })
        await page.evaluate(
          (id) => window.__dittoSimulator?.openThread(id),
          THREAD
        )
        await page
          .locator(
            '.messages-list [data-message-id="sim-chat-overflow-inline"]'
          )
          .waitFor({ timeout: 15_000 })
        await page.waitForTimeout(800)
        await expandAll(page, ".messages-list")
        await page
          .locator(".messages-list .agent-handoff-reply")
          .first()
          .waitFor({ timeout: 10_000 })
        if (mode.linkPreviews)
          await page
            .locator('.messages-list [data-testid="link-preview-card"]')
            .first()
            .waitFor({ timeout: 10_000 })
            .catch(() => {})
        await page.waitForTimeout(500)
        const feed = await measure(page, ".messages-list")
        await shot("feed")
        judge(`${prefix}/feed`, feed, {
          nested: true,
          linkPreviews: mode.linkPreviews,
        })
        console.log(`${prefix}/feed`, JSON.stringify(feed.coverage ?? feed))

        for (const dialog of DIALOGS) {
          const surface = `${prefix}/${dialog.name}`
          const trigger = page
            .locator('[data-testid="agent-activity-note-trigger"]')
            .filter({ hasText: dialog.label })
          if ((await trigger.count()) !== 1) {
            failures.push(
              `${surface}: missing-structure note "${dialog.label}" x${await trigger.count()}`
            )
            continue
          }
          await trigger.scrollIntoViewIfNeeded()
          await trigger.click()
          const body = page.locator(DIALOG_BODY)
          await body.waitFor({ timeout: 5_000 })
          const title = await page
            .locator(
              '[data-testid="agent-activity-dialog"] [data-slot="dialog-title"]'
            )
            .textContent()
          if (title?.trim() !== dialog.label)
            failures.push(`${surface}: identity title="${title}"`)
          await page.waitForTimeout(500)
          await expandAll(page, DIALOG_BODY)
          if (dialog.nested)
            await page
              .locator(`${DIALOG_BODY} .agent-handoff-reply`)
              .first()
              .waitFor({ timeout: 10_000 })
          await page.waitForTimeout(400)
          const m = await measure(page, DIALOG_BODY)
          await shot(dialog.name)
          judge(surface, m, {
            nested: dialog.nested,
            linkPreviews: mode.linkPreviews,
          })
          console.log(surface, JSON.stringify(m.coverage ?? m))
          await page.keyboard.press("Escape")
          await body.waitFor({ state: "detached", timeout: 5_000 })
        }
      } catch (error) {
        failures.push(`${prefix}: ${String(error).split("\n")[0]}`)
        await shot("error").catch(() => {})
      }
      if (pageErrors.length)
        failures.push(`${prefix}: page errors ${pageErrors.join("; ")}`)
      await context.close()
    }
  }
} finally {
  await browser.close()
}

if (measured !== expectedSurfaces)
  failures.push(
    `coverage: measured ${measured} of ${expectedSurfaces} surfaces`
  )

if (verifyHarness) {
  // Every surface must have reported an overflow, or the probe is blind.
  const blind: string[] = []
  for (const viewport of VIEWPORTS)
    for (const mode of PREVIEW_MODES)
      for (const surface of ["feed", ...DIALOGS.map((d) => d.name)]) {
        const key = `${viewport.name}/${mode.name}/${surface}:`
        const seen = failures.some(
          (f) =>
            f.startsWith(key) &&
            / (overflow|scrolls-sideways|document-overflow) /.test(f)
        )
        if (!seen) blind.push(key.slice(0, -1))
      }
  if (blind.length) {
    console.error(
      `HARNESS BLIND: injected overflow not reported on ${blind.length} surface(s)\n${blind.join("\n")}`
    )
    process.exit(1)
  }
  console.log(
    `HARNESS OK: injected overflow reported on all ${expectedSurfaces} surfaces`
  )
  process.exit(0)
}

if (failures.length) {
  console.error(`FAIL (${failures.length})\n${failures.join("\n")}`)
  process.exit(1)
}
console.log(`PASS surfaces=${measured}`)
