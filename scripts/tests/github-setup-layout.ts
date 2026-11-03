#!/usr/bin/env bun
/**
 * Real-layout guard for the authenticated GitHub setup route, not a jsdom test.
 * Requires an already-onboarded, unlinked minted PREVIEW account. Never uses
 * production credentials or authorizes/links a real GitHub identity.
 *
 * PREVIEW_URL=https://pr-N-app.heyditto.ai QA_EMAIL=<minted preview email>
 * QA_PASSWORD=<per-PR password> bun scripts/tests/github-setup-layout.ts
 *
 * Negative control observed on 8e7151c at 1280x720: setup top=-76,
 * heading top=-52, documentHeight=720 and no reachable scroll container.
 */
import { strict as assert } from "node:assert"
import { chromium } from "playwright"

const app = new URL(process.env.PREVIEW_URL ?? "")
assert(
  /^pr-[1-9]\d*-app\.heyditto\.ai$/.test(app.hostname) &&
    app.protocol === "https:" &&
    !app.username &&
    !app.password &&
    !app.port,
  "Use a first-party PR preview URL"
)
const email = process.env.QA_EMAIL ?? ""
const password = process.env.QA_PASSWORD ?? ""
assert(
  email.endsWith("@preview-test.heyditto.ai") && password,
  "A minted, already-onboarded preview account is required"
)
const browser = await chromium.launch({ headless: true })
const measured: unknown[] = []
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
  await page.goto(new URL("/login?redirect=%2Fgithub%2Fsetup", app).href)
  await page.getByLabel(/^Email$/).fill(email)
  await page.getByLabel(/^Password$/).fill(password)
  await page.getByRole("button", { name: /^Sign In$/i }).click()
  await page.getByTestId("github-code-setup").waitFor()
  const viewport = page.getByTestId("github-setup-scroll-region")
  await viewport.waitFor()
  await page
    .getByRole("button", { name: "Link GitHub sign-in", exact: true })
    .waitFor()
  for (const size of [
    { width: 1280, height: 720 },
    { width: 1280, height: 400 },
    { width: 390, height: 844 },
    { width: 390, height: 500 },
    { width: 320, height: 568 },
  ]) {
    await page.setViewportSize(size)
    for (const mode of ["collapsed", "expanded", "confirmed"] as const) {
      if (mode === "expanded") {
        await page
          .getByRole("button", { name: "Link GitHub sign-in", exact: true })
          .click()
        await page.getByLabel("Current password", { exact: true }).waitFor()
      }
      if (mode === "confirmed") {
        await page
          .getByLabel("Current password", { exact: true })
          .fill(password)
        await page
          .getByRole("button", { name: "Confirm Ditto account", exact: true })
          .click()
        await page
          .getByRole("button", {
            name: "Authorize GitHub sign-in",
            exact: true,
          })
          .waitFor()
      }
      await viewport.evaluate((element) => {
        element.scrollTop = 0
      })
      const first = await viewport.evaluate((element) => {
        const heading = element.querySelector("h1")
        if (!heading) throw new Error("Setup heading is missing")
        const box = element.getBoundingClientRect()
        const title = heading.getBoundingClientRect()
        return {
          top: box.top,
          bottom: box.bottom,
          width: box.width,
          height: box.height,
          titleTop: title.top,
          titleBottom: title.bottom,
          titleWidth: title.width,
          titleHeight: title.height,
          client: element.clientHeight,
          scroll: element.scrollHeight,
          horizontalOverflow: element.scrollWidth - element.clientWidth,
          rootScrollTop: document.getElementById("root")?.scrollTop ?? -1,
        }
      })
      assert(
        first.width > 0 &&
          first.height > 0 &&
          first.titleWidth > 0 &&
          first.titleHeight > 0,
        "Required boxes must render"
      )
      assert(
        first.top >= -1 && first.bottom <= size.height + 1,
        `Setup viewport is clipped: ${JSON.stringify({ size, mode, first })}`
      )
      assert(
        first.titleTop >= first.top && first.titleBottom <= first.bottom,
        `Heading is inaccessible: ${JSON.stringify({ size, mode, first })}`
      )
      assert(
        first.horizontalOverflow <= 1,
        `Horizontal overflow: ${JSON.stringify({ size, mode, first })}`
      )
      assert(
        first.rootScrollTop === 0,
        `Focus scrolled the hidden application root: ${JSON.stringify({ size, mode, first })}`
      )
      await viewport.evaluate((element) => {
        element.scrollTop = element.scrollHeight
      })
      const last = await page
        .getByRole("link", { name: "Back to Ditto", exact: true })
        .evaluate((element) => {
          const box = element.getBoundingClientRect()
          const hit = document.elementFromPoint(
            box.x + box.width / 2,
            box.y + box.height / 2
          )
          return {
            top: box.top,
            bottom: box.bottom,
            width: box.width,
            height: box.height,
            reachable: !!hit && (element === hit || element.contains(hit)),
          }
        })
      assert(
        last.width > 0 &&
          last.height > 0 &&
          last.top >= -1 &&
          last.bottom <= size.height + 1 &&
          last.reachable,
        `Bottom action is inaccessible: ${JSON.stringify({ size, mode, last })}`
      )
      measured.push({ size, mode, first, last })
    }
    await page.getByRole("button", { name: "Cancel", exact: true }).click()
    await page
      .getByLabel("Current password", { exact: true })
      .waitFor({ state: "hidden" })
  }
  assert(
    measured.length === 15,
    "All five viewports and three form states must be measured"
  )
  console.log(
    JSON.stringify(
      { ok: true, measured: measured.length, rows: measured },
      null,
      2
    )
  )
} finally {
  await browser.close()
}
