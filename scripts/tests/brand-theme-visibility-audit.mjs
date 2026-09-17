#!/usr/bin/env bun
// Isolated simulator audit: themes are selected through Preferences controls.
// No cookies or appearance preferences from the normal localhost:3000 app are used.
import { chromium } from "playwright"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { resolve } from "node:path"

const output =
  process.env.BRAND_AUDIT_OUTPUT ?? "/tmp/ditto-theme-visibility-audit"
const url = process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001/"
const themes = (
  process.env.BRAND_AUDIT_THEMES ??
  "system-light,system-dark,light,dark,carbon-light,carbon-dark,parchment-light,parchment-dark,signal-light,signal-dark,vermilion-light,vermilion-dark,tide-light,tide-dark,sepia,midnight,high-contrast,custom-light,custom-dark"
).split(",")
const requiredStates = process.env.BRAND_AUDIT_STATES?.split(",") ?? [
  "preferences",
  "settings-general",
  "settings-models",
  "settings-mcp",
  "settings-apps",
  "chats",
  "notifications",
  "notifications-hover",
  "conversation",
  "files",
  "files-folder",
  "files-filter",
  "social",
  "friend-detail",
  "tasks",
  "temporary",
  "create",
  "quick-search",
  "quick-search-empty",
  "popover",
]
const viewports = [
  { id: "desktop", width: 1440, height: 1000 },
  { id: "mobile", width: 390, height: 844 },
].filter(
  (v) =>
    !process.env.BRAND_AUDIT_VIEWPORTS ||
    process.env.BRAND_AUDIT_VIEWPORTS.split(",").includes(v.id)
)
await mkdir(output, { recursive: true })
const browser = await chromium.launch({ headless: true })
const results =
  process.env.BRAND_AUDIT_RESUME || process.env.BRAND_AUDIT_GALLERY_ONLY
    ? JSON.parse(
        await readFile(
          resolve(output, process.env.BRAND_AUDIT_REPORT ?? "report.json"),
          "utf8"
        )
      )
    : []

async function inspect(page) {
  return page.evaluate(() => {
    const canvas = document.createElement("canvas")
    canvas.width = canvas.height = 1
    const ctx = canvas.getContext("2d", { willReadFrequently: true })
    const rgba = (css) => {
      ctx.clearRect(0, 0, 1, 1)
      ctx.fillStyle = css
      ctx.fillRect(0, 0, 1, 1)
      return [...ctx.getImageData(0, 0, 1, 1).data].map((v, i) =>
        i === 3 ? v / 255 : v
      )
    }
    const over = (fg, bg) => {
      const a = fg[3] + bg[3] * (1 - fg[3])
      return [
        ...[0, 1, 2].map(
          (i) => (fg[i] * fg[3] + bg[i] * bg[3] * (1 - fg[3])) / (a || 1)
        ),
        a,
      ]
    }
    const lum = (rgb) =>
      rgb
        .slice(0, 3)
        .map((v) => {
          v /= 255
          return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
        })
        .reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0)
    const selector = (el) => {
      const parts = []
      for (
        let n = el;
        n && n !== document.body && parts.length < 3;
        n = n.parentElement
      ) {
        parts.unshift(
          n.id
            ? `#${n.id}`
            : n.tagName.toLowerCase() +
                [...n.classList]
                  .slice(0, 2)
                  .map((c) => "." + CSS.escape(c))
                  .join("")
        )
        if (n.id) break
      }
      return parts.join(" > ")
    }
    const failures = [],
      review = [],
      geometry = []
    let checked = 0,
      complexSkipped = 0
    for (const el of document.body.querySelectorAll(
      "button,a,p,span,strong,small,label,h1,h2,h3,h4,input,textarea,li,div"
    )) {
      if (
        el.closest(
          '[aria-hidden="true"], [inert], [disabled], [aria-disabled="true"], [data-preview-tone], .v2-personalization-theme-thumbnail, .sr-only'
        )
      )
        continue
      const isInput = el.matches(
        'textarea, input[type="text"], input[type="search"], input[type="email"], input:not([type])'
      )
      const placeholder = isInput && !el.value && el.getAttribute("placeholder")
      const text = isInput
        ? el.value || placeholder || ""
        : [...el.childNodes]
            .filter((n) => n.nodeType === Node.TEXT_NODE)
            .map((n) => n.textContent)
            .join(" ")
            .trim()
      if (text.length < 2) continue
      const box = el.getBoundingClientRect(),
        style = getComputedStyle(el, placeholder ? "::placeholder" : null)
      if (
        !box.width ||
        !box.height ||
        box.bottom <= 0 ||
        box.top >= innerHeight ||
        box.right <= 0 ||
        box.left >= innerWidth ||
        style.visibility === "hidden" ||
        style.display === "none"
      )
        continue
      let bg = [0, 0, 0, 0],
        fg = rgba(style.color),
        complex = false,
        opacity = 1
      if (placeholder) {
        fg[3] *= Number(style.opacity)
        opacity *= Number(style.opacity)
      }
      for (let n = el; n; n = n.parentElement) {
        const s = getComputedStyle(n)
        opacity *= Number(s.opacity)
        if (bg[3] < 0.999 && s.backgroundImage !== "none") complex = true
        const layer = rgba(s.backgroundColor)
        fg = over(fg, layer)
        bg = over(bg, layer)
        fg[3] *= Number(s.opacity)
        bg[3] *= Number(s.opacity)
      }
      if (opacity <= 0.01) continue
      const x = Math.max(0, Math.min(innerWidth - 1, box.x + box.width / 2))
      const y = Math.max(0, Math.min(innerHeight - 1, box.y + box.height / 2))
      const hit = document.elementFromPoint(x, y)
      if (hit && !el.contains(hit) && !hit.contains(el)) continue
      if (opacity < 0.99 || complex)
        review.push({
          text: text.slice(0, 100),
          placeholder: Boolean(placeholder),
          selector: selector(el),
          opacity,
          reason: complex
            ? "image/gradient background"
            : "composited ancestor opacity",
        })
      if (complex) {
        complexSkipped++
        continue
      }
      bg = over(bg, [255, 255, 255, 1])
      fg = over(fg, [255, 255, 255, 1])
      const a = lum(fg),
        b = lum(bg),
        ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
      const min =
        Number.parseFloat(style.fontSize) >= 24 ||
        (Number.parseFloat(style.fontSize) >= 18.66 &&
          Number(style.fontWeight) >= 700)
          ? 3
          : 4.5
      checked++
      if (ratio < min - 0.05)
        failures.push({
          text: text.slice(0, 100),
          selector: selector(el),
          color: style.color,
          foreground: fg.slice(0, 3).map(Math.round),
          background: bg.slice(0, 3).map(Math.round),
          contrast: Number(ratio.toFixed(2)),
          required: min,
          fontSize: style.fontSize,
          fontWeight: style.fontWeight,
          bounds: { x: box.x, y: box.y, width: box.width, height: box.height },
        })
    }
    const iconFailures = []
    for (const svg of document.querySelectorAll(
      "button svg, a svg, [role=button] svg"
    )) {
      if (
        svg.closest(
          ".v2-chat-contact-mark, .v2-model-icon, .v2-social-provider-icon"
        )
      )
        continue // Third-party logos retain their prescribed brand colors.
      if (
        svg.closest(
          '[disabled], [aria-disabled="true"], [inert], .v2-personalization-theme-thumbnail'
        )
      )
        continue
      const b = svg.getBoundingClientRect()
      if (
        b.width < 5 ||
        b.height < 5 ||
        b.bottom <= 0 ||
        b.top >= innerHeight ||
        b.left < 0 ||
        b.right > innerWidth
      )
        continue
      const hit = document.elementFromPoint(
        b.x + b.width / 2,
        b.y + b.height / 2
      )
      if (hit && !svg.contains(hit) && !hit.contains(svg)) continue
      const paints = new Set(
        [
          ...svg.querySelectorAll("path,circle,line,rect,polyline,polygon"),
        ].flatMap((el) => {
          const s = getComputedStyle(el)
          return [s.fill, s.stroke].filter(
            (paint) => paint !== "none" && paint !== "rgba(0, 0, 0, 0)"
          )
        })
      )
      if (paints.size > 1 || svg.classList.contains("v2-app-mark")) {
        review.push({
          selector: selector(svg),
          text: svg.closest("button,a")?.textContent?.trim().slice(0, 100),
          reason: "multicolor SVG paints require visual review",
        })
        continue
      }
      const shape = [
        ...svg.querySelectorAll("path,circle,line,rect,polyline,polygon"),
      ].find(
        (el) =>
          getComputedStyle(el).stroke !== "none" ||
          getComputedStyle(el).fill !== "none"
      )
      if (!shape) continue
      const shapeStyle = getComputedStyle(shape)
      let bg = [0, 0, 0, 0],
        fg = rgba(
          shapeStyle.stroke !== "none" ? shapeStyle.stroke : shapeStyle.fill
        ),
        complex = false,
        opacity = 1
      for (let n = shape; n; n = n.parentElement) {
        const s = getComputedStyle(n)
        if (bg[3] < 0.999 && s.backgroundImage !== "none") complex = true
        fg = over(fg, rgba(s.backgroundColor))
        bg = over(bg, rgba(s.backgroundColor))
        opacity *= Number(s.opacity)
        fg[3] *= Number(s.opacity)
        bg[3] *= Number(s.opacity)
      }
      if (opacity <= 0.01 || complex) continue
      fg = over(fg, [255, 255, 255, 1])
      bg = over(bg, [255, 255, 255, 1])
      const a = lum(fg),
        c = lum(bg),
        contrast = (Math.max(a, c) + 0.05) / (Math.min(a, c) + 0.05)
      if (contrast < 2.95)
        iconFailures.push({
          selector: selector(svg),
          label: svg
            .closest("button,a,[role=button]")
            ?.getAttribute("aria-label"),
          foreground: fg.slice(0, 3).map(Math.round),
          background: bg.slice(0, 3).map(Math.round),
          contrast: Number(contrast.toFixed(2)),
          required: 3,
        })
    }
    for (const query of [
      "#main-content",
      ".v2-shell-main",
      ".v2-create-sheet",
      ".v2-quick-search-dialog",
      ".v2-sidebar-menu-popover",
      ".v2-file-filter-popover",
      ".v2-notifications-popover",
    ]) {
      const el = document.querySelector(query)
      if (!el) continue
      const b = el.getBoundingClientRect(),
        s = getComputedStyle(el)
      if (
        !b.width ||
        !b.height ||
        s.visibility === "hidden" ||
        s.display === "none"
      )
        continue
      geometry.push({
        selector: query,
        bounds: { x: b.x, y: b.y, width: b.width, height: b.height },
        color: s.color,
        background: s.backgroundColor,
      })
    }
    const rootStyle = getComputedStyle(document.documentElement)
    const tokenRgb = (key) => {
      const v = rootStyle.getPropertyValue(key).trim()
      return v ? rgba(v).slice(0, 3).map(Math.round) : null
    }
    const shellStyle = getComputedStyle(
      document.querySelector(".v2-product-shell")
    )
    // The notification backdrop intercepts pointer hit tests while the bell
    // remains visible above the panel; assess its active ink pair explicitly.
    const controlPair = (query) => {
      const el = document.querySelector(query)
      if (!el || !el.getBoundingClientRect().width) return null
      const style = getComputedStyle(el)
      let bg = [0, 0, 0, 0]
      for (let n = el; n; n = n.parentElement)
        bg = over(bg, rgba(getComputedStyle(n).backgroundColor))
      bg = over(bg, [255, 255, 255, 1])
      const fg = over(rgba(style.color), bg),
        a = lum(fg),
        b = lum(bg)
      return {
        foreground: fg.slice(0, 3).map(Math.round),
        background: bg.slice(0, 3).map(Math.round),
        contrast: Number(
          ((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)).toFixed(2)
        ),
        required:
          el.classList.contains("has-count") ||
          el.getAttribute("role") === "menuitemradio"
            ? 4.5
            : 3,
        active: el.classList.contains("is-active"),
      }
    }
    const notificationControl = controlPair(".v2-card-indicator-toggle")
    const memorySelection = controlPair(
      '.v2-shell-header:has([aria-controls="v2-header-memory-drawer"][aria-expanded="true"]) .v2-header-memory-drawer [role="menuitemradio"][aria-checked="true"]'
    )
    const modelDiagnostics = [
      ...document.querySelectorAll("button,span,strong,div"),
    ]
      .filter((el) =>
        [...el.childNodes].some(
          (n) =>
            n.nodeType === Node.TEXT_NODE && n.textContent.trim() === "GPT-5.5"
        )
      )
      .map((el) => ({
        selector: selector(el),
        color: getComputedStyle(el).color,
        bounds: el.getBoundingClientRect().toJSON(),
        ancestors: [
          el.parentElement,
          el.parentElement?.parentElement,
          el.parentElement?.parentElement?.parentElement,
          el.parentElement?.parentElement?.parentElement?.parentElement,
        ]
          .filter(Boolean)
          .map((n) => ({
            selector: selector(n),
            scrollTop: n.scrollTop,
            overflow: getComputedStyle(n).overflow,
            bounds: n.getBoundingClientRect().toJSON(),
          })),
      }))
    const scopeRoles = Object.fromEntries(
      [
        "--v2-canvas",
        "--v2-ink",
        "--v2-surface",
        "--v2-muted",
        "--v2-floating-menu-surface",
      ].map((key) => [
        key,
        rgba(shellStyle.getPropertyValue(key).trim())
          .slice(0, 3)
          .map(Math.round),
      ])
    )
    return {
      checked,
      complexSkipped,
      failures,
      iconFailures,
      review,
      geometry,
      overflow: {
        viewport: innerWidth,
        document: document.documentElement.scrollWidth,
      },
      roles: Object.fromEntries(
        [
          "--background",
          "--foreground",
          "--card",
          "--popover",
          "--popover-foreground",
          "--ditto-canvas",
          "--ditto-ink",
        ].map((key) => [key, tokenRgb(key)])
      ),
      scopeRoles,
      modelDiagnostics,
      notificationControl,
      memorySelection,
      domTheme: document.documentElement.getAttribute("data-theme"),
      kitTheme: document.documentElement.getAttribute("data-ditto-theme"),
      mode: document.documentElement.getAttribute("data-ditto-mode"),
    }
  })
}
async function snapshot(page, viewport, theme, state) {
  if (
    process.env.BRAND_AUDIT_STATES &&
    !process.env.BRAND_AUDIT_STATES.split(",").includes(state)
  )
    return
  await page.waitForTimeout(140)
  const scan = await inspect(page)
  const path = resolve(output, `${viewport}-${theme}-${state}.png`)
  await page.screenshot({ path, fullPage: false })
  const semanticFailures = []
  if (scan.memorySelection && scan.memorySelection.contrast < 4.45)
    semanticFailures.push("Selected memory row must retain readable ink")
  if (
    scan.notificationControl &&
    scan.notificationControl.contrast < scan.notificationControl.required - 0.05
  )
    semanticFailures.push(
      "Notification bell/count must contrast with its visible selected background"
    )
  if (
    state === "settings-models" &&
    scan.modelDiagnostics.some((model) => model.bounds.width < 40)
  )
    semanticFailures.push(
      "Recommended model name must retain visible width beside status badges"
    )
  const equal = (actual, expected) =>
    JSON.stringify(actual) === JSON.stringify(expected)
  if (
    theme === "high-contrast" &&
    (!equal(scan.scopeRoles["--v2-canvas"], [255, 255, 255]) ||
      !equal(scan.scopeRoles["--v2-ink"], [0, 0, 0]))
  )
    semanticFailures.push(
      "High contrast must propagate white canvas and black ink into the V2 shell"
    )
  if (
    theme === "midnight" &&
    (!equal(scan.scopeRoles["--v2-canvas"], scan.roles["--background"]) ||
      scan.scopeRoles["--v2-canvas"].some((channel) => channel > 8))
  )
    semanticFailures.push(
      "Midnight must propagate its deeper neutral canvas into the V2 shell"
    )
  if (
    theme.startsWith("custom-") &&
    (!equal(scan.scopeRoles["--v2-canvas"], scan.roles["--background"]) ||
      !equal(scan.scopeRoles["--v2-ink"], scan.roles["--foreground"]))
  )
    semanticFailures.push(
      "Custom palette background/text must propagate into the V2 shell"
    )
  if (scan.overflow.document > scan.overflow.viewport + 1)
    semanticFailures.push("Document exceeds viewport width")
  const result = {
    viewport,
    theme,
    state,
    screenshot: path,
    semanticFailures,
    capturedAt: new Date().toISOString(),
    ...scan,
  }
  const previous = results.findIndex(
    (r) => r.viewport === viewport && r.theme === theme && r.state === state
  )
  if (previous >= 0) results.splice(previous, 1)
  results.push(result)
  if (
    scan.failures.length ||
    scan.iconFailures.length ||
    semanticFailures.length
  )
    console.log(
      JSON.stringify({
        viewport,
        theme,
        state,
        failures: scan.failures.slice(0, 5),
        iconFailures: scan.iconFailures.slice(0, 5),
        semanticFailures,
      })
    )
  await writeFile(
    resolve(output, "report.json"),
    JSON.stringify(results, null, 2)
  )
}
async function closeOverlays(page) {
  for (const selector of [
    '.v2-create-sheet button[aria-label="Close"]',
    'button[aria-label="Close search"]',
    '#v2-mobile-sidebar button[aria-label="Close sidebar"]',
    '#v2-mobile-sidebar button[aria-label="Close settings navigation"]',
  ]) {
    const close = page.locator(selector).first()
    if (await close.isVisible()) {
      try {
        await close.click({ timeout: 1500 })
      } catch (error) {
        // Create can already be dismissing its parent drawer. A detached
        // close button means that cleanup succeeded; a visible one is a bug.
        if (await close.isVisible()) throw error
      }
      await close.waitFor({ state: "hidden" })
    }
  }
  await page.keyboard.press("Escape")
  await page.waitForTimeout(200)
}

async function auditTheme(viewport, theme) {
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    reducedMotion: "reduce",
  })
  const page = await context.newPage()
  page.setDefaultTimeout(15000)
  await page.goto(url, { waitUntil: "domcontentloaded" })
  await page.waitForFunction(
    () =>
      !!window.__dittoSimulator && !!document.querySelector("#main-content"),
    { timeout: 45000 }
  )
  try {
    // Vite initializes Pulse before the simulator preset. Keep its debug
    // annotations out of product screenshots and contrast measurements.
    await page.evaluate(() => {
      const controller = window.__SOLID_PULSE__?.controller
      if (controller)
        for (const feature of Object.keys(controller.snapshotFeatures()))
          controller.setFeature(feature, false)
    })
    await closeOverlays(page)
    await page.emulateMedia({
      colorScheme:
        theme === "system-dark" || theme === "custom-dark" ? "dark" : "light",
      reducedMotion: "reduce",
    })
    await page.evaluate(() =>
      window.__dittoSimulator.openSettingsTab("preferences")
    )
    await page
      .locator(".v2-personalization-primary-themes")
      .waitFor({ state: "visible" })
    const value = theme.startsWith("system-")
      ? "system"
      : theme.startsWith("custom-")
        ? "custom"
        : theme
    if (!["system", "light", "dark"].includes(value)) {
      const details = page.locator("details.v2-personalization-advanced")
      if (
        !(await details.getAttribute("open")) &&
        !(await details.evaluate((el) => el.open))
      )
        await details.locator("summary").click()
    }
    await page.locator(`[role="radio"][data-value="${value}"]`).click()
    if (theme.startsWith("custom-")) {
      const palette =
        theme === "custom-dark"
          ? {
              Background: "#101418",
              Text: "#f3f5f7",
              Card: "#1a2027",
              Primary: "#eaf0f6",
              "Primary text": "#101418",
              Secondary: "#252e37",
              Muted: "#303b46",
              Accent: "#455769",
              Border: "#617384",
            }
          : {
              Background: "#f7f4ef",
              Text: "#22262b",
              Card: "#ffffff",
              Primary: "#293d52",
              "Primary text": "#ffffff",
              Secondary: "#ece7de",
              Muted: "#e1dbd1",
              Accent: "#c6d9e5",
              Border: "#8e969e",
            }
      for (const [label, color] of Object.entries(palette)) {
        await page
          .locator(".v2-personalization-palette")
          .getByLabel(label, { exact: true })
          .fill(color)
      }
    }
    await page.waitForTimeout(250)
    await page.locator(".settings-surface-scroll").evaluate((el) => {
      el.scrollTop = 0
    })
    await snapshot(page, viewport.id, theme, "preferences")
    for (const tab of ["general", "models", "mcp", "apps"]) {
      await page.evaluate(
        (tab) => window.__dittoSimulator.openSettingsTab(tab),
        tab
      )
      await page.waitForTimeout(250)
      await page.evaluate(() => {
        const el = document.querySelector(".settings-surface-scroll")
        if (el) el.scrollTop = 0
      })
      await snapshot(page, viewport.id, theme, `settings-${tab}`)
    }
    await page.evaluate(() => window.__dittoSimulator.openNewChat())
    await page.waitForTimeout(230)
    await snapshot(page, viewport.id, theme, "chats")
    await page.evaluate(async () => {
      const { upsertV2Notification } =
        await import("/src/components/v2/v2Notifications.ts")
      upsertV2Notification({
        id: "audit-approval",
        kind: "tool_approval",
        title: "Approval needed: Update draft",
        body: "Review the requested draft update before allowing the tool.",
        severity: "warning",
        approvalId: "audit-approval",
        approvalTool: "update_draft",
        timestamp: Date.now(),
      })
    })
    await page.locator(".v2-card-indicator-toggle").click()
    await page
      .getByRole("dialog", { name: "Notifications", exact: true })
      .waitFor({ state: "visible" })
    await snapshot(page, viewport.id, theme, "notifications")
    await page
      .getByRole("button", { name: "Allow update_draft", exact: true })
      .hover()
    await snapshot(page, viewport.id, theme, "notifications-hover")
    await closeOverlays(page)
    if (process.env.BRAND_AUDIT_STATES?.split(",").includes("memory-drawer")) {
      await page.getByRole("button", { name: /^Memory: Main memory/ }).click()
      await page
        .locator(".v2-header-memory-drawer")
        .waitFor({ state: "visible" })
      await snapshot(page, viewport.id, theme, "memory-drawer")
      await closeOverlays(page)
    }
    await page.evaluate(() =>
      window.__dittoSimulator.openThread("sim-history-long")
    )
    await page
      .locator("[data-message-id]")
      .first()
      .waitFor({ state: "attached", timeout: 10000 })
    await snapshot(page, viewport.id, theme, "conversation")
    await page.evaluate(() => window.__dittoSimulator.openFilesSurface())
    await page.waitForTimeout(300)
    await snapshot(page, viewport.id, theme, "files")
    await page
      .getByRole("button", { name: "Expand notes", exact: true })
      .first()
      .click()
    await snapshot(page, viewport.id, theme, "files-folder")
    await page.getByRole("button", { name: /Filter and sort files\./ }).click()
    await snapshot(page, viewport.id, theme, "files-filter")
    if (process.env.BRAND_AUDIT_STATES?.split(",").includes("files-empty")) {
      await page
        .locator(".v2-file-filter-agent-list label")
        .filter({ hasText: "Launch" })
        .first()
        .click()
      await page
        .locator(".v2-file-filter-source-list")
        .getByRole("button", { name: "Shared with me", exact: true })
        .click()
      await closeOverlays(page)
      await snapshot(page, viewport.id, theme, "files-empty")
    }
    await closeOverlays(page)
    await page.evaluate(async () => {
      const home = await import("/src/hooks/useHomeScreen.ts")
      home.requestFriends()
    })
    await page.waitForTimeout(300)
    await snapshot(page, viewport.id, theme, "social")
    await page
      .locator(".v2-person-row")
      .filter({ hasText: "Jordan" })
      .first()
      .click()
    await snapshot(page, viewport.id, theme, "friend-detail")
    await page.evaluate(async () => {
      const home = await import("/src/hooks/useHomeScreen.ts")
      home.requestAgentTasks()
    })
    await page.waitForTimeout(250)
    await snapshot(page, viewport.id, theme, "tasks")
    await page.evaluate(async () => {
      const home = await import("/src/hooks/useHomeScreen.ts")
      home.requestTemporaryChats()
    })
    await page.waitForTimeout(200)
    await snapshot(page, viewport.id, theme, "temporary")
    await page.evaluate(() => window.__dittoSimulator.openNewChat())
    await page.waitForTimeout(120)
    if (viewport.id === "mobile")
      await page
        .getByRole("button", { name: "Open profile menu", exact: true })
        .click()
    const create = page.getByRole("button", { name: "Create", exact: true })
    if (await create.count()) {
      await create.first().click()
      await snapshot(page, viewport.id, theme, "create")
      await closeOverlays(page)
    }
    await closeOverlays(page)
    await page
      .locator(".v2-shell-header")
      .getByRole("button", { name: "Search everything", exact: true })
      .click()
    await page.waitForTimeout(200)
    await snapshot(page, viewport.id, theme, "quick-search")
    await page
      .getByRole("textbox", {
        name: "Search agents, settings, and features",
        exact: true,
      })
      .fill("nonexistent-theme-audit-result")
    await page.waitForTimeout(600)
    await snapshot(page, viewport.id, theme, "quick-search-empty")
    await closeOverlays(page)
    if (viewport.id === "mobile")
      await page
        .getByRole("button", { name: "Open profile menu", exact: true })
        .click()
    const menu = page.getByRole("button", {
      name: "Chats sidebar options",
      exact: true,
    })
    if (await menu.count()) {
      await menu.first().click()
      await snapshot(page, viewport.id, theme, "popover")
      await closeOverlays(page)
    }
    console.log(`DONE ${viewport.id} ${theme}`)
    await writeFile(
      resolve(output, `${viewport.id}-${theme}-complete.json`),
      JSON.stringify({
        theme,
        viewport: viewport.id,
        completedAt: new Date().toISOString(),
        states: results
          .filter(
            (result) =>
              result.viewport === viewport.id && result.theme === theme
          )
          .map((result) => result.state),
      })
    )
  } finally {
    await context.close()
  }
}
for (const viewport of process.env.BRAND_AUDIT_GALLERY_ONLY ? [] : viewports) {
  for (const theme of themes) {
    if (process.env.BRAND_AUDIT_RESUME) {
      try {
        const completed = JSON.parse(
          await readFile(
            resolve(output, `${viewport.id}-${theme}-complete.json`),
            "utf8"
          )
        )
        if (
          requiredStates.every((state) => completed.states?.includes(state))
        ) {
          console.log(`SKIP ${viewport.id} ${theme}`)
          continue
        }
      } catch {}
    }
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        await auditTheme(viewport, theme)
        break
      } catch (error) {
        console.error(
          `RETRY ${viewport.id} ${theme} ${attempt}: ${error.message}`
        )
        if (attempt === 3) throw error
      }
    }
  }
}
if (process.env.BRAND_AUDIT_GALLERY_ONLY) {
  const galleryPage = await browser.newPage({
    viewport: { width: 1200, height: 1000 },
  })
  for (const state of ["friend-detail", "files-folder", "preferences"]) {
    const entries = results.filter(
      (r) =>
        r.state === state &&
        /^(carbon|parchment|signal|vermilion|tide)-/.test(r.theme)
    )
    const html = `<!doctype html><meta charset="utf-8"><title>Ditto theme audit: ${state}</title><style>body{margin:0;padding:16px;font:14px system-ui;background:#e2e5e9;color:#111}h1{font-size:20px}.grid{display:grid;grid-template-columns:repeat(5,1fr);gap:12px}figure{margin:0;min-width:0}img{display:block;width:100%;height:auto;border:1px solid #aab0b8;box-sizing:border-box}figcaption{padding:7px 0;font-weight:600}</style><h1>${entries[0]?.viewport} · ${state} · all ten kit palettes</h1><div class="grid">${entries.map((r) => `<figure><img src="${r.screenshot}"><figcaption>${r.theme}</figcaption></figure>`).join("")}</div>`
    const path = resolve(output, `contact-sheet-${state}.html`)
    await writeFile(path, html)
    await galleryPage.goto(`file://${path}`)
    await galleryPage
      .locator("img")
      .evaluateAll((images) =>
        Promise.all(images.map((image) => image.decode()))
      )
    await galleryPage.screenshot({
      path: resolve(output, `contact-sheet-${state}.png`),
      fullPage: true,
    })
  }
  await galleryPage.close()
}
await browser.close()
console.log(`Audit completed: ${results.length} views at ${output}`)
if (
  !process.env.BRAND_AUDIT_GALLERY_ONLY &&
  results.some(
    (result) =>
      result.semanticFailures?.length ||
      result.failures.length ||
      result.iconFailures.length
  )
)
  process.exitCode = 1
