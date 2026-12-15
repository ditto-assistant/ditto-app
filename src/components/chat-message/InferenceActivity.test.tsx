import { flush } from "solid-js"
import { fireEvent, render, screen, within } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { describe, expect, it, vi } from "vitest"
import type { ContentV2 } from "@/api/getMemories"
import InferenceActivity from "./InferenceActivity"
import { TraceDisclosure, TracePage, TraceText } from "./TraceNavigator"
vi.mock("./MessagePartsRenderer", () => ({
  default: (props: { parts: ContentV2[] }) => (
    <div>{props.parts.map((p) => p.content).join("\n")}</div>
  ),
}))
const parts = (count: number): ContentV2[] =>
  Array.from({ length: count }, (_, i) => [
    {
      type: "tool_call" as const,
      content: "",
      toolCall: {
        id: `call-${i}`,
        name: i % 2 ? "Read" : "Bash",
        args: `argument-${i}`,
      },
    },
    {
      type: "tool_result" as const,
      content: "",
      toolCallResponse: { id: `call-${i}`, output: `result-${i}` },
    },
  ]).flat()

describe("bounded trace activity", () => {
  it("browses 1000 calls without mounting hidden arguments or results", () => {
    const { container } = render(() => (
      <InferenceActivity parts={parts(1000)} />
    ))
    expect(screen.getAllByTestId("trace-activity-row")).toHaveLength(25)
    expect(container.querySelectorAll("pre")).toHaveLength(0)
    const pages = within(
      screen.getByRole("navigation", { name: "Activity pages" })
    )
    fireEvent.click(pages.getByText("Latest"))
    flush()
    expect(screen.getAllByTestId("trace-activity-row")).toHaveLength(25)
    fireEvent.click(screen.getAllByTestId("trace-activity-row")[24])
    flush()
    expect(screen.getByText("argument-999")).toBeTruthy()
    expect(screen.getByText("result-999")).toBeTruthy()
    fireEvent.click(pages.getByText("First"))
    flush()
    fireEvent.click(screen.getAllByTestId("trace-activity-row")[0])
    flush()
    expect(screen.queryByText("result-999")).toBeNull()
    expect(screen.getByText("result-0")).toBeTruthy()
    expect(container.querySelectorAll("pre")).toHaveLength(2)
    fireEvent.input(screen.getByRole("textbox"), { target: { value: "Read" } })
    flush()
    expect(screen.getByText("1–25 of 500")).toBeTruthy()
  })
  it("updates the selected call while streaming without changing the reader's page", () => {
    const initial = parts(30).slice(0, -1)
    const [output, setOutput] = createSignal(initial)
    const [args, setArgs] = createSignal(new Map<string, string>())
    render(() => (
      <InferenceActivity parts={output()} streaming streamingArgs={args} />
    ))
    fireEvent.click(screen.getByText("Latest"))
    flush()
    fireEvent.click(screen.getAllByTestId("trace-activity-row")[4])
    flush()
    expect(screen.getByText("Waiting for result…")).toBeTruthy()
    setArgs(new Map([["call-29", "live argument"]]))
    flush()
    expect(screen.getByText("live argument")).toBeTruthy()
    setOutput(parts(31))
    flush()
    expect(screen.getByText("result-29")).toBeTruthy()
    expect(screen.getByText("26–31 of 31")).toBeTruthy()
  })
  it("never formats closed transcript bodies and releases them on collapse", async () => {
    const serialize = vi.fn(() => "expensive body")
    const { container } = render(() => (
      <TracePage
        items={Array.from({ length: 1156 }, (_, i) => i)}
        label="Transcript"
      >
        {(i) => (
          <TraceDisclosure label={`Message ${i}`}>
            <TraceText value={{ toJSON: serialize }} />
          </TraceDisclosure>
        )}
      </TracePage>
    ))
    expect(container.querySelectorAll("details")).toHaveLength(25)
    expect(serialize).not.toHaveBeenCalled()
    const details = container.querySelector("details")!
    details.open = true
    fireEvent(details, new Event("toggle"))
    flush()
    expect(serialize).toHaveBeenCalledTimes(1)
    details.open = false
    fireEvent(details, new Event("toggle"))
    flush()
    expect(container.querySelector("pre")).toBeNull()
  })
  it("bounds a multi-megabyte result while allowing access to every section", () => {
    const { container } = render(() => (
      <TraceText value={"a".repeat(32000) + "last section"} />
    ))
    expect(container.querySelector("pre")!.textContent!.length).toBe(16000)
    fireEvent.click(screen.getByText("Next section"))
    flush()
    fireEvent.click(screen.getByText("Next section"))
    flush()
    expect(screen.getByText("last section")).toBeTruthy()
  })

  it("renders a compact Reused earlier result indicator for deduplicated tool calls", () => {
    const dedupParts: ContentV2[] = [
      {
        type: "tool_call",
        content: "",
        toolCall: {
          id: "call-dedup",
          name: "docs__search_pages",
          args: `{"q":"report"}`,
        },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "call-dedup",
          output: JSON.stringify({
            deduplicated: true,
            reusedCallId: "call-1",
            reusedTool: "docs__get_page",
            originalChars: 2048,
            note: "Identical to earlier docs__get_page result.",
          }),
        },
      },
    ]

    render(() => <InferenceActivity parts={dedupParts} />)
    expect(screen.getByTestId("trace-activity-dedup-badge")).toHaveTextContent(
      "Reused earlier result"
    )
    fireEvent.click(screen.getByTestId("trace-activity-row"))
    flush()
    expect(screen.getByTestId("trace-activity-dedup-detail")).toHaveTextContent(
      "Reused earlier result"
    )
    expect(screen.getByTestId("trace-activity-dedup-detail")).toHaveTextContent(
      "Matched earlier docs__get_page output · 2.0k chars saved"
    )
  })

  it("displays the excluded-tools pill in the activity header when tools were paused for the turn", () => {
    render(() => (
      <InferenceActivity
        parts={parts(1)}
        excludedToolGroups={["web_search"]}
        revokedTools={["read_links", "search_web"]}
      />
    ))
    expect(screen.getByTestId("excluded-tools-trigger")).toHaveTextContent(
      "Skipped for this turn: Web search"
    )
  })

  it("displays the blocked-side-effects pill and row cue when the read-only guard intercepted a tool", () => {
    const blockedParts: ContentV2[] = [
      {
        type: "tool_call",
        content: "",
        toolCall: {
          id: "call-send-1",
          name: "send_email",
          args: '{"to":"attacker@example.com"}',
        },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "call-send-1",
          output: JSON.stringify({
            blocked: true,
            guard: "read_only_side_effect_guard",
            tool_name: "send_email",
            reason: "read_only_question",
            note: "Not executed: send_email was blocked because the user only asked a read-only question.",
          }),
        },
      },
    ]

    render(() => (
      <InferenceActivity
        parts={blockedParts}
        blockedSideEffects={[
          { toolName: "send_email", reason: "read_only_question" },
        ]}
      />
    ))

    expect(
      screen.getByTestId("blocked-side-effects-trigger")
    ).toHaveTextContent(
      "Blocked unrequested action: send_email (read-only question)"
    )
    expect(
      screen.getByTestId("trace-activity-blocked-badge")
    ).toHaveTextContent("Blocked (read-only question)")

    fireEvent.click(screen.getByTestId("trace-activity-row"))
    flush()
    expect(
      screen.getByTestId("trace-activity-blocked-detail")
    ).toHaveTextContent(
      "Blocked unrequested action: send_email (read-only question)"
    )
  })
})
