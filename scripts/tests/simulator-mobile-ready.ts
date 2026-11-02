import type { Page } from "playwright"
import { version as APP_VERSION } from "../../package.json"

/** Match the stability harness's signed-in boot before driving mobile surfaces.
 * The simulator control API is installed before shell hydration has settled.
 */
export async function openReadySimulator(page: Page, url: string) {
  await page.addInitScript((version) => {
    localStorage.setItem("ditto-simulator-email", "stability@omniaura.ai")
    localStorage.setItem(
      "whats-new-dismissed-versions",
      JSON.stringify([version])
    )
    localStorage.removeItem("show-whats-new-version")
  }, APP_VERSION)
  await page.goto(url, { waitUntil: "domcontentloaded" })
  await page.waitForFunction(
    () =>
      !!window.__dittoSimulator && !!document.querySelector("#main-content"),
    undefined,
    { timeout: 30_000 }
  )
  // A query hydration can replace the first shell. Wait for the same quiet
  // window as simulator-stability-harness, before requesting a destination.
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const root = document.getElementById("root")!
        let settleTimer = 0
        const cleanup = () => {
          observer.disconnect()
          clearTimeout(settleTimer)
          clearTimeout(deadline)
        }
        const settle = () => {
          clearTimeout(settleTimer)
          settleTimer = window.setTimeout(() => {
            if (!document.getElementById("main-content")) return settle()
            cleanup()
            resolve()
          }, 1000)
        }
        const observer = new MutationObserver((mutations) => {
          if (
            mutations.some((mutation) =>
              Array.from(mutation.removedNodes).some(
                (node) =>
                  node instanceof Element &&
                  (node.id === "main-content" ||
                    !!node.querySelector("#main-content"))
              )
            )
          )
            settle()
        })
        const deadline = window.setTimeout(() => {
          cleanup()
          reject(new Error("Simulator shell did not settle within 10 seconds"))
        }, 10_000)
        observer.observe(root, { childList: true, subtree: true })
        settle()
      })
  )
}
