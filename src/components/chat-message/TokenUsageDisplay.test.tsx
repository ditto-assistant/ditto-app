import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it } from "vitest"
import type { TokenUsage } from "@/api/LLM"
import { TokenUsageDisplay } from "./TokenUsageDisplay"

afterEach(cleanup)

const baseUsage: TokenUsage = {
  model: "anthropic/claude-sonnet-5",
  agentTurns: 3,
  inputTokens: 120_000,
  cachedInputTokens: 90_000,
  outputTokens: 2_500,
  reasoningTokens: 700,
  embeddingCharacters: 350,
  costCredits: 8_300_000, // $0.0083
  billed: true,
  costAvailable: true,
}

describe("TokenUsageDisplay", () => {
  it("shows only the cost until the user expands usage details", () => {
    render(() => <TokenUsageDisplay usage={baseUsage} />)
    const trigger = screen.getByRole("button")
    expect(trigger.textContent).toBe("$0.0083")
    expect(trigger.getAttribute("aria-expanded")).toBe("false")
    expect(screen.queryByText("Total tokens")).toBeNull()
  })

  it("expands to the exact breakdown including cache and reasoning shares", () => {
    render(() => <TokenUsageDisplay usage={baseUsage} />)
    fireEvent.click(screen.getByRole("button"))
    expect(screen.getByText("122,500")).toBeTruthy()
    expect(screen.getByText("120,000")).toBeTruthy()
    expect(screen.getByText("2,500")).toBeTruthy()
    expect(screen.getByText("350")).toBeTruthy()
    expect(screen.getByText(/75% from cache/)).toBeTruthy()
    expect(screen.getByText(/incl\. 700 reasoning/)).toBeTruthy()
    expect(screen.getByText("Embedding billable characters")).toBeTruthy()
    expect(screen.getByText("anthropic/claude-sonnet-5")).toBeTruthy()
    expect(screen.getByText(/3 model calls, with input re-sent/)).toBeTruthy()
    const trigger = screen.getByRole("button")
    expect(trigger.getAttribute("aria-expanded")).toBe("true")
    fireEvent.click(trigger)
    expect(trigger.getAttribute("aria-expanded")).toBe("false")
    expect(trigger.textContent).toBe("$0.0083")
    expect(screen.queryByText("Total tokens")).toBeNull()
  })

  it("labels BYOK messages instead of showing a platform cost", () => {
    render(() => (
      <TokenUsageDisplay
        usage={{
          ...baseUsage,
          billed: false,
          costAvailable: false,
          byok: true,
          costCredits: 0,
        }}
      />
    ))
    expect(screen.getByRole("button").textContent).toContain(
      "Billed by your provider"
    )
    fireEvent.click(screen.getByRole("button"))
    expect(screen.getAllByText("Billed by your provider")).toHaveLength(2)
  })

  it("does not fabricate a zero cost when a billed cost is unavailable", () => {
    render(() => (
      <TokenUsageDisplay
        usage={{ ...baseUsage, costAvailable: false, costCredits: 0 }}
      />
    ))
    expect(screen.getByRole("button").textContent).toContain("Cost unavailable")
    expect(screen.queryByText("$0.00")).toBeNull()
  })

  it("labels an unpriced message without claiming a Ditto charge", () => {
    render(() => (
      <TokenUsageDisplay
        usage={{
          ...baseUsage,
          billed: false,
          costAvailable: false,
          costCredits: 0,
        }}
      />
    ))
    expect(screen.getByRole("button").textContent).toContain("No Ditto charge")
    expect(screen.queryByText("$0.00")).toBeNull()
  })

  it("shows the waived cost when Ditto covers a feedback turn", () => {
    render(() => (
      <TokenUsageDisplay
        usage={{
          ...baseUsage,
          billed: false,
          costCredits: 0,
          coveredByDitto: true,
          coveredCostCredits: 8_300_000,
        }}
      />
    ))
    expect(screen.getByRole("button").textContent).toContain(
      "$0.0083 covered by Ditto"
    )
    fireEvent.click(screen.getByRole("button"))
    expect(screen.getByText("Would have cost")).toBeTruthy()
    expect(screen.getByText("$0 · Covered by Ditto")).toBeTruthy()
  })

  it("omits the steps note for single-call messages", () => {
    render(() => <TokenUsageDisplay usage={{ ...baseUsage, agentTurns: 1 }} />)
    expect(screen.getByRole("button").textContent).not.toContain("steps")
  })

  it("shows the estimated input composition when provided", () => {
    render(() => (
      <TokenUsageDisplay
        usage={{
          ...baseUsage,
          estimatedInputBreakdown: {
            systemPromptTokens: 4_000,
            toolSchemaTokens: 6_000,
            historyTokens: 30_000,
          },
        }}
      />
    ))
    fireEvent.click(screen.getByRole("button"))
    expect(screen.getByText(/First-call input \(estimated\)/)).toBeTruthy()
    expect(screen.getByText("system 4.0K")).toBeTruthy()
    expect(screen.getByText("tools 6.0K")).toBeTruthy()
    expect(screen.getByText("history 30.0K")).toBeTruthy()
  })

  it("explains a multi-attempt model mismatch in order", () => {
    render(() => (
      <TokenUsageDisplay
        usage={{
          ...baseUsage,
          execution: {
            requestedModel: "openai/gpt-5.6-luna",
            finalModel: "openai/gpt-5.4-mini",
            finalProvider: "openrouter",
            totalAttempts: 2,
            attempts: [
              {
                ordinal: 1,
                routeKind: "native_provider",
                requestedModel: "openai/gpt-5.6-luna",
                canonicalModel: "openai/gpt-5.6-luna",
                provider: "openai",
                apiSurface: "chat_completions",
                outcome: "failed_pre_output",
                durationMs: 120,
                errorSummary: "Provider rejected the request",
              },
              {
                ordinal: 2,
                routeKind: "stable_cross_model",
                requestedModel: "openai/gpt-5.6-luna",
                canonicalModel: "openai/gpt-5.4-mini",
                provider: "openrouter",
                apiSurface: "chat_completions",
                outcome: "succeeded",
                durationMs: 850,
                finalBilled: true,
              },
            ],
          },
        }}
      />
    ))
    expect(screen.getByRole("button").textContent).toBe("$0.0083")
    expect(screen.queryByText("2 tries")).toBeNull()
    fireEvent.click(screen.getByRole("button"))
    expect(
      screen.getByText(
        /Requested openai\/gpt-5.6-luna; completed with openai\/gpt-5.4-mini/
      )
    ).toBeTruthy()
    expect(screen.getByText("2 tries")).toBeTruthy()
    expect(screen.getByText(/Try 1/)).toBeTruthy()
    expect(screen.getByText(/Try 2 · Final billed attempt/)).toBeTruthy()
    expect(
      screen.getByRole("region", { name: "Model execution attempts" })
    ).toBeTruthy()
  })
})
