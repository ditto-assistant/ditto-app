import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const notifications = readFileSync(
  resolve("src/components/modals/Settings/NotificationsTabContent.tsx"),
  "utf8"
)

describe("V2 Settings switch vocabulary", () => {
  it("uses the shared rounded switch for notification preferences", () => {
    expect(notifications).toContain(
      'import { Switch as SettingsSwitch } from "@/components/ui/switch"'
    )
    expect(notifications).not.toContain("DittoSwitch")
    expect(notifications.match(/<SettingsSwitch/g)).toHaveLength(1)
  })
})
