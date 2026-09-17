#!/usr/bin/env bun
import { strict as assert } from "node:assert"
import { chromium } from "playwright"

const url = process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001/"
const browser = await chromium.launch({ headless: true })

try {
  for (const viewport of [
    { width: 390, height: 844 },
    { width: 1280, height: 900 },
  ]) {
    const page = await browser.newPage({
      viewport,
      hasTouch: viewport.width < 768,
    })
    if (process.env.DEBUG) {
      page.on("console", (message) => console.log("browser:", message.text()))
    }
    await page.addInitScript(() => {
      localStorage.setItem("ditto-simulator-email", "file-review@omniaura.ai")
      localStorage.setItem(
        "whats-new-dismissed-versions",
        JSON.stringify(["0.42.0"])
      )
      ;(
        window as typeof window & {
          __fileReviewMainContentRemovals?: number
          __fileReviewRemovalEvents?: unknown[]
        }
      ).__fileReviewMainContentRemovals = 0
      ;(
        window as typeof window & {
          __fileReviewRemovalEvents?: unknown[]
        }
      ).__fileReviewRemovalEvents = []
      window.addEventListener("DOMContentLoaded", () => {
        const observer = new MutationObserver((records) => {
          for (const record of records) {
            for (const removed of record.removedNodes) {
              if (
                removed instanceof HTMLElement &&
                (removed.id === "main-content" ||
                  removed.querySelector("#main-content"))
              ) {
                ;(
                  window as typeof window & {
                    __fileReviewMainContentRemovals?: number
                    __fileReviewRemovalEvents?: unknown[]
                  }
                ).__fileReviewMainContentRemovals! += 1
                ;(
                  window as typeof window & {
                    __fileReviewRemovalEvents?: unknown[]
                  }
                ).__fileReviewRemovalEvents!.push({
                  removedId: removed.id,
                  removedClass: removed.className,
                  parentId:
                    record.target instanceof HTMLElement
                      ? record.target.id
                      : "",
                  parentClass:
                    record.target instanceof HTMLElement
                      ? record.target.className
                      : "",
                })
              }
            }
          }
        })
        observer.observe(document.documentElement, {
          childList: true,
          subtree: true,
        })
      })
    })

    try {
      await page.goto(url)
      await page.waitForFunction(() => !!window.__dittoSimulator)
      await page
        .getByRole("button", { name: /^Notifications(?:, \d+ unread)?$/ })
        .click()
      const notification = page.getByRole("button", {
        name: /^File organization suggestions ready/,
      })
      await notification.waitFor()
      // Match the app's own remount guard: ignore the first two seconds of
      // skeleton-to-shell boot churn, then measure only settled navigation.
      await page.waitForFunction(() => performance.now() > 2_500)
      await page.evaluate(() => {
        ;(
          window as typeof window & {
            __fileReviewMainContentRemovals?: number
          }
        ).__fileReviewMainContentRemovals = 0
        ;(
          window as typeof window & {
            __fileReviewRemovalEvents?: unknown[]
          }
        ).__fileReviewRemovalEvents = []
      })
      await notification.click()

      await page
        .getByRole("heading", { name: "Review file organization" })
        .waitFor()
      await page.getByText("Research/Launch", { exact: true }).waitFor()
      await page.getByText("laptop-receipt.pdf", { exact: true }).waitFor()
      assert.equal(
        await page.getByRole("article").count(),
        2,
        "opening the notification must leave every proposal pending"
      )
      await page.getByRole("button", { name: "Merge 5 files" }).click()
      await page.getByText("laptop-receipt.pdf", { exact: true }).waitFor()
      assert.equal(await page.getByRole("article").count(), 1)

      await page.getByRole("button", { name: "Keep as they are" }).click()
      await page
        .getByRole("heading", { name: "Nothing is waiting for review" })
        .waitFor()

      const mainContentRemovals = await page.evaluate(
        () =>
          (
            window as typeof window & {
              __fileReviewMainContentRemovals?: number
            }
          ).__fileReviewMainContentRemovals ?? 0
      )
      if (process.env.DEBUG) {
        console.log(
          "removal events",
          await page.evaluate(
            () =>
              (
                window as typeof window & {
                  __fileReviewRemovalEvents?: unknown[]
                  __dittoMainContentRemounts?: unknown[]
                }
              ).__fileReviewRemovalEvents
          )
        )
        console.log(
          "guard reports",
          await page.evaluate(
            () =>
              (
                window as typeof window & {
                  __dittoMainContentRemounts?: unknown[]
                }
              ).__dittoMainContentRemounts
          )
        )
      }
      assert.equal(
        mainContentRemovals,
        0,
        "notification review must not remount #main-content"
      )

      console.log(`PASS file suggestions ${viewport.width}x${viewport.height}`)
    } finally {
      await page.close()
    }
  }
} finally {
  await browser.close()
}
