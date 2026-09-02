import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const source = readFileSync(resolve("src/components/SendMessage.tsx"), "utf8")

describe("SendMessage recall menu structure", () => {
  it("keeps the Kobalte group label inside a dropdown group", () => {
    const recallMenu = source.match(
      /const recallMenuItems = \(\) => \([\s\S]*?const \[modelSwitchReturnFocusTo/
    )?.[0]

    expect(recallMenu).toBeDefined()
    expect(recallMenu).toMatch(
      /<DropdownMenuGroup>[\s\S]*?<DropdownMenuLabel>[\s\S]*?<\/DropdownMenuLabel>[\s\S]*?<\/DropdownMenuGroup>/
    )
  })
})
