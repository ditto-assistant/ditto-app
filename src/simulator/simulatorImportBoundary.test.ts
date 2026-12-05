import { spawnSync } from "node:child_process"
import { expect, it } from "vitest"

it("loads sidebar fixtures in the Bun browser harness without a DOM or JSX runtime", () => {
  const result = spawnSync(
    "bun",
    [
      "-e",
      'const { handleMockChatSidebar } = await import("./src/simulator/mockChatSidebar.ts"); console.log(typeof handleMockChatSidebar)',
    ],
    { cwd: process.cwd(), encoding: "utf8" }
  )

  expect(result.status, result.stderr).toBe(0)
  expect(result.stdout.trim()).toBe("function")
})
