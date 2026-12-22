/// <reference lib="dom" />
import { render, screen } from "@solidjs/testing-library"

import { describe, expect, it, vi } from "vitest"

vi.mock("@/i18n", () => ({
  msg: (text: string) => text,
  useT: () => (text: string) => text,
  T: (props: { children: JSX.Element }) => props.children,
}))

import { startGuidePrompt } from "@/components/workflows/startGuide"
import { WorkflowGuideCard } from "./WorkflowGuideCard"
import { WorkflowGuideSchema } from "./workflowGuideCardProtocol"
import type { JSX } from "@solidjs/web"

describe("a guide started in a chat", () => {
  const result = {
    kind: "workflow_guide",
    recipeId: "r1",
    recipeName: "Plan a trip",
    instructions: "Ask about dates, then propose three itineraries.",
    howToFollow: "This is a guide the user saved…",
    questions: [{ name: "where", type: "string" }],
  }

  it("shows that it started, and never its instructions", () => {
    const guide = WorkflowGuideSchema.parse(result)
    expect(guide).not.toHaveProperty("instructions")
    render(() => <WorkflowGuideCard guide={guide} />)
    expect(screen.getByText("Guide started")).toBeTruthy()
    expect(screen.getByText("Plan a trip")).toBeTruthy()
    expect(screen.queryByText(/three itineraries/)).toBeNull()
  })

  it("is started from outside a chat by asking for it by name", () => {
    expect(startGuidePrompt(" Plan a trip ")).toBe(
      'Start my guide "Plan a trip".'
    )
  })
})
