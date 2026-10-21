import { chromium, type Page } from "playwright"
import { mkdir, writeFile } from "node:fs/promises"
import { resolve } from "node:path"

const origin = process.env.SIMULATOR_URL
if (!origin) throw new Error("SIMULATOR_URL is required")
const output = resolve(process.env.GROUPME_QA_OUTPUT ?? ".tmp/groupme-qa")
await mkdir(output, { recursive: true })
const browser = await chromium.launch({ headless: true })
const results: unknown[] = []
const stats = (page: Page) =>
  page.evaluate(() => ({
    ...(
      window as unknown as {
        __dittoGroupMeQA: { requests: number; providerPages: number }
      }
    ).__dittoGroupMeQA,
  }))
const rows = (page: Page) =>
  page.locator(".connector-transcript [data-message-id]")
try {
  for (const [width, height] of [
    [390, 844],
    [768, 1024],
    [1600, 900],
  ]) {
    const context = await browser.newContext({ viewport: { width, height } })
    const page = await context.newPage()
    try {
      const url = new URL(origin)
      url.searchParams.set("groupmeQA", "1")
      await page.goto(url.href)
      await page.waitForFunction(() => !!window.__dittoSimulator?.openThread)
      const coldCacheRejected = await page.evaluate(() => {
        try {
          window.__dittoSimulator!.publishGroupMeOlderPage()
          return false
        } catch {
          return true
        }
      })
      if (!coldCacheRejected || (await stats(page)).providerPages !== 0)
        throw new Error("Cold fixture cache advanced the provider cursor")
      if ((await stats(page)).providerPages !== 0)
        throw new Error("Listing chats fetched history")
      await page.evaluate(() =>
        window.__dittoSimulator!.openThread("external:groupme-qa-old")
      )
      await page.waitForFunction(
        () =>
          document.querySelectorAll(".connector-transcript [data-message-id]")
            .length === 100
      )
      if ((await stats(page)).providerPages !== 1)
        throw new Error("Initial open did not fetch exactly one page")
      const scroll = page.locator(".v2-connector-chat-scroll")
      await scroll.hover()
      await page.mouse.wheel(0, -100_000)
      await page.waitForTimeout(400)
      if ((await stats(page)).providerPages !== 1)
        throw new Error("Scrolling implicitly fetched older history")
      const anchor = await rows(page).first().getAttribute("data-message-id")
      const anchorY = await rows(page)
        .first()
        .evaluate((el) => el.getBoundingClientRect().top)
      await rows(page)
        .first()
        .evaluate((el) => el.setAttribute("data-qa-reader-anchor", "true"))
      const load = page.getByRole("button", {
        name: "Load older messages",
        exact: true,
      })
      await load.click()
      await page.waitForFunction(
        () =>
          document.querySelectorAll(".connector-transcript [data-message-id]")
            .length === 200
      )
      await page.waitForTimeout(150)
      if ((await stats(page)).providerPages !== 2)
        throw new Error("Load more fetched other than one older page")
      const current = page.locator(`[data-message-id="${anchor}"]`)
      const currentY = await current.evaluate(
        (el) => el.getBoundingClientRect().top
      )
      if (Math.abs(currentY - anchorY) > 4)
        throw new Error(`Prepend moved anchor by ${currentY - anchorY}px`)
      const photos = await page
        .locator(".connector-avatar-photo")
        .evaluateAll(
          (images) =>
            images.filter((el) => (el as HTMLImageElement).naturalWidth > 0)
              .length
        )
      const headerPhoto = page.locator(
        "[data-header-page-title] [data-testid=groupme-conversation-avatar] img"
      )
      await headerPhoto.waitFor()
      await page.waitForFunction(
        () =>
          !!document.querySelector<HTMLImageElement>(
            "[data-header-page-title] [data-testid=groupme-conversation-avatar] img"
          )?.naturalWidth
      )
      if (photos === 0) throw new Error("Sender photos did not render")
      await page.evaluate(() => window.__dittoSimulator!.openThread("main"))
      await page.evaluate(() =>
        window.__dittoSimulator!.openThread("external:groupme-qa-old")
      )
      await scroll.waitFor()
      await page.waitForTimeout(300)
      if ((await stats(page)).providerPages !== 2)
        throw new Error("Reopening fetched the initial page again")
      await scroll.hover()
      await page.mouse.wheel(0, -100_000)
      await load.click()
      await page.waitForFunction(
        () =>
          document.querySelectorAll(".connector-transcript [data-message-id]")
            .length === 230
      )
      await page.waitForFunction(
        () => !document.querySelector(".v2-connector-load-older button")
      )
      if ((await stats(page)).providerPages !== 3)
        throw new Error("End state fetched extra pages")
      await page
        .getByRole("button", { name: "Refresh latest messages", exact: true })
        .click()
      await page.waitForFunction(
        () =>
          (window as unknown as { __dittoGroupMeQA: { providerPages: number } })
            .__dittoGroupMeQA.providerPages === 4
      )
      await page.waitForTimeout(300)
      if ((await rows(page).count()) !== 230)
        throw new Error("Refresh lost or duplicated stored history")
      if (await load.count())
        throw new Error("Refresh reset the known history end")
      const screenshot = resolve(output, `groupme-${width}.png`)
      await page.screenshot({ path: screenshot })
      results.push({
        width,
        height,
        pass: true,
        providerPages: 4,
        rows: 230,
        anchorDrift: currentY - anchorY,
        senderPhotos: photos,
        screenshot,
      })
    } catch (error) {
      await page.screenshot({ path: resolve(output, `failure-${width}.png`) })
      throw error
    } finally {
      await context.close()
    }
  }
  // Production can publish durable rows over the socket while memory work is
  // still running, then reject the HTTP reply. The reader must not jump during
  // that interval or after the rejection.
  for (const { width, height, selection } of [
    { width: 390, height: 844, selection: false },
    { width: 768, height: 1024, selection: false },
    { width: 1600, height: 900, selection: false },
    { width: 390, height: 844, selection: true },
  ]) {
    const context = await browser.newContext({ viewport: { width, height } })
    const page = await context.newPage()
    try {
      const url = new URL(origin)
      url.searchParams.set("groupmeQA", "1")
      await page.goto(url.href)
      await page.waitForFunction(() => !!window.__dittoSimulator?.openThread)
      await page.evaluate(() =>
        window.__dittoSimulator!.openThread("external:groupme-qa-old")
      )
      await page.waitForFunction(
        () => document.querySelectorAll("[data-message-id]").length === 100
      )
      const scroll = page.locator(".v2-connector-chat-scroll")
      await scroll.hover()
      await page.mouse.wheel(0, -100_000)
      await page.waitForTimeout(250)
      const anchor = await rows(page).first().getAttribute("data-message-id")
      let anchorY = await rows(page)
        .first()
        .evaluate((el) => el.getBoundingClientRect().top)
      await rows(page)
        .first()
        .evaluate((el) => el.setAttribute("data-qa-reader-anchor", "true"))
      await page.evaluate(() =>
        window.__dittoSimulator!.setEndpointOverride("/groupme-page", {
          method: "POST",
          status: 422,
          body: {
            message: "Synthetic delayed projection failure",
            code: "connector_failed",
            ref: "synthetic-groupme-qa",
          },
          delayMs: 1200,
        })
      )
      await page.locator(".v2-connector-load-older button").click()
      // Repeated pointer input on the disabled action must neither fetch
      // another page nor cancel the first request's reading anchor.
      const disabledBox = await page
        .locator(".v2-connector-load-older button")
        .boundingBox()
      if (!disabledBox) throw new Error("Pending page button disappeared")
      await page.mouse.click(
        disabledBox.x + disabledBox.width / 2,
        disabledBox.y + disabledBox.height / 2
      )
      await page.evaluate(() => {
        const row = document.querySelector('[data-qa-reader-anchor="true"]')!
        row.setAttribute("data-message-id", "qa-temporarily-unavailable-id")
        const below = document.createElement("div")
        below.style.height = "200px"
        document.querySelector(".v2-connector-chat-stream")!.append(below)
      })
      await page.evaluate(() =>
        window.__dittoSimulator!.publishGroupMeOlderPage()
      )
      await page.waitForFunction(
        () => document.querySelectorAll("[data-message-id]").length === 200
      )
      if (selection) {
        const row = page.locator('[data-qa-reader-anchor="true"]')
        const box = await row.boundingBox()
        if (!box) throw new Error("Selection row disappeared")
        if (await page.locator(".v2-connector-load-older button").isEnabled())
          throw new Error("Selection control missed the pending request")
        anchorY =
          (await row.evaluate((el) => el.getBoundingClientRect().top)) - 120
        await page.mouse.move(box.x + 40, box.y + 10)
        await page.mouse.down()
        // Simulate the browser's text-selection auto-scroll after a real
        // pointer press on a non-interactive message descendant.
        await scroll.evaluate((el) => {
          el.scrollTop += 120
        })
        await page.mouse.up()
      }
      const maxDrift = await page.evaluate(
        ({ anchorY }) =>
          new Promise<number>((resolve) => {
            const started = performance.now()
            let max = 0
            const channel = new MessageChannel()
            channel.port1.onmessage = () => {
              const row = document.querySelector(
                '[data-qa-reader-anchor="true"]'
              )
              if (!row) {
                channel.port1.close()
                channel.port2.close()
                resolve(Number.POSITIVE_INFINITY)
                return
              }
              max = Math.max(
                max,
                Math.abs(row.getBoundingClientRect().top - anchorY)
              )
              if (performance.now() - started > 1700) {
                channel.port1.close()
                channel.port2.close()
                resolve(max)
              } else {
                requestAnimationFrame(() => channel.port2.postMessage(null))
              }
            }
            requestAnimationFrame(() => channel.port2.postMessage(null))
          }),
        { anchor, anchorY }
      )
      if (maxDrift > 4)
        throw new Error(
          `Rows before failed HTTP reply moved anchor by ${maxDrift}px`
        )
      if ((await stats(page)).providerPages !== 2)
        throw new Error("Delayed failure fetched an extra provider page")
      results.push({
        width,
        height,
        delayedFailure: true,
        selection,
        maxDrift,
        pass: true,
      })
    } catch (error) {
      await page.screenshot({
        path: resolve(output, `failure-delayed-${width}.png`),
      })
      throw error
    } finally {
      await context.close()
    }
  }
  await writeFile(
    resolve(output, "report.json"),
    JSON.stringify(results, null, 2)
  )
  console.log(JSON.stringify(results, null, 2))
} finally {
  await browser.close()
}
