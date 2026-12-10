#!/usr/bin/env bun
/**
 * Browser layout probe for long chat approval cards (T3 thread launch with
 * long message, large JSON arguments, standing approval bar, and expanded
 * decided shell).
 *
 *   SIMULATOR_URL=http://127.0.0.1:4173/ bun scripts/tests/simulator-approval-card-layout.ts
 *
 * Checks at desktop (1440, 1024), tablet (768), and mobile (390) viewports:
 *  - every approval card stays bounded inside the chat column without
 *    horizontal overflow or squeezing into a narrow character-per-line strip;
 *  - the chat column, messages list, composer, and Jump to latest keep their
 *    expected widths and stay inside the viewport;
 *  - long row values and opened "Review exact arguments" JSON wrap cleanly
 *    within bounded scrollable blocks rather than blowing out card height or
 *    width.
 */
import { mkdir } from "node:fs/promises"
import { chromium, type Page } from "playwright"

const url = process.env.SIMULATOR_URL
if (!url) throw new Error("SIMULATOR_URL is required")

const THREAD = "sim-long-approval-card"
const VIEWPORTS = [
  { name: "desktop-1440", width: 1440, height: 900 },
  { name: "desktop-1024", width: 1024, height: 768 },
  { name: "tablet-768", width: 768, height: 1024 },
  { name: "phone-390", width: 390, height: 844 },
]

const CHROME_PATH = process.env.PLAYWRIGHT_CHROME_PATH

async function measure(page: Page) {
  return page.evaluate(() => {
    const rect = (el: Element | null | undefined) => {
      if (!el) return null
      const r = el.getBoundingClientRect()
      const s = getComputedStyle(el)
      return {
        left: Math.round(r.left),
        right: Math.round(r.right),
        top: Math.round(r.top),
        bottom: Math.round(r.bottom),
        width: Math.round(r.width),
        height: Math.round(r.height),
        scrollWidth: (el as HTMLElement).scrollWidth,
        clientWidth: (el as HTMLElement).clientWidth,
        scrollHeight: (el as HTMLElement).scrollHeight,
        clientHeight: (el as HTMLElement).clientHeight,
        overflowX: s.overflowX,
        overflowY: s.overflowY,
        overflowWrap: s.overflowWrap,
        hidden: s.display === "none" || s.visibility === "hidden",
      }
    }

    const scroller = document.querySelector<HTMLElement>(
      ".messages-scroll-view"
    )
    const list = document.querySelector<HTMLElement>(".messages-list")
    const composer = document.querySelector<HTMLElement>(".composer-form-body")
    const jumpLatest = document.querySelector<HTMLElement>(".chat-jump-latest")
    const cards = Array.from(
      document.querySelectorAll<HTMLElement>("[data-tool-approval]")
    ).map((card) => {
      const id = card.getAttribute("data-tool-approval") ?? ""
      const title = card.querySelector<HTMLElement>(
        "[data-tool-approval-title]"
      )
      const bodyCol = title?.parentElement ?? null
      const dds = Array.from(card.querySelectorAll<HTMLElement>("dd")).map(
        (dd) => {
          const valueEl =
            dd.querySelector<HTMLElement>("[data-approval-row-value]") ?? dd
          const toggle = dd.querySelector<HTMLButtonElement>(
            "[data-approval-row-toggle]"
          )
          return {
            ...rect(valueEl),
            textLen: valueEl.textContent?.length ?? 0,
            hasToggle: !!toggle,
            toggleExpanded: toggle?.getAttribute("aria-expanded") ?? null,
          }
        }
      )
      const pre = card.querySelector<HTMLElement>("pre")
      const standing = card.querySelector<HTMLElement>(
        "[data-standing-approval-bar]"
      )
      const details = card.querySelector<HTMLDetailsElement>("details")
      return {
        id,
        collapsed: card.getAttribute("data-approval-collapsed"),
        detailsOpen: details?.open ?? false,
        card: rect(card),
        title: rect(title),
        bodyCol: rect(bodyCol),
        dds,
        pre: rect(pre),
        standing: rect(standing),
      }
    })

    return {
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      docScrollWidth: document.documentElement.scrollWidth,
      scroller: rect(scroller),
      list: rect(list),
      composer: rect(composer),
      jumpLatest: rect(jumpLatest),
      cards,
    }
  })
}

const browser = await chromium.launch({
  headless: true,
  ...(CHROME_PATH ? { executablePath: CHROME_PATH } : {}),
})

const failures: string[] = []
let measured = 0

try {
  for (const vp of VIEWPORTS) {
    const context = await browser.newContext({
      viewport: { width: vp.width, height: vp.height },
    })
    const page = await context.newPage()
    const pageErrors: string[] = []
    page.on("pageerror", (error) => pageErrors.push(String(error)))

    await page.goto(url, { waitUntil: "domcontentloaded" })
    await page.locator("#main-content").waitFor({ timeout: 30_000 })
    await page.waitForFunction(() => !!window.__dittoSimulator, undefined, {
      timeout: 30_000,
    })
    await page.waitForTimeout(800)
    await page.evaluate((id) => window.__dittoSimulator?.openThread(id), THREAD)

    const pendingCard = page.locator(
      '[data-tool-approval="sim-long-t3-launch-pending"]'
    )
    await pendingCard.waitFor({ state: "visible", timeout: 20_000 })
    await page.waitForTimeout(600)

    // 1. Measure initial state (details closed, standing bar visible on second card)
    const initial = await measure(page)
    console.log(`\n=== ${vp.name} INITIAL ===`)
    console.log(JSON.stringify(initial, null, 2))

    const dir = process.env.SCREENSHOT_DIR
    if (dir) {
      await mkdir(dir, { recursive: true })
      await page.screenshot({ path: `${dir}/${vp.name}-initial.png` })
    }

    // 2. Open "Review exact arguments" on pending card and expand decided card
    await pendingCard.locator("summary").click()
    const decidedToggle = page.locator(
      '[data-tool-approval="sim-long-t3-launch-decided"] [data-approval-toggle]'
    )
    await decidedToggle.click()
    await page.waitForTimeout(300)
    const decidedSummary = page.locator(
      '[data-tool-approval="sim-long-t3-launch-decided"] summary'
    )
    if (await decidedSummary.isVisible()) {
      await decidedSummary.click()
    }
    await page.waitForTimeout(300)

    const expanded = await measure(page)
    console.log(`\n=== ${vp.name} EXPANDED ===`)
    console.log(JSON.stringify(expanded, null, 2))

    if (dir) {
      await page.screenshot({ path: `${dir}/${vp.name}-expanded.png` })
    }

    // 2.5 Verify clicking "Show more" expands a collapsed row cleanly and
    // "Show less" collapses it back without breaking card width.
    const rowToggle = pendingCard.locator("[data-approval-row-toggle]").first()
    if ((await rowToggle.count()) > 0) {
      const collapsedH = await pendingCard
        .locator("[data-approval-row-value]")
        .first()
        .evaluate((el) => el.getBoundingClientRect().height)
      await rowToggle.click()
      await page.waitForTimeout(150)
      const expandedH = await pendingCard
        .locator("[data-approval-row-value]")
        .first()
        .evaluate((el) => el.getBoundingClientRect().height)
      const expandedState = await rowToggle.getAttribute("aria-expanded")
      if (expandedState !== "true" || expandedH <= collapsedH + 20) {
        failures.push(
          `${vp.name}/row-toggle: Show more did not expand row (aria-expanded=${expandedState}, collapsedH=${collapsedH}, expandedH=${expandedH})`
        )
      }
      await rowToggle.click()
      await page.waitForTimeout(150)
    } else {
      failures.push(
        `${vp.name}/row-toggle: coverage expected Show more toggle on long pending message row`
      )
    }

    // 3. Scroll up to verify "Jump to latest" stays anchored and in place
    await page.evaluate(() => {
      const scroller = document.querySelector<HTMLElement>(
        ".messages-scroll-view"
      )
      if (scroller) scroller.scrollTop = -600
    })
    await page.waitForTimeout(400)
    const scrolled = await measure(page)
    console.log(`\n=== ${vp.name} SCROLLED ===`)
    console.log(
      JSON.stringify(
        {
          innerWidth: scrolled.innerWidth,
          docScrollWidth: scrolled.docScrollWidth,
          list: scrolled.list,
          composer: scrolled.composer,
          jumpLatest: scrolled.jumpLatest,
        },
        null,
        2
      )
    )

    if (dir) {
      await page.screenshot({ path: `${dir}/${vp.name}-scrolled.png` })
    }

    measured += 1

    // Assertions
    if (pageErrors.length) {
      failures.push(`${vp.name}: page errors ${pageErrors.join("; ")}`)
    }
    for (const [phase, snap] of [
      ["initial", initial],
      ["expanded", expanded],
    ] as const) {
      if (snap.docScrollWidth > snap.innerWidth + 1) {
        failures.push(
          `${vp.name}/${phase}: document horizontal overflow ${snap.docScrollWidth} > ${snap.innerWidth}`
        )
      }
      if (!snap.list || snap.list.width < Math.min(300, vp.width - 40)) {
        failures.push(
          `${vp.name}/${phase}: chat column collapsed width=${snap.list?.width}`
        )
      }
      if (snap.list && snap.list.right > snap.innerWidth + 1) {
        failures.push(
          `${vp.name}/${phase}: messages-list overflows right=${snap.list.right} > ${snap.innerWidth}`
        )
      }
      if (snap.list && snap.list.scrollWidth > snap.list.clientWidth + 2) {
        failures.push(
          `${vp.name}/${phase}: messages-list horizontal overflow scrollWidth=${snap.list.scrollWidth} clientWidth=${snap.list.clientWidth}`
        )
      }
      if (
        snap.scroller &&
        snap.scroller.scrollWidth > snap.scroller.clientWidth + 2
      ) {
        failures.push(
          `${vp.name}/${phase}: messages-scroll-view horizontal overflow scrollWidth=${snap.scroller.scrollWidth} clientWidth=${snap.scroller.clientWidth}`
        )
      }
      if (
        !snap.composer ||
        snap.composer.right > snap.innerWidth + 1 ||
        snap.composer.left < -1
      ) {
        failures.push(
          `${vp.name}/${phase}: composer out of bounds ${JSON.stringify(snap.composer)}`
        )
      }
      if (snap.cards.length < 3) {
        failures.push(
          `${vp.name}/${phase}: coverage expected >=3 approval cards, found ${snap.cards.length}`
        )
      }
      for (const c of snap.cards) {
        if (!c.card || c.card.hidden || c.card.width <= 0) {
          failures.push(`${vp.name}/${phase}/${c.id}: card not rendered`)
          continue
        }
        if (snap.list && c.card.right > snap.list.right + 2) {
          failures.push(
            `${vp.name}/${phase}/${c.id}: card overflows chat column right=${c.card.right} > list.right=${snap.list.right}`
          )
        }
        if (c.card.scrollWidth > c.card.clientWidth + 2) {
          failures.push(
            `${vp.name}/${phase}/${c.id}: card internal horizontal overflow scrollWidth=${c.card.scrollWidth} clientWidth=${c.card.clientWidth}`
          )
        }
        // Body column must not collapse to a narrow strip (e.g. squeezed beside standing bar)
        if (c.bodyCol && c.bodyCol.width < c.card.width * 0.55) {
          failures.push(
            `${vp.name}/${phase}/${c.id}: body column squeezed width=${c.bodyCol.width} of card=${c.card.width}`
          )
        }
        // Standing bar must sit BELOW body content, not side-by-side
        if (
          c.standing &&
          !c.standing.hidden &&
          c.bodyCol &&
          c.collapsed !== "true"
        ) {
          if (
            c.standing.top < c.bodyCol.bottom - 2 &&
            c.standing.left > c.bodyCol.left + 20
          ) {
            failures.push(
              `${vp.name}/${phase}/${c.id}: standing bar sits side-by-side with card body (body.bottom=${c.bodyCol.bottom}, standing.top=${c.standing.top}, standing.left=${c.standing.left})`
            )
          }
        }
        for (const dd of c.dds) {
          if (dd.width && dd.width < 120) {
            failures.push(
              `${vp.name}/${phase}/${c.id}: dd squeezed width=${dd.width}`
            )
          }
          if (dd.right && c.card && dd.right > c.card.right + 2) {
            failures.push(
              `${vp.name}/${phase}/${c.id}: dd overflows card right=${dd.right} > card.right=${c.card.right}`
            )
          }
          if (dd.textLen > 300 && dd.height && dd.height > 260) {
            failures.push(
              `${vp.name}/${phase}/${c.id}: long dd stretches card vertically height=${dd.height} (expected bounded collapsed block)`
            )
          }
          if (
            dd.scrollHeight !== undefined &&
            dd.clientHeight !== undefined &&
            dd.scrollHeight > dd.clientHeight + 2 &&
            !dd.hasToggle
          ) {
            failures.push(
              `${vp.name}/${phase}/${c.id}: clipped dd has no visible Show more toggle (scrollHeight=${dd.scrollHeight} clientHeight=${dd.clientHeight})`
            )
          }
        }
        if (c.detailsOpen && c.pre) {
          if (c.pre.right > c.card.right + 2) {
            failures.push(
              `${vp.name}/${phase}/${c.id}: pre overflows card right=${c.pre.right} > card.right=${c.card.right}`
            )
          }
          if (c.pre.height > 260) {
            failures.push(
              `${vp.name}/${phase}/${c.id}: pre not height-bounded height=${c.pre.height}`
            )
          }
        }
      }
    }

    if (scrolled.jumpLatest && !scrolled.jumpLatest.hidden) {
      if (
        scrolled.jumpLatest.right > scrolled.innerWidth + 1 ||
        scrolled.jumpLatest.left < -1
      ) {
        failures.push(
          `${vp.name}/scrolled: Jump to latest out of bounds ${JSON.stringify(scrolled.jumpLatest)}`
        )
      }
      if (
        scrolled.composer &&
        scrolled.jumpLatest.bottom > scrolled.composer.top + 8
      ) {
        failures.push(
          `${vp.name}/scrolled: Jump to latest collides with composer jump.bottom=${scrolled.jumpLatest.bottom} composer.top=${scrolled.composer.top}`
        )
      }
    } else {
      failures.push(
        `${vp.name}/scrolled: coverage Jump to latest did not appear`
      )
    }

    await context.close()
  }
} finally {
  await browser.close()
}

if (measured !== VIEWPORTS.length) {
  failures.push(`coverage: measured ${measured} of ${VIEWPORTS.length}`)
}
if (failures.length) {
  console.error(`\nFAIL (${failures.length}):\n- ${failures.join("\n- ")}`)
  process.exit(1)
}
console.log(`\nPASS viewports=${measured}`)
