import { readFileSync } from "node:fs"
import { expect, it } from "vitest"
const connections = readFileSync(
  "src/components/v2/V2StudioConnections.css",
  "utf8"
)
const shell = readFileSync("src/components/v2/V2StudioShell.css", "utf8")
it("restores narrow metadata wrapping after the wider nowrap declaration", () => {
  const narrow = connections.slice(
    connections.indexOf("@media (max-width: 359px)")
  )
  expect(narrow).toMatch(/\.v2-settings-row-meta\s*\{[^}]*flex-wrap:\s*wrap;/)
})
it("coarse thread controls override their later desktop base size", () => {
  const override = shell.indexOf(
    "@media (pointer: coarse)",
    shell.indexOf(".v2-studio-recent-row .v2-thread-row-menu {")
  )
  expect(override).toBeGreaterThan(0)
  expect(shell.slice(override)).toMatch(
    /\.v2-studio-recent-row \.v2-thread-row-menu\s*\{[^}]*width:\s*44px;[^}]*height:\s*44px;/
  )
})

it("uses a product location in delete task feedback", () => {
  const source = readFileSync("src/components/code/V2CodeSurface.tsx", "utf8")
  expect(source).toContain('where: "Code › delete task"')
  expect(source).not.toContain('where: "code.deleteTask"')
})
