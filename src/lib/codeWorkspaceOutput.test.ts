import { describe, expect, it } from "vitest"

import { cleanAgentOutputForReview } from "./codeWorkspaceOutput"

describe("cleanAgentOutputForReview", () => {
  it("removes a trailing file manifest when structured review files already show it", () => {
    expect(
      cleanAgentOutputForReview(
        "Agent completed. 2 files in workspace.\n\nFiles:\n./app.tsx\nserver.py",
        ["app.tsx", "server.py"]
      )
    ).toBe("Agent completed. 2 files in workspace.")
  })

  it("removes a trailing file manifest even when it includes extra workspace files", () => {
    expect(
      cleanAgentOutputForReview(
        [
          "Agent completed. 6 files in workspace.",
          "",
          "Files edited:",
          "psychedelic-pizza-menu/ditto.json",
          "psychedelic-pizza-menu/requirements.txt",
          "psychedelic-pizza-menu/server.py",
          "psychedelic-pizza-menu/index.html",
          "openhands_instructions",
          ".git_config",
        ].join("\n"),
        [
          "psychedelic-pizza-menu/ditto.json",
          "psychedelic-pizza-menu/index.html",
        ]
      )
    ).toBe("Agent completed. 6 files in workspace.")
  })

  it("keeps prose that only happens to start with a Files heading", () => {
    expect(
      cleanAgentOutputForReview("Files:\nThis is a prose note.", ["app.tsx"])
    ).toBe("Files:\nThis is a prose note.")
  })

  it("removes empty placeholder manifests", () => {
    expect(cleanAgentOutputForReview("Done\n\nFiles:...", ["app.tsx"])).toBe(
      "Done"
    )
  })
})
