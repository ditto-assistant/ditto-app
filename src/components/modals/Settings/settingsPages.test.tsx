import { readFileSync } from "node:fs"
import { render, screen } from "@solidjs/testing-library"
import { Loading } from "solid-js"
import { expect, it, vi } from "vitest"
import { visibleSettingsNavItems } from "./settingsNav"
import {
  FeedbackTabContent,
  preloadSettingsPage,
  settingsPageTabs,
} from "./settingsPages"

const attempts = vi.hoisted(() => ({ count: 0 }))
vi.mock("./FeedbackTabContent", () => {
  attempts.count++
  if (attempts.count === 1) throw new Error("offline")
  return { default: () => <div>Feedback page</div> }
})

it("loads every page the navigation can open", () => {
  const known = new Set<string>(settingsPageTabs)
  for (const item of visibleSettingsNavItems(() => true))
    expect(known, item.id).toContain(item.id)
})

it("keeps page code out of the settings frame", () => {
  const source = readFileSync(
    "src/components/modals/Settings/Settings.tsx",
    "utf8"
  )
  expect(source).not.toMatch(/^import .*(TabContent|Surface|Modal)"$/m)
})

it("still opens a page whose early load failed", async () => {
  await expect(preloadSettingsPage("feedback")).resolves.toBeUndefined()
  render(() => (
    <Loading fallback={<div>Loading page</div>}>
      <FeedbackTabContent />
    </Loading>
  ))
  expect(await screen.findByText("Feedback page")).toBeVisible()
  expect(attempts.count).toBe(2)
})
