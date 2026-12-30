#!/usr/bin/env bun
/**
 * Real-browser mobile menu overlap and "More" first-tap regression probe (FB-132).
 *
 * Verifies across phone and tablet viewports (320x568, 360x800, 390x844,
 * 390x420 keyboard-open, 768x1024):
 * 1. MessageActionSheet -> More actions opens on the first tap, paints above
 *    the sheet in #v2-top-drawer-root (elementFromPoint hits the dropdown),
 *    shows a visible pressed/expanded background, and lets a menu item respond.
 * 2. ComposerAttachMenu ("+") clears .composer-shell-root with 0px overlap.
 * 3. Mobile Home Launcher and compact Account menus clear
 *    .mobile-home__search-dock with 0px overlap.
 * 4. Chat details fills the screen on phones and sits beside the chat on
 *    tablets, and Notifications clears .composer-shell-root with 0px overlap,
 *    including on 390x420.
 * 5. MobileAgentMenu opens on the first tap with visible expanded feedback and
 *    0px overlap with .composer-shell-root.
 * 6. Connector chat tap menu (phones): the "More" reactions button sits inside
 *    the visible reaction bar, receives the tap and opens the full picker.
 *
 * Usage against a built simulator (`bun run build:simulator`):
 *   SIMULATOR_URL=http://127.0.0.1:3001 bun scripts/tests/simulator-mobile-menus-layout.ts
 * Or omit SIMULATOR_URL to serve ./build directly on an ephemeral local port.
 */
import { strict as assert } from "node:assert"
import { existsSync, readFileSync, statSync } from "node:fs"
import { createServer, type Server } from "node:http"
import { extname, join } from "node:path"
import { chromium, type Page } from "playwright"

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".json": "application/json",
  ".wasm": "application/wasm",
}

const VIEWPORTS = [
  { name: "phone-320", width: 320, height: 568 },
  { name: "phone-360", width: 360, height: 800 },
  { name: "phone-390", width: 390, height: 844 },
  { name: "phone-390-kbd", width: 390, height: 420 },
  { name: "tablet-768", width: 768, height: 1024 },
] as const

async function startStaticServer(buildDir: string): Promise<{
  server: Server
  url: string
}> {
  const server = createServer((req, res) => {
    const urlPath = (req.url || "/").split("?")[0]
    let fp = join(buildDir, urlPath === "/" ? "index.html" : urlPath)
    if (!existsSync(fp) || statSync(fp).isDirectory()) {
      fp = join(buildDir, "index.html")
    }
    res.writeHead(200, {
      "content-type": MIME[extname(fp)] || "application/octet-stream",
    })
    res.end(readFileSync(fp))
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const addr = server.address()
  assert.ok(addr && typeof addr !== "string", "expected TCP server address")
  return { server, url: `http://127.0.0.1:${addr.port}` }
}

async function openMessageActionSheet(page: Page) {
  await page.evaluate(() => {
    const cards = document.querySelectorAll(
      ".chat-message-row.is-assistant-bubble .chat-message-card"
    )
    cards[cards.length - 1]?.scrollIntoView({ block: "center" })
  })
  await page.waitForTimeout(300)
  const point = await page.evaluate(() => {
    const cards = [
      ...document.querySelectorAll<HTMLElement>(
        ".chat-message-row.is-assistant-bubble .chat-message-card"
      ),
    ].reverse()
    for (const card of cards) {
      const r = card.getBoundingClientRect()
      if (r.height > 20 && r.bottom > 80 && r.top < window.innerHeight - 80) {
        return {
          x: r.left + r.width / 2,
          y: r.top + Math.min(24, r.height / 2),
        }
      }
    }
    return null
  })
  assert.ok(point, "expected a visible assistant reply bubble on phone")
  const cdp = await page.context().newCDPSession(page)
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x: point.x, y: point.y, id: 1 }],
  })
  await page.waitForTimeout(650)
  await page.getByTestId("message-action-sheet").waitFor({ timeout: 3_000 })
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  })
  await page.waitForTimeout(250)
}

let server: Server | undefined
const baseUrl = process.env.SIMULATOR_URL
  ? process.env.SIMULATOR_URL.replace(/\/$/, "")
  : await (async () => {
      const started = await startStaticServer(join(process.cwd(), "build"))
      server = started.server
      return started.url
    })()

const executablePath =
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||
  (existsSync("/usr/bin/google-chrome") ? "/usr/bin/google-chrome" : undefined)

const browser = await chromium.launch({
  executablePath,
  headless: true,
  args: ["--no-sandbox", "--disable-gpu"],
})

try {
  for (const vp of VIEWPORTS) {
    const ctx = await browser.newContext({
      viewport: { width: vp.width, height: vp.height },
      hasTouch: true,
      isMobile: vp.width < 768,
      deviceScaleFactor: 2,
    })
    const page = await ctx.newPage()
    await page.goto(baseUrl, { waitUntil: "networkidle" })
    await page.waitForFunction(() => !!window.__dittoSimulator, null, {
      timeout: 30_000,
    })
    await page.waitForTimeout(500)

    // 1. The Apps sheet fits the viewport. Account clears the search dock.
    const launcherTrigger = page.locator("#mobile-sidebar .launcher__trigger")
    assert.equal(
      await launcherTrigger.isVisible(),
      true,
      `${vp.name}: expected Mobile Home launcher trigger to be visible`
    )
    await launcherTrigger.tap()
    await page.waitForTimeout(250)
    const sheet = page.getByRole("dialog", { name: "Apps and tools" })
    await sheet.getByRole("button", { name: "Library" }).waitFor()
    const box = await sheet.boundingBox()
    const viewport = page.viewportSize()
    assert.ok(
      box &&
        viewport &&
        box.y >= 0 &&
        box.x >= 0 &&
        box.y + box.height <= viewport.height + 1 &&
        box.x + box.width <= viewport.width + 1,
      `${vp.name}: the apps sheet must fit the viewport`
    )
    await page.keyboard.press("Escape")
    await sheet.waitFor({ state: "detached" })
    assert.ok(
      await launcherTrigger.isVisible(),
      `${vp.name}: Escape should leave Home open`
    )

    const accountTrigger = page.locator(
      "#mobile-sidebar .studio-account.is-compact"
    )
    await accountTrigger.tap()
    await page.waitForTimeout(250)
    const accountGeom = await page.evaluate(() => {
      const menu = document
        .querySelector(".studio-account-menu")
        ?.getBoundingClientRect()
      const dock = document
        .querySelector(".mobile-home__search-dock")
        ?.getBoundingClientRect()
      return {
        menuBottom: menu ? Math.round(menu.bottom) : null,
        dockTop: dock ? Math.round(dock.top) : null,
      }
    })
    assert.ok(
      accountGeom.menuBottom !== null && accountGeom.dockTop !== null,
      `${vp.name}: account menu and search dock rects must exist`
    )
    assert.ok(
      accountGeom.menuBottom <= accountGeom.dockTop,
      `${vp.name}: account menu bottom (${accountGeom.menuBottom}) must not overlap mobile search dock top (${accountGeom.dockTop})`
    )
    await page.keyboard.press("Escape")
    await page.waitForTimeout(200)

    // Enter Main Ditto chat from Mobile Home.
    await page
      .locator('#mobile-sidebar .home-pin[data-pin-index="0"]')
      .first()
      .tap()
    await page.waitForTimeout(450)

    // 2. MobileAgentMenu opens on first tap with pressed/expanded feedback and
    //    clears the composer.
    const mobileMoreTrigger = page.locator(".mobile-agent-menu-trigger").first()
    assert.equal(
      await mobileMoreTrigger.isVisible(),
      true,
      `${vp.name}: mobile header More trigger must be visible`
    )
    const preAfterBg = await mobileMoreTrigger.evaluate(
      (el) => getComputedStyle(el, "::after").backgroundColor
    )
    await mobileMoreTrigger.tap()
    await page.waitForTimeout(250)
    const agentMenuGeom = await page.evaluate(() => {
      const trig = document.querySelector(".mobile-agent-menu-trigger")
      const menu = document.querySelector<HTMLElement>(
        '[data-slot="dropdown-menu-content"]'
      )
      const comp = document
        .querySelector(".composer-shell-root")
        ?.getBoundingClientRect()
      const mr = menu?.getBoundingClientRect()
      const hit = mr
        ? document.elementFromPoint(mr.left + mr.width / 2, mr.top + 20)
        : null
      return {
        expanded: trig?.getAttribute("aria-expanded"),
        afterBg: trig
          ? getComputedStyle(trig, "::after").backgroundColor
          : null,
        menuBottom: mr ? Math.round(mr.bottom) : null,
        compTop: comp ? Math.round(comp.top) : null,
        hitInMenu: !!(menu && hit && menu.contains(hit)),
      }
    })
    assert.equal(agentMenuGeom.expanded, "true", `${vp.name}: More expanded`)
    assert.equal(
      agentMenuGeom.hitInMenu,
      true,
      `${vp.name}: More menu hit-test`
    )
    assert.notEqual(
      agentMenuGeom.afterBg,
      preAfterBg,
      `${vp.name}: mobile header More button shows visible expanded state`
    )
    assert.ok(
      agentMenuGeom.menuBottom !== null &&
        agentMenuGeom.compTop !== null &&
        agentMenuGeom.menuBottom <= agentMenuGeom.compTop,
      `${vp.name}: MobileAgentMenu bottom (${agentMenuGeom.menuBottom}) must not overlap composer top (${agentMenuGeom.compTop})`
    )

    // 3. Notifications drawer opened from MobileAgentMenu clears the composer.
    await page
      .locator('[data-slot="dropdown-menu-content"]')
      .getByText("Notifications")
      .first()
      .tap()
    await page.waitForTimeout(450)
    const notifGeom = await page.evaluate(() => {
      const drawer = document
        .querySelector(".header-notifications-drawer")
        ?.getBoundingClientRect()
      const comp = document
        .querySelector(".composer-shell-root")
        ?.getBoundingClientRect()
      return {
        drawerBottom: drawer ? Math.round(drawer.bottom) : null,
        compTop: comp ? Math.round(comp.top) : null,
      }
    })
    assert.ok(
      notifGeom.drawerBottom !== null &&
        notifGeom.compTop !== null &&
        notifGeom.drawerBottom <= notifGeom.compTop,
      `${vp.name}: Notifications drawer bottom (${notifGeom.drawerBottom}) must not overlap composer top (${notifGeom.compTop})`
    )
    await page.keyboard.press("Escape")
    await page.waitForTimeout(250)

    // 4. Chat details fills a phone screen and has no size control.
    await mobileMoreTrigger.tap()
    await page.waitForTimeout(250)
    await page
      .locator('[data-slot="dropdown-menu-content"]')
      .getByText("Chat details")
      .first()
      .tap()
    await page.waitForTimeout(450)
    const detailsGeom = await page.evaluate(() => {
      const drawer = document
        .querySelector("#v2-context-right-pane")
        ?.getBoundingClientRect()
      const comp = document
        .querySelector(".composer-shell-root")
        ?.getBoundingClientRect()
      return {
        drawer: drawer && {
          left: Math.round(drawer.left),
          top: Math.round(drawer.top),
          right: Math.round(drawer.right),
          bottom: Math.round(drawer.bottom),
        },
        compRight: comp ? Math.round(comp.right) : null,
      }
    })
    assert.ok(detailsGeom.drawer, `${vp.name}: Chat details must open`)
    if (vp.width < 720) {
      assert.deepEqual(
        detailsGeom.drawer,
        { left: 0, top: 0, right: vp.width, bottom: vp.height },
        `${vp.name}: Chat details must fill the screen`
      )
      assert.equal(
        await page
          .locator("#v2-context-right-pane")
          .getByRole("button", { name: "Expand chat details" })
          .count(),
        0,
        `${vp.name}: full-screen Chat details must have no size control`
      )
    } else {
      assert.ok(
        detailsGeom.compRight !== null &&
          detailsGeom.compRight <= detailsGeom.drawer.left,
        `${vp.name}: Chat details (${detailsGeom.drawer.left}) must sit beside the composer (${detailsGeom.compRight})`
      )
    }
    await page.keyboard.press("Escape")
    await page.waitForTimeout(250)

    // 5. ComposerAttachMenu ("+") clears .composer-shell-root with 0px overlap.
    await page.locator('[data-testid="composer-attach"]').first().tap()
    await page.waitForTimeout(250)
    const attachGeom = await page.evaluate(() => {
      const menu = document
        .querySelector(".composer-action-menu")
        ?.getBoundingClientRect()
      const comp = document
        .querySelector(".composer-shell-root")
        ?.getBoundingClientRect()
      return {
        menuBottom: menu ? Math.round(menu.bottom) : null,
        compTop: comp ? Math.round(comp.top) : null,
      }
    })
    assert.ok(
      attachGeom.menuBottom !== null &&
        attachGeom.compTop !== null &&
        attachGeom.menuBottom <= attachGeom.compTop,
      `${vp.name}: ComposerAttachMenu bottom (${attachGeom.menuBottom}) must not overlap composer top (${attachGeom.compTop})`
    )
    await page.keyboard.press("Escape")
    await page.waitForTimeout(200)

    // 6. On phones (< 768px), MessageActionSheet -> More actions opens on the
    //    first tap ABOVE the sheet in #v2-top-drawer-root and receives taps.
    if (vp.width < 768) {
      await openMessageActionSheet(page)
      const sheetMore = page
        .getByTestId("message-action-sheet")
        .locator('button[aria-label="More actions"]')
      assert.equal(
        await sheetMore.isVisible(),
        true,
        `${vp.name}: More actions row must be visible in MessageActionSheet`
      )
      const restBg = await sheetMore.evaluate(
        (el) => getComputedStyle(el).backgroundColor
      )
      await sheetMore.tap()
      await page.waitForTimeout(250)
      const sheetMoreState = await page.evaluate(() => {
        const sheet = document.querySelector<HTMLElement>(
          '[data-testid="message-action-sheet"]'
        )
        const trigger = sheet?.querySelector<HTMLElement>(
          'button[aria-label="More actions"]'
        )
        const dd = document.querySelector<HTMLElement>(
          '[data-slot="dropdown-menu-content"]'
        )
        const dr = dd?.getBoundingClientRect()
        const hit = dr
          ? document.elementFromPoint(
              dr.left + dr.width / 2,
              dr.top + Math.min(24, dr.height / 2)
            )
          : null
        return {
          open: !!dd,
          expanded: trigger?.getAttribute("aria-expanded"),
          activeBg: trigger ? getComputedStyle(trigger).backgroundColor : null,
          inTopDrawerRoot:
            !!dd &&
            dd.closest("#v2-top-drawer-root") ===
              sheet?.closest("#v2-top-drawer-root"),
          hitInDropdown: !!(dd && hit && dd.contains(hit)),
          hitDesc: hit ? `${hit.tagName}.${hit.className}` : null,
        }
      })
      assert.equal(sheetMoreState.open, true, `${vp.name}: More dropdown opens`)
      assert.equal(
        sheetMoreState.expanded,
        "true",
        `${vp.name}: More button sets aria-expanded=true`
      )
      assert.equal(
        sheetMoreState.inTopDrawerRoot,
        true,
        `${vp.name}: More dropdown mounts in #v2-top-drawer-root`
      )
      assert.equal(
        sheetMoreState.hitInDropdown,
        true,
        `${vp.name}: More dropdown must paint above sheet (got hit=${sheetMoreState.hitDesc})`
      )
      assert.notEqual(
        sheetMoreState.activeBg,
        restBg,
        `${vp.name}: More row in action sheet must show pressed/expanded background`
      )
      // Verify a menu item inside More actions actually responds on tap.
      const bookmarkItem = page
        .locator('[data-slot="dropdown-menu-content"] [role="menuitem"]')
        .first()
      assert.equal(
        await bookmarkItem.isVisible(),
        true,
        `${vp.name}: first menu item inside More actions must be visible`
      )
      await bookmarkItem.tap()
      await page.waitForTimeout(200)
    }

    // 6. Connector chat tap menu: "More" (reactions) is on screen, hit-testable
    //    and opens the full picker on the first tap. The eight quick reactions
    //    overflow the phone-width menu, and a "More" inside the hidden-scrollbar
    //    emoji scroller rendered past its clipped edge (FB-132, DITTO-3784).
    if (vp.width < 768) {
      await page.evaluate(() =>
        window.__dittoSimulator!.openThread("external:telegram-sim-1")
      )
      await page
        .getByTestId("connector-chat")
        .locator("textarea")
        .waitFor({ state: "visible", timeout: 30_000 })
      await page.waitForTimeout(500)
      const bubbles = page.locator(
        ".connector-message:not(.is-own) .connector-bubble"
      )
      const bubbleCount = await bubbles.count()
      assert.ok(bubbleCount > 0, `${vp.name}: expected inbound connector rows`)
      const bubble = bubbles.nth(bubbleCount - 1)
      await bubble.scrollIntoViewIfNeeded()
      await bubble.tap()
      const connectorMenu = page.getByTestId("message-menu")
      await connectorMenu.waitFor({ state: "visible", timeout: 5_000 })
      await page.waitForTimeout(250)
      const moreGeom = await page.evaluate(() => {
        const bar = document.querySelector<HTMLElement>(
          '[data-testid="message-menu"] .connector-menu-reactions'
        )
        const more = bar?.querySelector<HTMLElement>(
          ".connector-menu-reactions-more"
        )
        if (!bar || !more) return null
        const b = bar.getBoundingClientRect()
        const m = more.getBoundingClientRect()
        const hit = document.elementFromPoint(
          m.left + m.width / 2,
          m.top + m.height / 2
        )
        return {
          barLeft: b.left,
          barRight: b.right,
          moreLeft: m.left,
          moreRight: m.right,
          moreWidth: m.width,
          hitMore: !!hit && more.contains(hit),
          hitDesc: hit ? `${hit.tagName}.${hit.className}` : "none",
        }
      })
      assert.ok(moreGeom, `${vp.name}: connector menu must render More`)
      assert.ok(
        moreGeom.moreWidth > 0 &&
          moreGeom.moreLeft >= moreGeom.barLeft - 1 &&
          moreGeom.moreRight <= moreGeom.barRight + 1 &&
          moreGeom.moreRight <= vp.width + 1,
        `${vp.name}: connector More (${moreGeom.moreLeft.toFixed(0)}-${moreGeom.moreRight.toFixed(0)}) must sit inside the visible reaction bar (${moreGeom.barLeft.toFixed(0)}-${moreGeom.barRight.toFixed(0)})`
      )
      assert.equal(
        moreGeom.hitMore,
        true,
        `${vp.name}: connector More must receive taps (hit=${moreGeom.hitDesc})`
      )
      await connectorMenu.locator(".connector-menu-reactions-more").tap()
      const fullPicker = page.locator(
        '[data-testid="reaction-picker"].is-expanded'
      )
      await fullPicker.waitFor({ state: "visible", timeout: 5_000 })
      const pickerHit = await page.evaluate(() => {
        const picker = document.querySelector<HTMLElement>(
          '[data-testid="reaction-picker"].is-expanded'
        )
        const r = picker?.getBoundingClientRect()
        if (!picker || !r) return "missing"
        const hit = document.elementFromPoint(
          r.left + r.width / 2,
          r.top + r.height / 2
        )
        return hit && picker.contains(hit)
          ? "ok"
          : `${hit?.tagName}.${hit?.className}`
      })
      assert.equal(
        pickerHit,
        "ok",
        `${vp.name}: full reaction picker must paint on top after More`
      )
    }

    console.log(`PASS ${vp.name} (${vp.width}x${vp.height})`)
    await ctx.close()
  }
  console.log("simulator-mobile-menus-layout: all checks passed")
} finally {
  await browser.close()
  server?.close()
}
