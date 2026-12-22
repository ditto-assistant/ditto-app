import { Errored, flush } from "solid-js"
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import InferenceTraceTurn from "./InferenceTraceTurn"
import type { InferenceContext } from "@/lib/inferenceTrace"

const mocks = vi.hoisted(() => ({
  getContent: vi.fn(),
  observeTraces: vi.fn(),
  tracesError: false,
}))
vi.mock("@/api/inferenceEndpoints", () => ({
  getInferenceTraceContent: mocks.getContent,
}))
vi.mock("@/hooks/useInferenceEndpoints", () => ({
  useInferenceTraces: () => {
    mocks.observeTraces()
    return {
      isPending: false,
      get isError() {
        return mocks.tracesError
      },
      isRefetchError: false,
      get data() {
        if (mocks.tracesError) throw new Error("traces fetch failed")
        return {
          traces: [
            {
              id: "trace-2",
              createdAt: "2026-09-06T12:01:00Z",
              kind: "tool_round",
              model: "Claude",
              promptTokens: 20,
              completionTokens: 5,
            },
            {
              id: "trace-1",
              createdAt: "2026-09-06T12:00:00Z",
              kind: "chat",
              model: "Claude",
              promptTokens: 10,
              completionTokens: 3,
            },
          ],
        }
      },
    }
  },
}))
vi.mock("./MessagePartsRenderer", () => ({
  default: (props: { parts: { content?: string }[] }) => (
    <div>{props.parts.map((p) => p.content).join("\n")}</div>
  ),
}))
const context: InferenceContext = {
  kind: "tool_round",
  requestedModel: "Claude",
  model: "Claude",
  provider: "",
  api: "anthropic",
  traceId: "trace-1",
  sessionId: "session-1",
  omittedAttachments: 0,
  compactedToolResults: 0,
}

describe("InferenceTraceTurn", () => {
  beforeEach(() => {
    mocks.tracesError = false
  })
  it("shows consecutive activity and opens traces after persisted cache restores dates as strings", async () => {
    mocks.getContent.mockReset().mockResolvedValue({
      ok: {
        trace: {
          request: { messages: [{ role: "tool", content: "result" }] },
        },
        systemPrompt: "Original instructions",
      },
    })
    render(() => (
      <InferenceTraceTurn
        context={context}
        input={[{ type: "text", content: "Inspect the repo" }]}
        output={[
          { type: "text", content: "Reading files" },
          { type: "text", content: "Running checks" },
        ]}
      />
    ))
    expect(screen.getAllByText("Your prompt")).toHaveLength(1)
    expect(
      screen.getByTestId("inference-agent-activity").textContent
    ).toContain("Reading files\nRunning checks")
    expect(mocks.getContent).not.toHaveBeenCalled()
    fireEvent.click(
      screen.getByRole("button", { name: "System prompt & trace" })
    )
    flush()
    await waitFor(() =>
      expect(screen.getByText("Original instructions")).toBeTruthy()
    )
    expect(screen.getByText("1. Tool result")).toBeTruthy()
    expect(screen.getByText("Session requests (2)")).toBeTruthy()
  })
  it("observes session traces only while open and keeps the selected trace on reopen", async () => {
    mocks.observeTraces.mockClear()
    mocks.getContent
      .mockReset()
      .mockResolvedValue({ ok: { trace: {}, systemPrompt: "" } })
    render(() => (
      <InferenceTraceTurn context={context} input={[]} output={[]} />
    ))
    expect(mocks.observeTraces).not.toHaveBeenCalled()
    const toggle = screen.getByRole("button", { name: "System prompt & trace" })
    fireEvent.click(toggle)
    flush()
    await waitFor(() => expect(mocks.observeTraces).toHaveBeenCalledTimes(1))
    const details = screen
      .getByText("Session requests (2)")
      .closest("details") as HTMLDetailsElement
    details.open = true
    fireEvent(details, new Event("toggle"))
    flush()
    fireEvent.click(screen.getByText("20 in / 5 out"))
    await waitFor(() =>
      expect(mocks.getContent).toHaveBeenCalledWith("trace-2")
    )
    fireEvent.click(toggle)
    flush()
    expect(screen.queryByLabelText("Request inspector")).toBeNull()
    mocks.getContent.mockClear()
    fireEvent.click(toggle)
    flush()
    await waitFor(() =>
      expect(mocks.getContent).toHaveBeenCalledWith("trace-2")
    )
    expect(mocks.getContent).not.toHaveBeenCalledWith("trace-1")
  })
  it("does not replay the human prompt on a live tool continuation", () => {
    render(() => (
      <InferenceTraceTurn
        context={context}
        streaming
        input={[{ type: "text", content: "Repeated prompt" }]}
        output={[{ type: "text", content: "Working" }]}
      />
    ))
    expect(screen.queryByText("Repeated prompt")).toBeNull()
    expect(screen.getByRole("status").textContent).toBe("Streaming")
  })
  it("collapses harness housekeeping and labels its input accurately", () => {
    render(() => (
      <InferenceTraceTurn
        context={{ ...context, kind: "aside" }}
        input={[{ type: "text", content: "Generate a title" }]}
        output={[{ type: "text", content: "Title" }]}
      />
    ))
    expect(screen.queryByText("Generate a title")).toBeNull()
    fireEvent.click(
      screen.getByRole("button", { name: "Show harness request" })
    )
    flush()
    expect(screen.getByText("Harness input")).toBeTruthy()
    expect(screen.queryByText("Your prompt")).toBeNull()
  })
  it("distinguishes unavailable prompt storage from a request with no prompt", async () => {
    mocks.getContent.mockResolvedValue({
      ok: { trace: {}, systemPrompt: "", systemPromptAvailable: false },
    })
    render(() => (
      <InferenceTraceTurn context={context} input={[]} output={[]} />
    ))
    fireEvent.click(
      screen.getByRole("button", { name: "System prompt & trace" })
    )
    flush()
    await waitFor(() =>
      expect(
        screen.getByText("The saved system prompt is unavailable.")
      ).toBeTruthy()
    )
  })
  it("does not crash the surrounding error boundary when the session traces query errors", async () => {
    mocks.tracesError = true
    mocks.getContent.mockReset().mockResolvedValue({
      ok: { trace: {}, systemPrompt: "Original instructions" },
    })
    render(() => (
      <Errored fallback={() => <div>chat-crashed</div>}>
        <InferenceTraceTurn context={context} input={[]} output={[]} />
      </Errored>
    ))
    fireEvent.click(
      screen.getByRole("button", { name: "System prompt & trace" })
    )
    flush()
    await waitFor(() =>
      expect(screen.getByText("Original instructions")).toBeTruthy()
    )
    expect(screen.queryByText("chat-crashed")).toBeNull()
  })
})
