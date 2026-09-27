import { describe, expect, it } from "vitest"
import { codeTaskPrompt } from "./V2CodeStartComposer"

describe("codeTaskPrompt", () => {
  it("leaves single-repo and scratch prompts unchanged", () => {
    expect(codeTaskPrompt("Fix the bug", [])).toBe("Fix the bug")
    expect(codeTaskPrompt("Fix the bug", ["https://github.com/acme/app"])).toBe(
      "Fix the bug"
    )
  })

  it("passes every selected repository to legacy single-checkout runners", () => {
    expect(
      codeTaskPrompt("Update both", [
        "https://github.com/acme/app",
        "https://github.com/acme/backend",
      ])
    ).toContain(
      "Repositories for this task (work across all of them; clone additional repositories if needed):\n- https://github.com/acme/app\n- https://github.com/acme/backend"
    )
  })
})
