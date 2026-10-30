import { flush } from "solid-js"
/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"

import { describe, expect, it, vi } from "vitest"
import InferenceTurnHeader from "./InferenceTurnHeader"
import type { JSX } from "@solidjs/web"

const mocks = vi.hoisted(() => ({ getContent: vi.fn() }))

vi.mock("lucide-solid", () => {
  const Icon = (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  )
  return {
    Braces: Icon,
    ChevronDown: Icon,
    ChevronRight: Icon,
    Cpu: Icon,
    Paperclip: Icon,
    ShieldCheck: Icon,
    Wrench: Icon,
  }
})

vi.mock("@/api/inferenceEndpoints", () => ({
  getInferenceTraceContent: mocks.getContent,
}))

describe("InferenceTurnHeader", () => {
  it("labels the kind, shows the model mapping, and loads the system prompt on demand", async () => {
    mocks.getContent.mockResolvedValue({
      ok: { trace: {}, systemPrompt: "You are Claude Code." },
    })
    render(() => (
      <InferenceTurnHeader
        showSystemPrompt
        context={{
          kind: "auto_review",
          requestedModel: "claude-haiku-4-5",
          model: "z-ai/glm-5.3-flash",
          provider: "openrouter",
          api: "anthropic",
          traceId: "t1",
          sessionId: "s1",
          omittedAttachments: 0,
          compactedToolResults: 0,
        }}
      />
    ))
    expect(screen.queryByTestId("inference-omitted-attachments")).toBeNull()
    expect(screen.getByText("Auto-mode review")).toBeTruthy()
    expect(
      screen.getByText("claude-haiku-4-5 → z-ai/glm-5.3-flash")
    ).toBeTruthy()
    fireEvent.click(screen.getByText("System prompt"))
    flush()
    await waitFor(() =>
      expect(screen.getByText("You are Claude Code.")).toBeTruthy()
    )
    expect(mocks.getContent).toHaveBeenCalledWith("t1")
  })

  it("says when the turn's attachments were not saved", () => {
    render(() => (
      <InferenceTurnHeader
        showSystemPrompt
        context={{
          kind: "chat",
          requestedModel: "",
          model: "openai/gpt-5.6-luna",
          provider: "openrouter",
          api: "anthropic",
          traceId: "",
          sessionId: "",
          omittedAttachments: 2,
          compactedToolResults: 0,
        }}
      />
    ))
    expect(
      screen.getByTestId("inference-omitted-attachments").textContent
    ).toMatch(/Attachments not saved: 2/)
  })

  it("says how many earlier tool results were compacted", () => {
    render(() => (
      <InferenceTurnHeader
        showSystemPrompt
        context={{
          kind: "chat",
          requestedModel: "claude-sonnet-5",
          model: "anthropic/claude-sonnet-5",
          provider: "openrouter",
          api: "anthropic",
          traceId: "",
          sessionId: "",
          omittedAttachments: 0,
          compactedToolResults: 3,
        }}
      />
    ))
    expect(screen.getByTestId("inference-compacted").textContent).toMatch(
      /Earlier tool results compacted: 3/
    )
  })
})
