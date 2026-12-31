import { flush } from "solid-js"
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
  it("labels pending controller usage without claiming the step was free", () => {
    render(() => (
      <TokenUsageDisplay
        detailsOnly
        usage={{
          ...baseUsage,
          execution: {
            requestedModel: "main",
            finalModel: "main",
            totalAttempts: 0,
            attempts: [],
            orchestration: {
              mode: "mercury_jev",
              mainModel: "main",
              costNanoUsd: 1000,
              limitNanoUsd: 1e9,
              steps: [
                {
                  role: "jev",
                  model: "typesafe/jev-1.13",
                  elapsedMs: 20,
                  costNanoUsd: 0,
                  usagePending: true,
                },
              ],
            },
          },
        }}
      />
    ))
    flush()
    expect(screen.getByLabelText("Tool orchestration")).toHaveTextContent(
      "Usage pending"
    )
    expect(screen.getByLabelText("Tool orchestration")).toHaveTextContent(
      "Model time"
    )
    expect(screen.getByLabelText("Tool orchestration")).toHaveTextContent(
      "Model spend: <$0.00001"
    )
    expect(
      screen.getByLabelText("Tool orchestration").querySelector("li")
    ).not.toHaveTextContent("$0.00000")
  })
  it("totals measured tool time without counting the tool as a model call", () => {
    render(() => (
      <TokenUsageDisplay
        detailsOnly
        usage={{
          ...baseUsage,
          execution: {
            requestedModel: "main",
            finalModel: "main",
            totalAttempts: 0,
            attempts: [],
            orchestration: {
              mode: "mercury",
              mainModel: "main",
              costNanoUsd: 1_003_000,
              limitNanoUsd: 1e9,
              steps: [
                {
                  role: "mercury",
                  model: "mercury",
                  elapsedMs: 100,
                  costNanoUsd: 1000,
                },
                {
                  role: "tool",
                  model: "search_web",
                  elapsedMs: 900,
                  costNanoUsd: 1_000_000,
                },
                {
                  role: "final",
                  model: "main",
                  elapsedMs: 1500,
                  costNanoUsd: 2000,
                },
              ],
            },
          },
        }}
      />
    ))
    flush()
    const trace = screen.getByLabelText("Tool orchestration")
    expect(trace).toHaveTextContent(/Model and tool time.*2\.5 s/)
    expect(trace).toHaveTextContent(/Model calls.*2/)
    expect(screen.queryByText(/3 model calls, with input/)).toBeNull()
  })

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
    flush()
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
    flush()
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
    flush()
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

  it.each([
    [{ planShare: 0.0089 }, "0.89% of weekly usage"],
    [
      { planShare: 0.002, walletCredits: 5_000_000 },
      "0.2% of weekly usage + 5M Ditto usage credits",
    ],
    [{ planShare: 0, walletCredits: 5_000_000 }, "5M Ditto usage credits"],
  ])("shows what a weekly plan paid, not money: %o", (funding, label) => {
    render(() => (
      <TokenUsageDisplay
        usage={{
          ...baseUsage,
          billed: true,
          costAvailable: true,
          costCredits: 102_000_000,
          ...funding,
        }}
      />
    ))
    const line = screen.getByRole("button")
    expect(line).toHaveTextContent(label)
    expect(line).not.toHaveTextContent("$")
    if (!funding.planShare) expect(line).not.toHaveTextContent("weekly")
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
    flush()
    expect(screen.getByText("Would have cost")).toBeTruthy()
    expect(screen.getByText("$0 · Covered by Ditto")).toBeTruthy()
  })

  it("omits the steps note for single-call messages", () => {
    render(() => <TokenUsageDisplay usage={{ ...baseUsage, agentTurns: 1 }} />)
    expect(screen.getByRole("button").textContent).not.toContain("steps")
  })

  it("says why a short reply in a long chat costs more", () => {
    render(() => (
      <TokenUsageDisplay
        detailsOnly
        usage={{
          ...baseUsage,
          agentTurns: 1,
          inputTokens: 106_641,
          cachedInputTokens: undefined,
          outputTokens: 4,
          longPrompt: { thresholdTokens: 100_000, inputRateMultiplier: 5 },
        }}
      />
    ))
    expect(screen.getByTestId("token-usage-long-prompt")).toHaveTextContent(
      "Long chats cost more: from 100,000 input tokens in one model call, this model charges 5× its usual input rate."
    )
  })

  it("says nothing about long chats at the usual rate", () => {
    render(() => <TokenUsageDisplay detailsOnly usage={baseUsage} />)
    expect(screen.queryByTestId("token-usage-long-prompt")).toBeNull()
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
    flush()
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
    // Collapsed, the reply already says another model answered: the user
    // picked gpt-5.6-luna and must not have to open the cost to learn it
    // came from gpt-5.4-mini (backend#2306).
    const button = screen.getByRole("button")
    expect(button).toHaveTextContent("$0.0083")
    const fallback = screen.getByTestId("token-usage-fallback-summary")
    expect(fallback).toHaveTextContent("· Answered by gpt-5.4-mini")
    expect(fallback.getAttribute("title")).toBe(
      "openai/gpt-5.6-luna couldn't start this reply, so openai/gpt-5.4-mini answered instead."
    )
    expect(screen.queryByText("2 tries")).toBeNull()
    fireEvent.click(screen.getByRole("button"))
    flush()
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

  const autoExecution = (reason: string, level = "quick") => ({
    routing: { mode: "auto", level, tier: "strong", reason, decisionMs: 180 },
    requestedModel: "openai/gpt-6.1-sol",
    finalModel: "openai/gpt-6.1-sol",
    finalProvider: "openrouter",
    totalAttempts: 1,
    attempts: [
      {
        ordinal: 1,
        routeKind: "primary",
        requestedModel: "openai/gpt-6.1-sol",
        canonicalModel: "openai/gpt-6.1-sol",
        provider: "openrouter",
        outcome: "succeeded",
        durationMs: 4200,
        finalBilled: true,
      },
    ],
  })

  it("names Auto's model beside the cost, and in the details why and how long", () => {
    render(() => (
      <TokenUsageDisplay
        usage={{ ...baseUsage, execution: autoExecution("hard") }}
      />
    ))

    // Collapsed, the reply shows its cost and the model Auto gave it, named
    // without its vendor prefix and without an "Auto picked" label.
    expect(screen.getByRole("button")).toHaveTextContent("$0.0083")
    expect(screen.getByTestId("token-usage-auto-summary")).toHaveTextContent(
      "· gpt-6.1-sol"
    )
    expect(screen.getByRole("button").textContent).not.toContain("picked")
    expect(screen.queryByTestId("token-usage-auto")).toBeNull()

    fireEvent.click(screen.getByRole("button"))
    flush()

    const auto = screen.getByTestId("token-usage-auto")
    expect(auto).toHaveTextContent("Tuned by Auto · Quick")
    expect(auto).toHaveTextContent("A hard question, so a stronger model.")
    // The model that answered and the time it took stay in plain view.
    expect(screen.getAllByText(/openai\/gpt-6\.1-sol/).length).toBeGreaterThan(
      0
    )
    expect(screen.getByTestId("token-usage-time")).toHaveTextContent("4.2 s")
    // The model was chosen, not fallen back to: no fallback notice.
    expect(screen.queryByText(/after provider fallback/)).toBeNull()
  })

  it("lists the reasoning Auto chose in the details", () => {
    const execution = autoExecution("simple")
    render(() => (
      <TokenUsageDisplay
        detailsOnly
        usage={{
          ...baseUsage,
          execution: {
            ...execution,
            routing: { ...execution.routing, effort: "medium" },
          },
        }}
      />
    ))
    expect(screen.getByText("Reasoning")).toBeInTheDocument()
    expect(screen.getByText("Medium")).toBeInTheDocument()
  })

  it("names the capability Auto chose, weighted by rung", () => {
    render(() => (
      <TokenUsageDisplay
        detailsOnly
        usage={{ ...baseUsage, execution: autoExecution("hard") }}
      />
    ))
    expect(screen.getByText("Capability")).toBeInTheDocument()
    const tier = screen.getByTestId("token-usage-tier")
    expect(tier).toHaveTextContent(/^Strong$/)
    expect(tier).toHaveAttribute("data-tier", "2")
  })

  it.each([
    ["simple", "A simple message, so the fastest model."],
    ["standard", "Everyday work at this Auto level."],
    ["continuing", "Stayed on this conversation's model."],
    [
      "unavailable",
      "The usual model isn't available to you, so another answered.",
    ],
    ["undecided", "Used this Auto level's usual model."],
    ["a-reason-from-a-newer-backend", "Used this Auto level's usual model."],
  ])("explains the %s reason in plain words", (reason, sentence) => {
    render(() => (
      <TokenUsageDisplay
        usage={{ ...baseUsage, execution: autoExecution(reason, "balanced") }}
      />
    ))
    fireEvent.click(screen.getByRole("button"))
    flush()

    const auto = screen.getByTestId("token-usage-auto")
    expect(auto).toHaveTextContent("Auto · Balanced")
    expect(auto).toHaveTextContent(sentence)
  })

  it("credits a fallback model to the fallback, not to Auto", () => {
    const execution = autoExecution("hard")
    render(() => (
      <TokenUsageDisplay
        usage={{
          ...baseUsage,
          execution: {
            ...execution,
            finalModel: "openai/gpt-5.4-mini",
            totalAttempts: 2,
            attempts: [
              { ...execution.attempts[0]!, outcome: "failed_pre_output" },
              {
                ...execution.attempts[0]!,
                ordinal: 2,
                routeKind: "stable_cross_model",
                canonicalModel: "openai/gpt-5.4-mini",
                fallbackReason: "model_fallback",
              },
            ],
          },
        }}
      />
    ))
    expect(
      screen.getByTestId("token-usage-fallback-summary")
    ).toHaveTextContent("· Answered by gpt-5.4-mini")
    expect(screen.queryByTestId("token-usage-auto-summary")).toBeNull()
  })

  it("does not call an Auto pick a fallback when only the names differ", () => {
    // Auto's requested model can be the "ditto/auto" alias. With one clean
    // attempt there was no fallback, whatever the final model is called.
    const execution = autoExecution("hard")
    render(() => (
      <TokenUsageDisplay
        usage={{
          ...baseUsage,
          execution: { ...execution, requestedModel: "ditto/auto" },
        }}
      />
    ))
    expect(screen.queryByTestId("token-usage-fallback-summary")).toBeNull()
    expect(screen.getByTestId("token-usage-auto-summary")).toHaveTextContent(
      "· gpt-6.1-sol"
    )
    // Nor do the details claim a provider fallback.
    fireEvent.click(screen.getByRole("button"))
    flush()
    expect(screen.queryByText(/after provider fallback/)).toBeNull()
  })

  it("names no fallback when the requested model answered", () => {
    const { routing: _routing, ...picked } = autoExecution("hard")
    render(() => (
      <TokenUsageDisplay usage={{ ...baseUsage, execution: picked }} />
    ))
    expect(screen.queryByTestId("token-usage-fallback-summary")).toBeNull()
    expect(screen.getByRole("button").textContent).toBe("$0.0083")
  })

  it("shows no Auto line for a model the user picked", () => {
    const { routing: _routing, ...picked } = autoExecution("hard")
    render(() => (
      <TokenUsageDisplay usage={{ ...baseUsage, execution: picked }} />
    ))
    fireEvent.click(screen.getByRole("button"))
    flush()

    expect(screen.queryByTestId("token-usage-auto")).toBeNull()
    expect(screen.queryByTestId("token-usage-auto-summary")).toBeNull()
    expect(screen.getByTestId("token-usage-time")).toHaveTextContent("4.2 s")
  })

  it("names no model when the one that answered is not known", () => {
    const { finalModel: _finalModel, ...execution } = autoExecution("hard")
    render(() => <TokenUsageDisplay usage={{ ...baseUsage, execution }} />)

    expect(screen.getByTestId("token-usage-auto-summary")).toHaveTextContent(
      "· Auto"
    )
  })

  it("shows no total time when some attempts are not listed", () => {
    const execution = autoExecution("hard")
    render(() => (
      <TokenUsageDisplay
        usage={{
          ...baseUsage,
          execution: {
            ...execution,
            totalAttempts: execution.attempts.length + 1,
          },
        }}
      />
    ))
    fireEvent.click(screen.getByRole("button"))
    flush()

    expect(screen.queryByTestId("token-usage-time")).toBeNull()
  })

  it("does not call a reply Auto's when its routing is in another mode", () => {
    const execution = autoExecution("hard")
    render(() => (
      <TokenUsageDisplay
        usage={{
          ...baseUsage,
          execution: {
            ...execution,
            routing: { ...execution.routing!, mode: "" },
          },
        }}
      />
    ))
    fireEvent.click(screen.getByRole("button"))
    flush()

    expect(screen.queryByTestId("token-usage-auto-summary")).toBeNull()
    expect(screen.queryByTestId("token-usage-auto")).toBeNull()
  })

  it("shows a measured time of zero, and no time when none was measured", () => {
    const execution = autoExecution("hard")
    const timed = (durationMs: number | undefined) => ({
      ...execution,
      attempts: [{ ...execution.attempts[0]!, durationMs }],
    })
    const { unmount } = render(() => (
      <TokenUsageDisplay usage={{ ...baseUsage, execution: timed(0) }} />
    ))
    fireEvent.click(screen.getByRole("button"))
    flush()
    expect(screen.getByTestId("token-usage-time")).toHaveTextContent("0.0 s")
    unmount()

    render(() => (
      <TokenUsageDisplay
        usage={{ ...baseUsage, execution: timed(undefined) }}
      />
    ))
    fireEvent.click(screen.getByRole("button"))
    flush()
    expect(screen.queryByTestId("token-usage-time")).toBeNull()
  })

  it("shows the total time only when every attempt was timed", () => {
    const execution = autoExecution("hard")
    const first = execution.attempts[0]!
    const attempts = (second: number | undefined) => ({
      ...execution,
      totalAttempts: 2,
      attempts: [
        { ...first, outcome: "failed", durationMs: 1200 },
        { ...first, ordinal: 2, durationMs: second },
      ],
    })
    const { unmount } = render(() => (
      <TokenUsageDisplay usage={{ ...baseUsage, execution: attempts(3000) }} />
    ))
    fireEvent.click(screen.getByRole("button"))
    flush()
    expect(screen.getByTestId("token-usage-time")).toHaveTextContent("4.2 s")
    unmount()

    // One attempt has no time: 1.2 s would be shown as the total, and it is
    // not. Each attempt's own time is still listed with it.
    render(() => (
      <TokenUsageDisplay
        usage={{ ...baseUsage, execution: attempts(undefined) }}
      />
    ))
    fireEvent.click(screen.getByRole("button"))
    flush()
    expect(screen.queryByTestId("token-usage-time")).toBeNull()
    expect(screen.getByText(/failed · 1\.2 s/)).toBeInTheDocument()
  })

  it("keeps a lone fallback reason, unlisted tries, and a missing provider visible", () => {
    const execution = autoExecution("hard")
    const { finalProvider: _provider, ...withoutProvider } = execution
    const { unmount } = render(() => (
      <TokenUsageDisplay
        usage={{
          ...baseUsage,
          execution: {
            ...withoutProvider,
            totalAttempts: 1,
            attempts: [
              {
                ...execution.attempts[0]!,
                fallbackReason: "Primary route was saturated",
              },
            ],
          },
        }}
      />
    ))
    fireEvent.click(screen.getByRole("button"))
    flush()
    expect(screen.getByText("Primary route was saturated")).toBeInTheDocument()
    expect(screen.getByText(/provider unavailable/)).toBeInTheDocument()
    unmount()

    render(() => (
      <TokenUsageDisplay
        usage={{
          ...baseUsage,
          execution: { ...execution, totalAttempts: 3, attempts: [] },
        }}
      />
    ))
    fireEvent.click(screen.getByRole("button"))
    flush()
    expect(screen.getByText("3 tries")).toBeInTheDocument()
    expect(screen.queryByText(/provider unavailable/)).toBeNull()
  })
})

it("keeps the billing summary shrinkable for narrow chat rails", () => {
  const { container } = render(() => (
    <TokenUsageDisplay usage={{ ...baseUsage, byok: true, billed: false }} />
  ))
  const summary = container.querySelector(".chat-token-usage-summary")!
  expect(summary).not.toHaveClass("min-w-max")
  expect(summary).not.toHaveClass("shrink-0")
})

describe("Bittensor provenance (DITTO-3078)", () => {
  const servedBy = (finalProvider: string | undefined) => ({
    ...baseUsage,
    model: "chutes/zai-org/GLM-5.2-TEE",
    execution: {
      requestedModel: "chutes/zai-org/GLM-5.2-TEE",
      finalModel: "chutes/zai-org/GLM-5.2-TEE",
      finalProvider,
      totalAttempts: 1,
      attempts: [],
    },
  })

  it.each([
    ["chutes", "On Bittensor · Chutes (SN64)"],
    ["gm", "On Bittensor · GM (SN28)"],
    ["engy", "On Bittensor · Engy"],
    ["chutes-byok", "On Bittensor · Chutes (SN64)"],
  ])("names %s as a Bittensor provider", (provider, label) => {
    render(() => <TokenUsageDisplay detailsOnly usage={servedBy(provider)} />)
    flush()
    const line = screen.getByTestId("token-usage-provider")
    expect(line).toHaveTextContent(label)
    expect(line).toHaveAttribute("data-network", "bittensor")
    // Low weight: the same muted provider line, not a badge of its own.
    expect(line).toHaveClass("text-muted-foreground/60")
    expect(line).not.toHaveTextContent(new RegExp(`· ${provider}$`))
  })

  it("leaves every other provider as its raw id", () => {
    render(() => (
      <TokenUsageDisplay detailsOnly usage={servedBy("openrouter")} />
    ))
    flush()
    const line = screen.getByTestId("token-usage-provider")
    expect(line).toHaveTextContent("· openrouter")
    expect(line).not.toHaveTextContent("Bittensor")
    expect(line).not.toHaveAttribute("data-network")
  })

  it("claims nothing when the provider is unknown", () => {
    render(() => <TokenUsageDisplay detailsOnly usage={servedBy(undefined)} />)
    flush()
    expect(screen.queryByTestId("token-usage-provider")).toBeNull()
    expect(screen.queryByText(/Bittensor/)).toBeNull()
    expect(screen.getByText(/provider unavailable/)).toBeInTheDocument()
  })

  it("shows behind the cost when expanded, too", () => {
    render(() => <TokenUsageDisplay usage={servedBy("gm")} />)
    expect(screen.queryByText(/On Bittensor/)).toBeNull()
    fireEvent.click(screen.getByRole("button"))
    flush()
    expect(screen.getByTestId("token-usage-provider")).toHaveTextContent(
      "On Bittensor · GM (SN28)"
    )
  })
})

describe("Pipeline timings breakdown", () => {
  it("shows wall time, first text, decode rate, phases, and slowest stages", () => {
    render(() => (
      <TokenUsageDisplay
        detailsOnly
        usage={{
          ...baseUsage,
          timings: {
            wallMs: 12_400,
            queueWaitMs: 180,
            preModelMs: 920,
            firstVisibleTextMs: 2_350,
            ttftTotalMs: 1_850,
            reasoningMs: 1_200,
            decodeMs: 4_100,
            toolMs: 3_600,
            postStreamMs: 450,
            tokensPerSec: 112.4,
            stages: [
              { name: "prep.system_prompt", ms: 50 },
              { name: "fetch.memories", ms: 280 },
              { name: "memory_search.lexical", ms: 2_100, calls: 3 },
              { name: "post.save_pair", ms: 190 },
              { name: "setup.hotload_app_tools", ms: 640 },
            ],
          },
        }}
      />
    ))
    flush()
    const time = screen.getByTestId("token-usage-time")
    expect(time).toHaveTextContent("12.4 s")
    expect(time).toHaveTextContent("first text 2.4 s")
    expect(time).toHaveTextContent("112.4 tok/s")

    const pipeline = screen.getByTestId("token-usage-pipeline-timings")
    expect(pipeline).toHaveTextContent("queue 180 ms")
    expect(pipeline).toHaveTextContent("prep 920 ms")
    expect(pipeline).toHaveTextContent("TTFT 1.9 s")
    expect(pipeline).toHaveTextContent("reasoning 1.2 s")
    expect(pipeline).toHaveTextContent("decode 4.1 s")
    expect(pipeline).toHaveTextContent("tools 3.6 s")
    expect(pipeline).toHaveTextContent("save 450 ms")
    expect(pipeline).toHaveTextContent("memory_search.lexical 2.1 s (×3)")
    expect(pipeline).toHaveTextContent("setup.hotload_app_tools 640 ms")
    // Only top 4 stages are shown to keep the panel compact.
    expect(pipeline).not.toHaveTextContent("prep.system_prompt")
  })

  it("omits pipeline phases when timings are absent", () => {
    render(() => <TokenUsageDisplay detailsOnly usage={baseUsage} />)
    flush()
    expect(screen.queryByTestId("token-usage-pipeline-timings")).toBeNull()
    expect(screen.queryByTestId("routed-tool-groups")).toBeNull()
    expect(screen.queryByTestId("excluded-tools-pill")).toBeNull()
    expect(screen.queryByTestId("memory-computation-pill")).toBeNull()
  })

  it("renders routed tool groups and memory verification summary when present", () => {
    render(() => (
      <TokenUsageDisplay
        detailsOnly
        usage={{
          ...baseUsage,
          routedToolGroups: [
            {
              server: "github",
              active: 6,
              total: 25,
              expanded: true,
              reason: "mentioned",
            },
            {
              server: "slack",
              active: 0,
              total: 20,
              expanded: false,
              reason: "collapsed",
            },
          ],
          excludedToolGroups: ["web_search"],
          revokedTools: ["read_links", "search_web"],
          blockedSideEffects: [
            { toolName: "send_email", reason: "read_only_question" },
          ],
          memoryComputation: {
            memoriesAnalyzed: 5,
            summary:
              "Spans 14 days (2026-01-01 to 2026-01-15) across 5 unique memories",
            operation: "date_math",
            details: ["Date range: 2026-01-01 to 2026-01-15 (14 days)"],
            durationMs: 7,
            verified: true,
          },
        }}
      />
    ))
    flush()

    const groups = screen.getByTestId("routed-tool-groups")
    expect(groups).toHaveTextContent("github")
    expect(groups).toHaveTextContent("6/25")
    expect(groups).toHaveTextContent("1 collapsed")

    const excluded = screen.getByTestId("excluded-tools-trigger")
    expect(excluded).toHaveTextContent("Skipped for this turn: Web search")
    fireEvent.click(excluded)
    flush()
    expect(screen.getByTestId("excluded-tools-details")).toHaveTextContent(
      "read_links, search_web"
    )

    const blocked = screen.getByTestId("blocked-side-effects-trigger")
    expect(blocked).toHaveTextContent(
      "Blocked unrequested action: send_email (read-only question)"
    )
    fireEvent.click(blocked)
    flush()
    expect(
      screen.getByTestId("blocked-side-effects-details")
    ).toHaveTextContent("send_email")

    const verification = screen.getByTestId("memory-computation-trigger")
    expect(verification).toHaveTextContent("Verified across 5 memories")
    fireEvent.click(verification)
    flush()
    expect(screen.getByTestId("memory-computation-details")).toHaveTextContent(
      "Spans 14 days"
    )
  })
})
