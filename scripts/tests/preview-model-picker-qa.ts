#!/usr/bin/env bun
/**
 * Model picker QA against a deployed preview, in real Chromium: sign in with a
 * preview test account and exercise the unified ModelPicker end to end —
 * quick picker (no provider tabs / no Ditto Picks / no Options menu, product-line
 * quick picks + line view, key popover, routing spectrum, Reasoning popover
 * slider, select without losing scroll position,
 * Fusion panel), persistence across reload, a chat turn in single mode and in
 * Fusion mode, and a new agent with its own model policy.
 *
 * Usage:
 *   PLAYWRIGHT_BASE_URL=https://<preview>.web.app \
 *   VITE_TEST_EMAIL=pr<N>-hero@preview-test.heyditto.ai \
 *   VITE_TEST_PASSWORD=<from the preview-test-accounts PR comment> \
 *   bun run test:preview-model-picker-qa
 *
 * Optional: QA_HEADLESS=0 (headed Chrome), QA_SKIP_CHAT=1 (no LLM turns),
 * QA_SCREENSHOT_DIR (default /tmp/model-picker-qa), QA_HOST_RESOLVER_RULES.
 * Prints one JSON line per check and a final summary; exits non-zero on any
 * failed check.
 */
import { mkdirSync } from "node:fs"
import { chromium, type Locator, type Page } from "playwright"

const baseURL = process.env.PLAYWRIGHT_BASE_URL
const email = process.env.VITE_TEST_EMAIL
const password = process.env.VITE_TEST_PASSWORD
const headless = process.env.QA_HEADLESS !== "0"
const skipChat = process.env.QA_SKIP_CHAT === "1"
const shotDir = process.env.QA_SCREENSHOT_DIR ?? "/tmp/model-picker-qa"
const resolverRules = process.env.QA_HOST_RESOLVER_RULES

if (!baseURL || !email || !password) {
  console.error(
    "PLAYWRIGHT_BASE_URL, VITE_TEST_EMAIL and VITE_TEST_PASSWORD are required"
  )
  process.exit(2)
}
mkdirSync(shotDir, { recursive: true })

type Check = { name: string; ok: boolean; detail?: string }
const checks: Check[] = []
function record(name: string, ok: boolean, detail?: string) {
  checks.push({ name, ok, detail })
  console.log(JSON.stringify({ check: name, ok, detail }))
}
async function step(name: string, fn: () => Promise<string | void>) {
  try {
    const detail = await fn()
    record(name, true, detail ?? undefined)
  } catch (error) {
    record(name, false, error instanceof Error ? error.message : String(error))
    await page
      .screenshot({ path: `${shotDir}/fail-${slug(name)}.png` })
      .catch(() => {})
    // Leave the page usable for the next step.
    for (let i = 0; i < 3; i += 1) {
      const open = await page
        .locator('[data-slot="dialog-overlay"], [data-modal-root]')
        .count()
      if (!open) break
      await page.keyboard.press("Escape")
      await page.waitForTimeout(400)
    }
  }
}
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-")
const expect = (cond: unknown, message: string) => {
  if (!cond) throw new Error(message)
}

// ---------------------------------------------------------------------------
// Login helpers (same flow as preview-ws-smoke.ts)
// ---------------------------------------------------------------------------
async function dismissBlockingOverlays(page: Page): Promise<void> {
  await page
    .locator(
      '[data-slot="dialog-overlay"], #onboarding-combined-acknowledgement'
    )
    .first()
    .waitFor({ timeout: 4_000 })
    .catch(() => {})
  let clearChecks = 0
  for (let attempt = 0; attempt < 12; attempt += 1) {
    await acceptTermsIfShown(page)
    await completeOnboardingIfShown(page)
    const overlays = await page.locator('[data-slot="dialog-overlay"]').count()
    if (overlays === 0) {
      if (++clearChecks >= 2) return
      await page.waitForTimeout(700)
      continue
    }
    clearChecks = 0
    const close = page.getByRole("button", {
      name: /^(Close|Dismiss|Got it|Continue|Skip|Not now|Maybe later)$/,
    })
    if (await close.count()) {
      await close
        .first()
        .click({ force: true, timeout: 2_000 })
        .catch(() => {})
    } else {
      await page.keyboard.press("Escape")
    }
    await page.waitForTimeout(500)
  }
}

async function completeOnboardingIfShown(page: Page): Promise<void> {
  const consent = page.locator("#onboarding-combined-acknowledgement")
  if (!(await consent.count())) return
  if (!(await consent.isChecked())) await consent.check({ force: true })
  const agree = page.getByRole("button", { name: "Agree and Continue" })
  const visible = await agree
    .waitFor({ state: "visible", timeout: 5_000 })
    .then(() => true)
    .catch(() => false)
  if (!visible) return
  await page.waitForFunction(
    () =>
      !Array.from(document.querySelectorAll("button")).find(
        (b) => b.textContent?.trim() === "Agree and Continue" && b.disabled
      ),
    undefined,
    { timeout: 5_000 }
  )
  await agree.click()
  await page.waitForTimeout(1_000)
}

async function acceptTermsIfShown(page: Page): Promise<void> {
  const dialog = page
    .getByRole("alertdialog")
    .filter({ hasText: "Terms of Service" })
  if (!(await dialog.count())) return
  await page.evaluate(() => {
    const input = document.querySelector<HTMLInputElement>(
      "#tos-age-acknowledgement"
    )
    if (!input) return
    input.checked = true
    input.dispatchEvent(new Event("input", { bubbles: true }))
    input.dispatchEvent(new Event("change", { bubbles: true }))
  })
  const accept = page.getByRole("button", { name: "Accept" })
  await accept.waitFor({ state: "visible", timeout: 5_000 })
  await page.waitForFunction(
    () =>
      !Array.from(document.querySelectorAll("button")).find(
        (b) => b.textContent?.trim() === "Accept" && b.disabled
      ),
    undefined,
    { timeout: 5_000 }
  )
  await accept.evaluate((b) => (b as HTMLButtonElement).click())
  await page.waitForTimeout(500)
}

// ---------------------------------------------------------------------------
// Picker helpers
// ---------------------------------------------------------------------------
const composer = () =>
  page
    .locator(
      'textarea[placeholder*="Message"], textarea[placeholder*="typing"]'
    )
    .first()
const modelChip = () =>
  page.locator('[data-testid="model-button-slot"] button').first()
const quickPicker = () => page.locator("[data-model-switch-modal]")

async function openQuickPicker(): Promise<Locator> {
  if (!(await quickPicker().count())) {
    await modelChip().click()
  }
  const root = quickPicker()
  await root.waitFor({ state: "visible", timeout: 15_000 })
  await root
    .locator('[data-testid="model-row"]')
    .first()
    .waitFor({ timeout: 30_000 })
  return root
}

async function closeQuickPicker() {
  const done = quickPicker().locator("[data-model-switch-done]")
  if (await done.count()) await done.click()
  else await page.keyboard.press("Escape")
  await quickPicker()
    .waitFor({ state: "hidden", timeout: 10_000 })
    .catch(() => {})
}

/** Accept the expensive-model / data-policy confirmations if one opened. */
async function acceptModelConfirmations() {
  // The data-policy / expensive-model confirmations open a beat after the
  // click (they wait on the acknowledgements query), so poll briefly.
  for (let i = 0; i < 3; i += 1) {
    const confirm = page.getByRole("button", { name: /^Use model$/i })
    const appeared = await confirm
      .first()
      .waitFor({ state: "visible", timeout: i === 0 ? 2_500 : 800 })
      .then(() => true)
      .catch(() => false)
    if (!appeared) return
    await confirm.first().click()
    await page.waitForTimeout(500)
  }
}

async function selectedFamilyName(root: Locator): Promise<string> {
  const selected = root.locator(
    '[data-testid="model-row"][data-selected="true"]'
  )
  if (!(await selected.count())) return ""
  return await rowModelName(selected.first())
}

async function rowModelName(row: Locator): Promise<string> {
  const named = row.locator("[data-model-name]").first()
  if (!(await named.count())) return ""
  return (await named.getAttribute("data-model-name")) ?? ""
}

/** Wait until the (eagerly paged) catalog stops adding rows. */
async function waitForRowsToSettle(root: Locator, quietMs = 1_500) {
  let last = -1
  let quietSince = Date.now()
  const deadline = Date.now() + 45_000
  while (Date.now() < deadline) {
    const count = await root.locator('[data-testid="model-row"]').count()
    if (count !== last) {
      last = count
      quietSince = Date.now()
    } else if (Date.now() - quietSince >= quietMs) {
      return count
    }
    await page.waitForTimeout(250)
  }
  return last
}

async function sendAndAwaitReply(prompt: string, timeoutMs = 150_000) {
  const pairsBefore = await page.locator(".message-pair").count()
  const box = composer()
  await box.click()
  await box.pressSequentially(prompt, { delay: 5 })
  const send = page.locator('button[aria-label="Send message"]')
  if ((await send.count()) && (await send.first().isEnabled())) {
    await send.first().click()
  } else {
    await box.press("Enter")
  }
  // a new pair appears immediately with the user's text; the reply is done
  // when that pair has streamed (data-streaming cleared) and grew past the
  // prompt itself.
  await page.waitForFunction(
    ({ before, promptLength }) => {
      const pairs = document.querySelectorAll<HTMLElement>(".message-pair")
      if (pairs.length <= before) return false
      const last = pairs[pairs.length - 1]
      if (last.dataset.streaming === "true") return false
      const text = last.innerText ?? ""
      const typing = document.body.innerText?.includes("Ditto is typing")
      return text.trim().length > promptLength + 15 && !typing
    },
    { before: pairsBefore, promptLength: prompt.length },
    { timeout: timeoutMs }
  )
  const last = page.locator(".message-pair").last()
  const text = (await last.innerText()).trim()
  const reply = text.startsWith(prompt)
    ? text.slice(prompt.length).trim()
    : text
  return reply.replace(/\s+/g, " ").slice(0, 200)
}

// ---------------------------------------------------------------------------
const browser = await chromium.launch({
  headless,
  channel: process.env.QA_CHROME_CHANNEL,
  args: resolverRules ? [`--host-resolver-rules=${resolverRules}`] : [],
})
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
const usageModels: string[] = []
page.on("response", async (response) => {
  // The terminal token-usage event names the model that answered.
  if (!response.url().includes("/api/v2/prompt")) return
  try {
    const text = await response.text()
    for (const m of text.matchAll(/"model"\s*:\s*"([^"]+)"/g)) {
      usageModels.push(m[1])
    }
  } catch {
    /* streamed bodies may be unavailable */
  }
})

let newAgentThreadModel = ""
try {
  await step("login", async () => {
    await page.goto(baseURL, { waitUntil: "domcontentloaded" })
    await page.locator("#login-email").waitFor({ timeout: 30_000 })
    await page.fill("#login-email", email)
    await page.fill("#login-password", password)
    await page.locator('form button[type="submit"]').first().click()
    await page.locator("textarea").first().waitFor({ timeout: 60_000 })
    await dismissBlockingOverlays(page)
    await composer().waitFor({ timeout: 30_000 })
    return `signed in as ${email}`
  })

  await step("quick picker opens from the composer chip", async () => {
    const root = await openQuickPicker()
    const rows = await root.locator('[data-testid="model-row"]').count()
    expect(rows >= 5, `expected ≥5 model rows, got ${rows}`)
    const agent = await root.getAttribute("data-model-policy-agent")
    await page.screenshot({ path: `${shotDir}/01-quick-picker.png` })
    return `${rows} rows, bound to agent "${agent}"`
  })

  await step("no provider tabs and no Ditto Picks", async () => {
    const root = await openQuickPicker()
    const tabs = await root.locator('[role="tablist"]').count()
    expect(tabs === 0, `found ${tabs} tablist(s) in the picker`)
    const text = (await root.textContent()) ?? ""
    expect(!/Ditto Picks/i.test(text), "picker still mentions Ditto Picks")
    expect(
      !/Latest Models/i.test(text),
      "picker still has a Latest Models section"
    )
    const controls = await root.locator("[data-model-picker-controls]").count()
    expect(controls === 1, "picker controls row missing")
    const primary = await root.locator("[data-model-picker-primary]").count()
    expect(primary === 1, "search / Keys / Fusion row missing")
    const options = await root
      .locator("[data-model-picker-options-toggle]")
      .count()
    expect(options === 0, "picker still has an Options toggle")
    expect(
      !/Changes are saved as you go/i.test(text),
      "footer still says changes are saved as you go"
    )
    // Row 1 and row 2 controls are all visible without opening anything.
    for (const selector of [
      "[data-key-selector-trigger]",
      "[data-fusion-toggle]",
      "[data-routing-spectrum]",
      "[data-model-switch-done]",
    ]) {
      expect(
        await root.locator(selector).first().isVisible(),
        `${selector} is not visible`
      )
    }
  })

  await step(
    "quick picks are product lines (Ditto default, GPT, Claude, Gemini, ...)",
    async () => {
      const root = await openQuickPicker()
      const chips = root.locator("[data-easy-mode-chip]")
      const ids = await chips.evaluateAll((els) =>
        els.map((el) => el.getAttribute("data-easy-mode-chip"))
      )
      for (const id of [
        "ditto-default",
        "line:GPT",
        "line:Claude",
        "line:Gemini",
      ]) {
        expect(ids.includes(id), `chip ${id} missing: ${ids.join(",")}`)
      }
      expect(
        !ids.some((id) => id?.startsWith("latest-")),
        `old "Latest X" chips still present: ${ids.join(",")}`
      )
      // Read the visible label span: textContent would also include the
      // vendor icon's accessible name ("OpenAIGPT").
      const labels = await chips.evaluateAll((els) =>
        els.map(
          (el) =>
            el
              .querySelector("[data-easy-mode-chip-label]")
              ?.textContent?.trim() ?? ""
        )
      )
      expect(
        labels.some((label) => label === "GPT"),
        `GPT chip should read exactly "GPT": ${labels.join(" | ")}`
      )
      // One chip per line: a maker's sub-brands are consolidated, and two
      // vendors never produce two chips with the same name.
      const lineLabels = labels.filter((label, i) =>
        ids[i]?.startsWith("line:")
      )
      const duplicates = lineLabels.filter(
        (label, i) => lineLabels.indexOf(label) !== i
      )
      expect(
        duplicates.length === 0,
        `duplicate line chips: ${duplicates.join(", ")}`
      )
      for (const dropped of ["Mixtral", "Ministral", "Magistral", "o-series"]) {
        expect(
          !lineLabels.includes(dropped),
          `"${dropped}" should be folded into its maker's chip: ${lineLabels.join(" | ")}`
        )
      }
      return ids.join(", ")
    }
  )

  await step("every line chip has models behind it", async () => {
    // The index is built from every catalog the platform can see, so a chip
    // taken from it alone could open onto an empty list.
    const root = await openQuickPicker()
    await waitForRowsToSettle(root)
    const lineIds = await root
      .locator("[data-easy-mode-chip]")
      .evaluateAll((els) =>
        els
          .map((el) => el.getAttribute("data-easy-mode-chip") ?? "")
          .filter((id) => id.startsWith("line:"))
      )
    expect(lineIds.length > 0, "no line chips at all")
    const empty: string[] = []
    for (const id of lineIds) {
      const line = id.slice("line:".length)
      await root.locator(`[data-easy-mode-chip="${id}"]`).click()
      const view = root.locator(`[data-line-view="${line}"]`)
      await view.waitFor({ state: "visible", timeout: 10_000 })
      const rows = await view
        .locator('[data-testid="model-row"]')
        .count()
        .catch(() => 0)
      if (rows === 0) empty.push(line)
      await view.locator("[data-line-back]").click()
      await page.waitForTimeout(120)
    }
    expect(empty.length === 0, `dead chips with no models: ${empty.join(", ")}`)
    return `${lineIds.length} line chips, all non-empty`
  })

  await step("line view shows the latest family first", async () => {
    const root = await openQuickPicker()
    await waitForRowsToSettle(root)
    const list = root.locator("[data-model-list-scroll]").first()
    await list.evaluate((el) => {
      el.scrollTop = Math.min(el.scrollHeight - el.clientHeight, 300)
    })
    const scrollBefore = await list.evaluate((el) => el.scrollTop)
    await root.locator('[data-easy-mode-chip="line:GPT"]').click()
    const view = root.locator('[data-line-view="GPT"]')
    try {
      await view.waitFor({ state: "visible", timeout: 10_000 })
      await view.locator('[data-testid="model-row"]').first().waitFor({
        timeout: 15_000,
      })
      const sections = await view
        .locator("[data-line-section]")
        .evaluateAll((els) =>
          els.map((el) => ({
            id: el.getAttribute("data-line-section"),
            family: el.getAttribute("data-family-key") ?? "",
            title: el.querySelector("h4")?.textContent?.trim() ?? "",
            rows: el.querySelectorAll('[data-testid="model-row"]').length,
          }))
        )
      expect(sections.length >= 2, `only ${sections.length} GPT sections`)
      expect(sections[0].id === "latest", `first section is ${sections[0].id}`)
      expect(/^Latest/.test(sections[0].title), `title "${sections[0].title}"`)
      expect(sections[0].rows >= 1, "Latest section has no rows")
      // Backend-independent check: the first section is the highest
      // generation and generations never increase down the view. The
      // generation is the trailing key segment ("6", "5.6", "4o" -> 4, a bare
      // "gpt" -> 0).
      const generation = (key: string) => {
        const tail = key.split("/").pop()?.split("-").pop() ?? ""
        const value = Number.parseFloat(tail)
        return Number.isFinite(value) ? value : 0
      }
      const generations = sections.map((s) => generation(s.family))
      const order = sections.map((s) => s.family).join(" > ")
      expect(
        generations[0] === Math.max(...generations),
        `Latest is not the highest generation: ${order}`
      )
      for (let i = 1; i < generations.length; i += 1) {
        expect(
          generations[i - 1] >= generations[i],
          `families out of order: ${order}`
        )
      }
      // The line view scrolls on its own when it overflows.
      const lineScroll = await view.evaluate((el) => {
        el.scrollTop = 200
        return {
          top: el.scrollTop,
          overflows: el.scrollHeight > el.clientHeight,
        }
      })
      expect(
        !lineScroll.overflows || lineScroll.top > 0,
        "line view overflows but does not scroll"
      )
      await page.screenshot({ path: `${shotDir}/02b-line-view.png` })
      return sections.map((s) => `${s.title} (${s.rows})`).join(", ")
    } finally {
      // Always return to the main list so later steps operate on it.
      const back = root.locator("[data-line-back]")
      if (await back.count()) {
        await back.click()
        await view.waitFor({ state: "hidden", timeout: 5_000 }).catch(() => {})
        const scrollAfter = await list.evaluate((el) => el.scrollTop)
        expect(
          scrollAfter === scrollBefore,
          `main list scroll changed ${scrollBefore} -> ${scrollAfter}`
        )
      }
    }
  })

  await step(
    "key icon opens the BYOK popover with ALL + per-provider toggles",
    async () => {
      const root = await openQuickPicker()
      const trigger = root.locator("[data-key-selector-trigger]").first()
      await trigger.click()
      const pop = page.locator("[data-key-selector-popover]")
      await pop.waitFor({ state: "visible", timeout: 5_000 })
      const all = await pop.locator("[data-key-selector-all]").count()
      await pop
        .locator("[data-key-selector-provider]")
        .first()
        .waitFor({ timeout: 20_000 })
      const providers = await pop
        .locator("[data-key-selector-provider]")
        .count()
      const stacking = await pop.evaluate((el) => {
        const r = el.getBoundingClientRect()
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + 12)
        return {
          onTop: !!hit && el.contains(hit),
          hit: hit
            ? `${hit.tagName}.${(hit as HTMLElement).className.split(" ")[0]}`
            : "none",
        }
      })
      expect(all === 1, "ALL toggle missing")
      expect(providers >= 3, `only ${providers} provider toggles`)
      expect(
        stacking.onTop,
        `popover renders behind the dialog (top-most element: ${stacking.hit})`
      )
      await page.screenshot({ path: `${shotDir}/02-key-popover.png` })
      await page.keyboard.press("Escape")
      await pop.waitFor({ state: "hidden", timeout: 5_000 }).catch(() => {})
      return `${providers} provider toggles`
    }
  )

  await step("Add key gives the whole row to a focused paste box", async () => {
    const root = await openQuickPicker()
    const trigger = root.locator("[data-key-selector-trigger]").first()
    await trigger.click()
    const pop = page.locator("[data-key-selector-popover]")
    await pop.waitFor({ state: "visible", timeout: 8_000 })
    await pop
      .locator("[data-key-selector-provider]")
      .first()
      .waitFor({ timeout: 20_000 })
    // The first row without a stored key: match the affordance by attribute
    // or by its label, so the step works against either build.
    const rowIndex = await pop.evaluate((el) => {
      const rows = Array.from(
        el.querySelectorAll("[data-key-selector-provider]")
      )
      return rows.findIndex(
        (r) =>
          r.querySelector("[data-provider-key-add]") ||
          Array.from(r.querySelectorAll("button")).some((b) =>
            /add key/i.test(b.textContent || "")
          )
      )
    })
    expect(rowIndex >= 0, "no provider row offers to add a key")
    const row = pop.locator("[data-key-selector-provider]").nth(rowIndex)
    const provider = (await row.innerText()).split("\n")[0]
    const before = await row.boundingBox()
    const addButton = row.locator("[data-provider-key-add]")
    if (await addButton.count()) await addButton.click()
    else await row.getByRole("button", { name: /add key/i }).click()
    const input = row.locator("[data-provider-key-input]")
    await input.waitFor({ timeout: 8_000 })
    const focused = await input.evaluate((el) => el === document.activeElement)
    const addGone = (await row.locator("[data-provider-key-add]").count()) === 0
    const after = await row.boundingBox()
    expect(focused, "the key input did not autofocus")
    expect(addGone, "the Add key button was not replaced in place")
    // A pasted key is assumed to be wanted, so the row is only the paste
    // box: no "Use" checkbox and no provider name competing for width.
    expect(
      (await row.locator("[data-provider-key-enable]").count()) === 0,
      "the removed Use checkbox is still rendered"
    )
    const rowText = (await row.innerText()).trim()
    expect(
      !/no key yet/i.test(rowText),
      `the editing row still shows its status text: ${rowText}`
    )
    const placeholder = await input.getAttribute("placeholder")
    expect(
      /^Paste .+ key$/.test(placeholder ?? ""),
      `paste box placeholder = ${placeholder}`
    )
    const inputBox = await input.boundingBox()
    const widthShare = (inputBox?.width ?? 0) / (after?.width ?? 1)
    expect(
      widthShare > 0.7,
      `paste box only spans ${Math.round(widthShare * 100)}% of the row`
    )
    expect(
      (after?.height ?? 0) - (before?.height ?? 0) < 28,
      `row grew by ${Math.round((after?.height ?? 0) - (before?.height ?? 0))}px`
    )
    await page.keyboard.press("Escape")
    await page.waitForTimeout(500)
    expect(
      (await row.locator("[data-provider-key-add]").count()) === 1,
      "Escape did not restore the Add key button"
    )
    await page.keyboard.press("Escape")
    await page.waitForTimeout(300)
    return `${provider}: inline, focused, ${Math.round(widthShare * 100)}% of the row, +${Math.round((after?.height ?? 0) - (before?.height ?? 0))}px`
  })

  await step("All keys toggles in place and costs one request", async () => {
    // The toggle is controlled by the agent policy, so a slow or duplicated
    // save shows up as a switch that lags the tap. One tap must flip the
    // label immediately and cost exactly one PUT (no confirming GET).
    const root = await openQuickPicker()
    const trigger = root.locator("[data-key-selector-trigger]").first()
    const labelBefore = (await trigger.innerText()).trim()
    await trigger.click()
    const pop = page.locator("[data-key-selector-popover]")
    await pop.waitFor({ state: "visible", timeout: 8_000 })
    // Kobalte keeps the real <input role="switch"> visually hidden (1px, clipped)
    // and paints `<div id="switch-*-control">` beside it, so clicking the input
    // times out — drive the control and read the state off the input.
    const master = pop
      .locator('[data-key-selector-all] [id$="-control"]')
      .first()
    await master.waitFor({ state: "visible", timeout: 8_000 })
    const switchState = () =>
      pop
        .locator("[data-key-selector-all] [role='switch']")
        .first()
        .getAttribute("aria-checked")
    const checkedBefore = await switchState()

    const policyRequests: string[] = []
    const onRequest = (request: {
      method: () => string
      url: () => string
    }) => {
      if (request.url().includes("/model-policy")) {
        policyRequests.push(request.method())
      }
    }
    page.on("request", onRequest)
    let flipMs = 0
    let labelAfter = labelBefore
    try {
      const started = Date.now()
      await master.click()
      while (Date.now() - started < 5_000) {
        labelAfter = (await trigger.innerText()).trim()
        if (labelAfter !== labelBefore) break
        await page.waitForTimeout(16)
      }
      flipMs = Date.now() - started
      await page.waitForTimeout(1_500)
    } finally {
      page.off("request", onRequest)
    }

    expect(
      labelAfter !== labelBefore,
      `the Keys button still reads "${labelBefore}" after toggling All keys`
    )
    expect(
      (await switchState()) !== checkedBefore,
      `the All keys switch stayed aria-checked=${checkedBefore}`
    )
    expect(flipMs < 500, `the toggle took ${flipMs}ms to show its new state`)
    const puts = policyRequests.filter((method) => method === "PUT").length
    const gets = policyRequests.filter((method) => method === "GET").length
    expect(puts === 1, `one tap sent ${puts} policy PUTs`)
    expect(gets === 0, `one tap also refetched the policy ${gets} time(s)`)

    // Put it back, and leave the popover closed.
    await master.click()
    await page.waitForTimeout(600)
    await page.keyboard.press("Escape")
    await page.waitForTimeout(300)
    return `"${labelBefore}" → "${labelAfter}" in ${flipMs}ms, ${puts} PUT / ${gets} GET`
  })

  await step("tier pills run cheapest → most expensive", async () => {
    const root = await openQuickPicker()
    await waitForRowsToSettle(root)
    // The first family with more than one tier pill; its pills must be
    // ordered by what they cost, which is only readable one at a time from
    // the row's own price line.
    const rowIndex = await root
      .locator('[data-testid="model-row"]')
      .evaluateAll((els) =>
        els.findIndex(
          (el) => el.querySelectorAll("[data-model-flavor]").length > 1
        )
      )
    expect(rowIndex >= 0, "no family row has more than one tier pill")
    const row = root.locator('[data-testid="model-row"]').nth(rowIndex)
    const family = await row.getAttribute("data-family-id")
    const pills = row.locator("[data-model-flavor]")
    const count = await pills.count()
    const totals: Array<{ label: string; total: number | null }> = []
    const restoreTo = await selectedFamilyName(root)
    for (let i = 0; i < count; i += 1) {
      const pill = pills.nth(i)
      const label = (await pill.innerText()).trim()
      await pill.click()
      // A pricey tier asks for confirmation before it is selected.
      await acceptModelConfirmations()
      await page.waitForTimeout(700)
      const quote = (await row.locator("[data-model-row-quote]").innerText())
        .replace(/\s+/g, " ")
        .trim()
      const prices = [...quote.matchAll(/\$([\d.]+)/g)].map((m) =>
        Number.parseFloat(m[1])
      )
      totals.push({
        label,
        total: prices.length >= 2 ? prices[0] + prices[1] : null,
      })
    }
    const priced = totals.filter(
      (entry): entry is { label: string; total: number } => entry.total !== null
    )
    for (let i = 1; i < priced.length; i += 1) {
      expect(
        priced[i].total >= priced[i - 1].total,
        `${family} pills are out of order: ${priced
          .map((entry) => `${entry.label} $${entry.total}`)
          .join(" → ")}`
      )
    }
    // Leave the agent on whatever it was using before this step.
    if (restoreTo) {
      const restore = root.locator(
        `[data-testid="model-row"] [data-model-name="${restoreTo}"]`
      )
      if (await restore.count()) {
        await restore.first().click()
        await acceptModelConfirmations()
        await page.waitForTimeout(500)
      }
    }
    return `${family}: ${totals
      .map(
        (entry) =>
          `${entry.label} ${entry.total === null ? "unpriced" : `$${entry.total}`}`
      )
      .join(" → ")}`
  })

  await step("the star belongs to the family", async () => {
    const root = await openQuickPicker()
    await waitForRowsToSettle(root)
    const rowIndex = await root
      .locator('[data-testid="model-row"]')
      .evaluateAll((els) =>
        els.findIndex(
          (el) => el.querySelectorAll("[data-model-flavor]").length > 1
        )
      )
    expect(rowIndex >= 0, "no family row has more than one tier pill")
    const row = root.locator('[data-testid="model-row"]').nth(rowIndex)
    const family = (await row.getAttribute("data-family-id")) ?? ""
    const pillCount = await row.locator("[data-model-flavor]").count()
    const star = row.locator("[data-model-row-star]").first()
    const starLabel = (await star.getAttribute("aria-label")) ?? ""
    const wasStarred = (await star.getAttribute("aria-pressed")) === "true"
    if (wasStarred) {
      await star.click()
      await page.waitForTimeout(1_200)
    }
    await row.locator("[data-model-row-star]").first().click()

    const starredRow = root.locator(
      `[data-model-picker-section="starred"] [data-family-id="${family}"]`
    )
    await starredRow.waitFor({ timeout: 15_000 })
    const starredPills = await starredRow.locator("[data-model-flavor]").count()
    expect(
      starredPills === pillCount,
      `Starred shows ${starredPills} of the family's ${pillCount} tiers`
    )
    expect(
      (await starredRow
        .locator("[data-model-row-star]")
        .first()
        .getAttribute("aria-pressed")) === "true",
      "the starred row's star does not read as on"
    )
    // The label names the family, not one tier of it.
    expect(/favorites$/.test(starLabel), `unexpected star label: ${starLabel}`)

    // Un-star and the section drops the family again.
    await starredRow.locator("[data-model-row-star]").first().click()
    await starredRow.waitFor({ state: "detached", timeout: 15_000 })
    if (wasStarred) {
      await root
        .locator(`[data-family-id="${family}"] [data-model-row-star]`)
        .first()
        .click()
      await page.waitForTimeout(1_000)
    }
    return `${family}: ${pillCount} tiers in Starred, label "${starLabel}"`
  })

  await step("routing spectrum switches to Cheap", async () => {
    const root = await openQuickPicker()
    const cheap = root.locator('[data-routing-mode="cheap"]').first()
    await cheap.click()
    await page.waitForTimeout(300)
    const checked = await cheap.getAttribute("aria-checked")
    expect(checked === "true", `cheap aria-checked=${checked}`)
  })

  await step(
    "Reasoning button opens the slider popover and moves",
    async () => {
      const root = await openQuickPicker()
      await root.locator('[data-easy-mode-chip="ditto-default"]').click()
      await acceptModelConfirmations()
      await page.waitForTimeout(600)
      const trigger = root.locator("[data-reasoning-trigger]").first()
      expect(
        await trigger.count(),
        "no Reasoning button for the selected model"
      )
      const label = (await trigger.textContent()) ?? ""
      expect(/Reasoning/.test(label), `button label "${label}"`)
      await trigger.click()
      const slider = page.locator(
        "[data-reasoning-popover] [data-reasoning-slider]"
      )
      await slider.waitFor({ state: "visible", timeout: 5_000 })
      const valueEl = slider.locator("[data-reasoning-slider-value]").first()
      const before = await valueEl.getAttribute("data-reasoning-slider-value")
      const input = slider.locator('input[type="range"]').first()
      await input.focus()
      await page.keyboard.press("ArrowRight")
      await page.waitForTimeout(300)
      let after = await valueEl.getAttribute("data-reasoning-slider-value")
      if (after === before) {
        await page.keyboard.press("ArrowLeft")
        await page.waitForTimeout(300)
        after = await valueEl.getAttribute("data-reasoning-slider-value")
      }
      expect(after !== before, `slider stuck at ${before}`)
      const level = await trigger.getAttribute("data-reasoning-level")
      expect(level === after, `button shows ${level}, slider at ${after}`)
      await page.keyboard.press("Escape")
      await slider.waitFor({ state: "hidden", timeout: 5_000 }).catch(() => {})
      return `${before} -> ${after}`
    }
  )

  await step(
    "selecting a model keeps the scroll position and the list",
    async () => {
      const root = await openQuickPicker()
      const list = root.locator("[data-model-list-scroll]").first()
      await list.evaluate((el) => {
        el.scrollTop = Math.min(el.scrollHeight - el.clientHeight, 700)
      })
      await waitForRowsToSettle(root)
      await list.evaluate((el) => {
        el.scrollTop = Math.min(el.scrollHeight - el.clientHeight, 700)
      })
      await page.waitForTimeout(300)
      const geometry = await list.evaluate((el) => ({
        scrollTop: el.scrollTop,
        scrollHeight: el.scrollHeight,
        clientHeight: el.clientHeight,
      }))
      expect(
        geometry.scrollHeight > geometry.clientHeight,
        `list cannot scroll: scrollHeight ${geometry.scrollHeight} <= clientHeight ${geometry.clientHeight} (the list must be the flex-1/min-h-0/overflow-y-auto child of the picker)`
      )
      const scrollBefore = geometry.scrollTop
      expect(
        scrollBefore > 100,
        `list did not scroll (scrollTop=${scrollBefore})`
      )
      const rowsBefore = await root.locator('[data-testid="model-row"]').count()
      const rows = root.locator(
        '[data-testid="model-row"]:not([data-selected="true"])'
      )
      // pick the first non-selected row that is inside the viewport of the list
      let picked: Locator | undefined
      const count = await rows.count()
      for (let i = 0; i < count; i += 1) {
        const row = rows.nth(i)
        const visible = await row.evaluate((el) => {
          const list = el.closest("[data-model-list-scroll]")
          if (!list) return false
          const r = el.getBoundingClientRect()
          const lr = list.getBoundingClientRect()
          return r.top >= lr.top && r.bottom <= lr.bottom
        })
        if (visible) {
          picked = row
          break
        }
      }
      picked ??= rows.first()
      const name = await rowModelName(picked)
      // Tag the DOM node: a re-created row would lose the tag.
      await picked.evaluate((el) => el.setAttribute("data-qa-mark", "picked"))
      await picked.click()
      await acceptModelConfirmations()
      // The policy save is optimistic, but give the row up to a few seconds
      // to reflect the selection so a slow confirm dialog is not a failure.
      await root
        .locator(
          '[data-testid="model-row"][data-qa-mark="picked"][data-selected="true"]'
        )
        .waitFor({ timeout: 6_000 })
        .catch(() => {})
      await page.waitForTimeout(300)
      const scrollAfter = await list.evaluate((el) => el.scrollTop)
      const rowsAfter = await root.locator('[data-testid="model-row"]').count()
      const marked = root.locator(
        '[data-testid="model-row"][data-qa-mark="picked"]'
      )
      expect(
        Math.abs(scrollAfter - scrollBefore) <= 4,
        `scrollTop moved ${scrollBefore} → ${scrollAfter}`
      )
      expect(
        (await marked.count()) === 1,
        "clicked row DOM node was re-created"
      )
      expect(
        (await marked.getAttribute("data-selected")) === "true",
        "clicked row is not marked selected"
      )
      expect(
        rowsAfter >= rowsBefore,
        `rows shrank ${rowsBefore} → ${rowsAfter}`
      )
      // Compare against the row's CURRENT model: a background catalog page can
      // change which flavor a family row shows between read and click, and the
      // row selects exactly what it displays.
      const nowShowing = await rowModelName(marked.first())
      const selected = await selectedFamilyName(root)
      expect(
        selected === nowShowing,
        `selected ${selected}, row shows ${nowShowing} (was ${name})`
      )
      await page.screenshot({ path: `${shotDir}/03-selected-keeps-scroll.png` })
      return `picked ${name}; scrollTop ${scrollBefore} → ${scrollAfter}`
    }
  )

  let chosenModel = ""
  await step(
    "Done closes the picker and the chip shows the new model",
    async () => {
      chosenModel = await selectedFamilyName(await openQuickPicker())
      await closeQuickPicker()
      await page.waitForTimeout(500)
      const chip = (await modelChip().textContent())?.trim() ?? ""
      expect(chip.length > 0, "chip is empty")
      return `chip="${chip}" model=${chosenModel}`
    }
  )

  await step("selection and routing persist across reload", async () => {
    await page.reload({ waitUntil: "domcontentloaded" })
    await composer().waitFor({ timeout: 60_000 })
    await dismissBlockingOverlays(page)
    const root = await openQuickPicker()
    const selected = await selectedFamilyName(root)
    expect(
      selected === chosenModel,
      `after reload selected=${selected}, expected ${chosenModel}`
    )
    const cheap = root.locator('[data-routing-mode="cheap"]').first()
    const checked = await cheap.getAttribute("aria-checked")
    expect(checked === "true", `cheap not persisted (aria-checked=${checked})`)
    await closeQuickPicker()
  })

  if (!skipChat) {
    await step("chat turn in single mode streams a reply", async () => {
      const reply = await sendAndAwaitReply(
        "Reply with one short sentence: which model are you?"
      )
      return reply
    })
  }

  await step("Fusion mode: toggle on and add a panel model", async () => {
    const root = await openQuickPicker()
    const toggle = root.locator("[data-fusion-toggle]").first()
    // Policy state persists across runs: only tap when Fusion is still off.
    if ((await toggle.getAttribute("aria-checked")) !== "true") {
      await toggle.click()
    }
    const panel = root.locator("[data-fusion-panel]")
    await panel.waitFor({ state: "visible", timeout: 5_000 })
    await page.waitForTimeout(1_500)
    // start from an empty panel so the assertion is about this run's add
    for (let i = 0; i < 5; i += 1) {
      const remove = root.locator("[data-fusion-panel-chip] button").first()
      if (!(await remove.count())) break
      await remove.click()
      await page.waitForTimeout(700)
    }
    const add = root
      .locator(
        '[data-testid="model-row"]:not([data-selected="true"]) [data-model-row-panel-toggle]'
      )
      .first()
    await add.click()
    await acceptModelConfirmations()
    await root
      .locator("[data-fusion-panel-chip]")
      .first()
      .waitFor({ timeout: 8_000 })
    await page.waitForTimeout(1_500)
    const chips = await root.locator("[data-fusion-panel-chip]").count()
    expect(chips >= 1, `panel chips=${chips}`)
    const toggleLabel = (await toggle.textContent()) ?? ""
    expect(
      new RegExp(`Fusion\\s*·\\s*${chips}`).test(toggleLabel),
      `Fusion button should show the panel size: "${toggleLabel}"`
    )
    const synth = await root
      .locator("[data-fusion-synthesizer]")
      .first()
      .getAttribute("data-fusion-synthesizer")
    await page.screenshot({ path: `${shotDir}/04-fusion.png` })
    await closeQuickPicker()
    const chip = (await modelChip().textContent()) ?? ""
    expect(/fusion/i.test(chip), `chip does not show Fusion: "${chip}"`)
    return `synthesizer=${synth}, panel chips=${chips}`
  })

  if (!skipChat) {
    await step("chat turn in Fusion mode streams a reply", async () => {
      const reply = await sendAndAwaitReply(
        "In one sentence: what is the capital of Australia?",
        240_000
      )
      return reply
    })
  }

  await step("Fusion off again (restore single mode)", async () => {
    const root = await openQuickPicker()
    const toggle = root.locator("[data-fusion-toggle]").first()
    if ((await toggle.getAttribute("aria-checked")) === "true") {
      await toggle.click()
    }
    await page.waitForTimeout(400)
    await closeQuickPicker()
    const chip = (await modelChip().textContent()) ?? ""
    expect(!/fusion/i.test(chip), `chip still shows Fusion: "${chip}"`)
  })

  await step("new agent gets its own model policy", async () => {
    const trigger = page
      .getByRole("button", { name: /^New Agent$/i })
      .or(
        page.locator(
          'button[aria-label="New agent"], button[title="New Agent"]'
        )
      )
    await trigger.first().waitFor({ state: "visible", timeout: 15_000 })
    await trigger.first().click()
    const section = page.locator('[data-testid="agent-model-section"]')
    await section.waitFor({ state: "visible", timeout: 15_000 })
    await section.locator("button[aria-expanded]").first().click()
    const agentPicker = page.locator("#agent-model-section-body")
    await agentPicker
      .locator('[data-testid="model-row"]')
      .first()
      .waitFor({ timeout: 30_000 })
    // pick a different model than Main's
    const row = agentPicker
      .locator('[data-testid="model-row"]:not([data-selected="true"])')
      .first()
    await row.click()
    await acceptModelConfirmations()
    await page.waitForTimeout(600)
    newAgentThreadModel = await selectedFamilyName(agentPicker)
    expect(newAgentThreadModel, "agent picker has no selected row after click")
    const nameInput = page
      .locator('input[placeholder*="Resume Research"]')
      .first()
    await nameInput.fill(`QA agent ${Date.now().toString(36)}`)
    await page.getByRole("button", { name: /^Create Agent$/i }).click()
    await section.waitFor({ state: "hidden", timeout: 20_000 })
    await page.waitForTimeout(1_500)
    await dismissBlockingOverlays(page)
    // the new agent's thread is now active: the quick picker binds to it
    const root = await openQuickPicker()
    const agent = await root.getAttribute("data-model-policy-agent")
    const selected = await selectedFamilyName(root)
    await page.screenshot({ path: `${shotDir}/05-agent-picker.png` })
    await closeQuickPicker()
    expect(agent && agent !== "main", `picker still bound to "${agent}"`)
    expect(
      selected === newAgentThreadModel,
      `agent policy model=${selected}, expected ${newAgentThreadModel}`
    )
    return `agent=${agent} model=${selected}`
  })

  if (!skipChat) {
    await step(
      "chat turn in the new agent thread streams a reply",
      async () => {
        return await sendAndAwaitReply("Say hi in exactly three words.")
      }
    )
  }

  await step("Settings → Models uses the same picker", async () => {
    await page.evaluate(() =>
      localStorage.setItem("settings:lastTab", "models")
    )
    const settings = page.locator('button[aria-label="Settings"]').first()
    if (!(await settings.count())) {
      const menu = page.locator(
        'button[aria-label="Menu"], button[aria-label="Open menu"]'
      )
      if (await menu.count()) await menu.first().click()
    }
    await settings.waitFor({ state: "visible", timeout: 10_000 })
    await settings.click()
    const nav = page.getByRole("button", { name: /^Models$/ })
    await nav.first().waitFor({ state: "visible", timeout: 15_000 })
    await nav.first().click()
    const full = page.locator('[data-model-picker="full"]')
    await full.waitFor({ state: "visible", timeout: 20_000 })
    const rows = await full.locator('[data-testid="model-row"]').count()
    expect(rows >= 5, `settings picker rows=${rows}`)
    await page.screenshot({ path: `${shotDir}/06-settings-models.png` })
    await page.keyboard.press("Escape")
    return `${rows} rows`
  })
} finally {
  const failed = checks.filter((c) => !c.ok)
  console.log(
    JSON.stringify({
      summary: {
        passed: checks.length - failed.length,
        failed: failed.length,
        usageModels: [...new Set(usageModels)],
        screenshots: shotDir,
      },
    })
  )
  await browser.close()
  process.exit(failed.length ? 1 : 0)
}
