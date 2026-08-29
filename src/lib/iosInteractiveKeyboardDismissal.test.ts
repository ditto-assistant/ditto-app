import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const capacitorConfig = readFileSync(resolve("capacitor.config.ts"), "utf8")
const mainViewController = readFileSync(
  resolve("ios/App/App/MainViewController.swift"),
  "utf8"
)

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
    expect(mainViewController).not.toContain("resignFirstResponder")
    expect(mainViewController).not.toContain("endEditing")
  })
})
