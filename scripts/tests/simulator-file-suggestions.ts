#!/usr/bin/env bun
import { strict as assert } from "node:assert"
import { chromium } from "playwright"

const url = process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001/"
const browser = await chromium.launch({ headless: true })

const openFiles = async (page: import("playwright").Page): Promise<void> => {
  if ((page.viewportSize()?.width ?? 1280) < 1024) {
    await page
      .locator(".v2-header-navigation")
      .getByRole("button", { name: /^(Back to chats|Open app menu)$/ })
      .click()
    const menu = page.getByRole("dialog", { name: "App menu", exact: true })
    await menu
      .getByRole("navigation", { name: "Primary navigation", exact: true })
      .getByRole("button", { name: "Folders", exact: true })
      .click()
    await menu.waitFor({ state: "detached" })
  } else {
    await page
      .getByRole("navigation", { name: "Primary navigation", exact: true })
      .getByRole("button", { name: "Folders", exact: true })
      .click()
  }
  await page.locator('[data-main-surface="files"]').waitFor()
  await page.waitForFunction(() =>
    window
      .__dittoSimulator!.queryStates()
      .some(
        (query) =>
          query.queryKey[0] === "agent-artifacts" &&
          query.queryKey[1] === "recent" &&
          query.status === "success" &&
          query.observerCount > 0
      )
  )
}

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
      await openFiles(page)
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
      if (process.env.DEBUG) {
        console.log(
          "before notification click",
          await page.evaluate(() => ({
            now: performance.now(),
            pending: window
              .__dittoSimulator!.queryStates()
              .filter((query) => query.status === "pending")
              .map((query) => query.queryKey),
          }))
        )
      }
      await notification.click()

      await page
        .getByRole("heading", { name: "Review file organization" })
        .waitFor()
      if (process.env.DEBUG) {
        console.log(
          "after review open",
          await page.evaluate(() => ({
            now: performance.now(),
            removals:
              (
                window as typeof window & {
                  __fileReviewMainContentRemovals?: number
                }
              ).__fileReviewMainContentRemovals ?? 0,
          }))
        )
      }
      await page.getByText("Research/Launch", { exact: true }).waitFor()
      await page.getByText("laptop-receipt.pdf", { exact: true }).waitFor()
      assert.equal(
        await page.getByRole("article").count(),
        2,
        "opening the notification must leave every proposal pending"
      )
      const filesUpdatedAt = await page.evaluate(
        () =>
          window
            .__dittoSimulator!.queryStates()
            .find(
              (query) =>
                query.queryKey[0] === "agent-artifacts" &&
                query.queryKey[1] === "recent"
            )?.dataUpdatedAt ?? 0
      )
      await page.getByRole("button", { name: "Merge 5 files" }).click()
      await page.waitForFunction(
        (previousUpdatedAt) =>
          window
            .__dittoSimulator!.queryStates()
            .some(
              (query) =>
                query.queryKey[0] === "agent-artifacts" &&
                query.queryKey[1] === "recent" &&
                query.dataUpdatedAt > previousUpdatedAt
            ),
        filesUpdatedAt
      )
      await page.getByText("laptop-receipt.pdf", { exact: true }).waitFor()
      assert.equal(await page.getByRole("article").count(), 1)

      await page.getByRole("button", { name: "Keep as they are" }).click()
      await page
        .getByRole("heading", { name: "All suggestions reviewed" })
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
