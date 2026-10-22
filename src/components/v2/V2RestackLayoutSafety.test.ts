import { readFileSync } from "node:fs"
import { expect, it } from "vitest"
const connections = readFileSync(
  "src/components/v2/V2StudioConnections.css",
  "utf8"
)
const shell = readFileSync("src/components/v2/V2StudioShell.css", "utf8")
it("gives connection copy the full row before 480px", () => {
  const narrow = connections.slice(
    connections.indexOf("@media (max-width: 479px)"),
    connections.indexOf("@media (prefers-reduced-motion: reduce)")
  )
  expect(narrow).not.toContain("@media (max-width: 359px)")
  expect(narrow).toMatch(
    /\.v2-connection-row\[data-has-icon="true"\]\s*\{[^}]*grid-template-columns:\s*max-content minmax\(0, 1fr\);/
  )
  expect(narrow).toMatch(
    /> \.v2-settings-row-meta\s*\{[^}]*grid-column:\s*2;[^}]*grid-row:\s*2;/
  )
  expect(narrow).toMatch(/\.v2-settings-row-meta\s*\{[^}]*flex-wrap:\s*wrap;/)
})
it("keeps coarse agent menus inside their touch rows", () => {
  // The coarse-pointer block that styles the agent row menu, up to its close.
  const start = shell.indexOf(
    "@media (pointer: coarse) {\n  .v2-agent-row-menu"
  )
  expect(start).toBeGreaterThan(-1)
  const coarse = shell.slice(start, shell.indexOf("\n}\n", start))
  expect(coarse).toMatch(/\.v2-agent-row-menu\s*\{[^}]*height:\s*44px;/)
  expect(coarse).toMatch(
    /\.v2-studio-agent-head:has\(\.v2-agent-row-menu\) \.v2-studio-agent-toggle\s*\{[^}]*min-height:\s*44px;/
  )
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
