import { describe, expect, it } from "vitest"
import { buildPlatformTemplates } from "./recipeTemplates"

describe("buildPlatformTemplates", () => {
  it("hides the OpenRouter guard unless both admin workflow tools exist", () => {
    expect(buildPlatformTemplates([])).toEqual([])
    expect(
      buildPlatformTemplates([{ name: "notify_me", group: "built-in" }])
    ).toEqual([])
  })

  it("builds a deterministic threshold alert for platform admins", () => {
    const templates = buildPlatformTemplates([
      { name: "get_openrouter_credits", group: "built-in" },
      { name: "notify_me", group: "built-in" },
    ])

    expect(templates).toHaveLength(1)
    expect(templates[0].label).toBe("OpenRouter balance guard")
    expect(templates[0].spec.inputSchema).toEqual([
      expect.objectContaining({ name: "threshold", default: 25 }),
    ])
    expect(templates[0].spec.steps).toEqual([
      expect.objectContaining({
        kind: "script",
        allowedTools: ["get_openrouter_credits", "notify_me"],
        script: expect.stringContaining("remaining > threshold"),
      }),
    ])
  })
})
