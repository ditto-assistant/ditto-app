import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const capacitorConfig = readFileSync(resolve("capacitor.config.ts"), "utf8")
const mainViewController = readFileSync(
  resolve("ios/App/App/MainViewController.swift"),
  "utf8"
)
const v2Styles = readFileSync(resolve("src/components/v2/v2.css"), "utf8")

describe("iOS interactive keyboard dismissal", () => {
  it("keeps the WKWebView scroll view available for native pan tracking", () => {
    expect(capacitorConfig).toMatch(
      /ios:\s*\{[\s\S]*?scrollEnabled:\s*true,[\s\S]*?\}/
    )
  })

  it("lets UIKit track and reverse keyboard dismissal without blurring the composer", () => {
    expect(mainViewController).toContain(
      "webView?.scrollView.keyboardDismissMode = .interactive"
    )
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
