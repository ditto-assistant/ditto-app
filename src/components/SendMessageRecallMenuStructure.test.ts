import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const source = readFileSync(
  resolve("src/components/composer/ComposerModelMemoryControls.tsx"),
  "utf8"
)

describe("SendMessage recall menu structure", () => {
  it("keeps the Kobalte group label inside a dropdown group", () => {
    const submenu = source.match(
      /export function ComposerMemorySubmenuItems[\s\S]*?export interface ComposerRecallMenuItemsProps/
    )?.[0]

    expect(submenu).toBeDefined()
    expect(submenu).toMatch(
      /<DropdownMenuGroup>[\s\S]*?<DropdownMenuLabel[^>]*>[\s\S]*?<\/DropdownMenuLabel>[\s\S]*?<\/DropdownMenuGroup>/
    )
  })
})
