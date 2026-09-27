import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const capacitorConfig = readFileSync(resolve("capacitor.config.ts"), "utf8")
const mainViewController = readFileSync(
  resolve("ios/App/App/MainViewController.swift"),
  "utf8"
)
const v2Styles = readFileSync(resolve("src/components/v2/v2.css"), "utf8")

// These are cross-platform source contracts, not UIKit gesture tests. Real
// drag/reversal and first-touch behavior must also be verified on an iPhone.
describe("iOS interactive keyboard dismissal source contracts", () => {
  it("keeps the WKWebView scroll view available for native pan tracking", () => {
    expect(capacitorConfig).toMatch(
      /ios:\s*\{[\s\S]*?scrollEnabled:\s*true,[\s\S]*?\}/
    )
  })

  it("configures every scroll view, including the web view's own scroll view and nested overflow regions", () => {
    expect(mainViewController).toMatch(
      /func configureKeyboardDismissal\(in view: UIView\)[\s\S]*?view as\? UIScrollView[\s\S]*?scrollView\.keyboardDismissMode = \.interactive[\s\S]*?for subview in view\.subviews\s*\{\s*configureKeyboardDismissal\(in: subview\)/
    )
    for (const entryPoint of [
      "capacitorDidLoad",
      "viewDidLayoutSubviews",
      "shouldReceive",
    ]) {
      const start = mainViewController.indexOf(entryPoint)
      expect(start).toBeGreaterThanOrEqual(0)
      const method = mainViewController.slice(
        start,
        mainViewController.indexOf("\n    }", start)
      )
      expect(method).toMatch(
        /if let webView \{ configureKeyboardDismissal\(in: webView\) \}/
      )
    }
  })

  it("observes newly mounted scroll regions before the first drag without intercepting touches", () => {
    expect(mainViewController).toContain(
      "webView.addGestureRecognizer(observer)"
    )
    expect(mainViewController).toContain("observer.delegate = self")
    for (const option of [
      "cancelsTouchesInView",
      "delaysTouchesBegan",
      "delaysTouchesEnded",
    ]) {
      expect(mainViewController).toContain(`observer.${option} = false`)
    }
    expect(mainViewController).toMatch(
      /guard gestureRecognizer === keyboardDismissTouchObserver else \{ return true \}[\s\S]*?configureKeyboardDismissal\(in: webView\)[\s\S]*?return false/
    )
  })

  it("leaves dismissal and reversal to UIKit without blurring the composer", () => {
    expect(mainViewController).toContain(
      "webView?.scrollView.delaysContentTouches = false"
    )
    expect(mainViewController).toContain(
      "webView?.scrollView.canCancelContentTouches = true"
    )
    expect(v2Styles).toMatch(
      /\.v2-product-shell \.v2-mobile-command-region button\s*\{[\s\S]*?touch-action:\s*none;/
    )
    expect(mainViewController).not.toContain("resignFirstResponder")
    expect(mainViewController).not.toContain("endEditing")
  })
})
