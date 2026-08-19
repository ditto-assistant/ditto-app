import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const plugin = readFileSync(
  resolve("ios/App/App/DittoLiveActivityPlugin.swift"),
  "utf8"
)
const appAttributes = readFileSync(
  resolve("ios/App/App/DittoJobActivityAttributes.swift"),
  "utf8"
)
const extensionAttributes = readFileSync(
  resolve("ios/App/DittoLiveActivities/DittoJobActivityAttributes.swift"),
  "utf8"
)
const widget = readFileSync(
  resolve("ios/App/DittoLiveActivities/DittoLiveActivities.swift"),
  "utf8"
)
const controller = readFileSync(
  resolve("src/components/NativeNotificationsController.tsx"),
  "utf8"
)

describe("Ditto Live Activity native contract", () => {
  it("gates foreground task presentations to transient iOS 18 activities", () => {
    expect(plugin).toContain(
      'call.getBool("presentForegroundActivity") ?? false'
    )
    expect(plugin).toMatch(
      /if job\.presentForegroundActivity,[\s\S]*?dynamicIslandCapability\.capable,[\s\S]*?#available\(iOS 18\.0, \*\)[\s\S]*?style: \.transient/
    )
    expect(plugin).toContain('detail: "Task started. Tap to view in Tasks."')
    expect(plugin).toMatch(
      /job\.foregroundContentState,[\s\S]*?relevanceScore: 100/
    )
    expect(controller).toContain("shouldPresentDittoJobStart(")
    expect(controller).toContain("presentForegroundActivity,")
    expect(controller).toContain("listenForDittoJobStarts(")
    expect(controller).toContain("foregroundJobStarts.get(queriedJob.id)")
  })

  it("requests the transient presentation before starting durable activity work", () => {
    const upsertStart = plugin.indexOf(
      "@objc func upsertJob(_ call: CAPPluginCall)"
    )
    const upsertEnd = plugin.indexOf(
      "@objc func endJob(_ call: CAPPluginCall)",
      upsertStart
    )
    const upsert = plugin.slice(upsertStart, upsertEnd)

    expect(
      upsert.indexOf("requestForegroundActivity(for: job)")
    ).toBeGreaterThan(-1)
    expect(upsert.indexOf("requestForegroundActivity(for: job)")).toBeLessThan(
      upsert.indexOf("Task {")
    )
    expect(upsert.indexOf("requestForegroundActivity(for: job)")).toBeLessThan(
      upsert.indexOf("requestStandardActivity(for: job)")
    )
  })

  it("keeps standard and transient activities independently addressable", () => {
    expect(appAttributes).toContain("let presentation: String?")
    expect(extensionAttributes).toContain("let presentation: String?")
    expect(plugin).toContain('presentation: "foreground-transient"')
    expect(plugin).toMatch(/attributes\.presentation == "foreground-transient"/)
  })

  it("opens the selected Tasks job when the island is tapped", () => {
    expect(widget).toContain(".widgetURL(jobURL(context.attributes))")
    expect(widget).toContain('string: "https://assistant.heyditto.ai/agents"')
    expect(widget).toContain(
      'URLQueryItem(name: "job", value: attributes.jobID)'
    )
    expect(widget).toContain('URLQueryItem(name: "kg", value: attributes.kgID)')
    expect(controller).toContain(
      'await CapacitorApp.addListener("appUrlOpen", ({ url }) => {'
    )
    expect(controller).toContain(
      "requestAgentTask({ ...target, userId: userID })"
    )
  })
})
