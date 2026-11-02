import { describe, expect, it } from "vitest"
import { agentWelcomeMarker } from "./agentWelcomeEvent"

// Mirrors backend core.agentWelcomePrompt.
const prompt = (marker: string) =>
  `${marker}\n\n(App event from Ditto, not a message the person typed: they just created you, a new agent named "Marathon training". Speak first.)`

describe("agentWelcomeMarker", () => {
  it("reads the marker from a streaming turn's prompt", () => {
    expect(agentWelcomeMarker(prompt("Created Marathon training"))).toBe(
      "Created Marathon training"
    )
  })

  it("trusts the server-owned origin on history rows", () => {
    expect(agentWelcomeMarker("Created a new agent", "agent_welcome")).toBe(
      "Created a new agent"
    )
  })

  it("leaves ordinary messages alone", () => {
    expect(agentWelcomeMarker("Created a budget, can you check it?")).toBeNull()
    expect(agentWelcomeMarker("hello", "agent_welcome")).toBeNull()
    expect(agentWelcomeMarker(prompt("Hi there"))).toBeNull()
    expect(agentWelcomeMarker("Created Gmail", "app_connected")).toBeNull()
    expect(
      agentWelcomeMarker(`Created ${"x".repeat(200)}`, "agent_welcome")
    ).toBeNull()
  })

  it("does not take an app-connected turn for a greeting", () => {
    expect(
      agentWelcomeMarker(
        "Created Gmail\n\n(App event from Ditto, not a message the person typed: they just connected Gmail.)"
      )
    ).toBeNull()
  })
})
