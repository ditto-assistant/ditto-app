import { describe, expect, it } from "vitest"
import type { AgentJobEvent } from "@/api/agentJobs"
import {
  PI_JOB_EVENTS,
  PI_JOB_OUTPUT,
  PI_JOB_PROMPT,
} from "@/simulator/piJobFixture"
import {
  collapseAdjacentDuplicateActions,
  isHarnessSessionLog,
  jobTranscript,
} from "./jobTranscript"

function event(
  id: number,
  eventType: string,
  label: string,
  content: string
): AgentJobEvent {
  return {
    id,
    jobId: "job-1",
    eventType,
    payload: { label, content },
    createdAt: `2026-09-23T23:13:${String(id).padStart(2, "0")}Z`,
  }
}

describe("collapseAdjacentDuplicateActions", () => {
  it("collapses a replayed tool start with a distinct event id", () => {
    const events = [
      event(1, "agent_action", "bash", '{"command":"pwd"}'),
      event(2, "agent_action", "bash", '{"command":"pwd"}'),
      event(3, "agent_observation", "bash", "/workspace"),
    ]

    expect(
      collapseAdjacentDuplicateActions(events).map((item) => item.id)
    ).toEqual([1, 3])
  })

  it("preserves an intentional repeat after its result", () => {
    const events = [
      event(1, "agent_action", "read", '{"path":"README.md"}'),
      event(2, "agent_observation", "read", "first"),
      event(3, "agent_action", "read", '{"path":"README.md"}'),
      event(4, "agent_observation", "read", "second"),
    ]

    expect(collapseAdjacentDuplicateActions(events)).toEqual(events)
  })

  it("preserves adjacent actions when either the tool or arguments differ", () => {
    const events = [
      event(1, "agent_action", "read", '{"path":"a.txt"}'),
      event(2, "agent_action", "read", '{"path":"b.txt"}'),
      event(3, "agent_action", "bash", '{"path":"b.txt"}'),
    ]

    expect(collapseAdjacentDuplicateActions(events)).toEqual(events)
  })
})

describe("jobTranscript", () => {
  it("renders a run as prompt, tool call with its result, and the answer", () => {
    const turns = jobTranscript({
      jobId: "job-1",
      prompt: "List the files",
      createdAt: "2026-09-23T23:13:00Z",
      output: "There are two files.",
      events: [
        event(1, "startup_phase", "", ""),
        event(2, "agent_action", "bash", '{"command":"ls"}'),
        event(3, "agent_observation", "bash", "a.txt\nb.txt"),
        event(4, "agent_action", "think", "Two files, done."),
      ],
    })
    expect(turns.map((turn) => turn.role)).toEqual(["user", "assistant"])
    expect(turns[0].parts).toEqual([
      { type: "text", content: "List the files" },
    ])
    expect(turns[1].parts).toEqual([
      {
        type: "tool_call",
        content: "",
        toolCall: {
          id: "job-job-1-evt-2",
          name: "bash",
          args: '{"command":"ls"}',
        },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: { id: "job-job-1-evt-2", output: "a.txt\nb.txt" },
      },
      { type: "text", content: "Two files, done." },
      { type: "text", content: "There are two files." },
    ])
  })

  it("splits the reply at a steer and drops harness noise", () => {
    const steer = event(3, "user_message", "", "")
    steer.payload = { message: "Also count lines", kind: "steer" }
    const turns = jobTranscript({
      jobId: "job-1",
      prompt: "List the files",
      createdAt: "2026-09-23T23:13:00Z",
      events: [
        event(1, "agent_action", "message", "Looking."),
        event(2, "agent_observation", "null", "No observation"),
        steer,
        event(4, "agent_answer", "", "12 lines"),
      ],
    })
    expect(
      turns.map((turn) => [turn.role, turn.parts.map((p) => p.content)])
    ).toEqual([
      ["user", ["List the files"]],
      ["assistant", ["Looking."]],
      ["user", ["Also count lines"]],
      ["assistant", ["12 lines"]],
    ])
  })

  it("wraps a non-JSON action as tool input and does not repeat the output", () => {
    const turns = jobTranscript({
      jobId: "j",
      prompt: "",
      createdAt: "2026-09-23T23:13:00Z",
      output: "done",
      events: [
        event(1, "agent_action", "terminal", "npm test"),
        event(2, "agent_answer", "", "done"),
      ],
    })
    expect(turns).toHaveLength(1)
    expect(turns[0].parts[0].toolCall?.args).toBe('{"input":"npm test"}')
    expect(turns[0].parts.filter((p) => p.content === "done")).toHaveLength(1)
  })
})

describe("jobTranscript on a real pi run", () => {
  const turns = () =>
    jobTranscript({
      jobId: "pi-job",
      prompt: PI_JOB_PROMPT,
      createdAt: "2026-09-28T07:51:00Z",
      output: PI_JOB_OUTPUT,
      events: PI_JOB_EVENTS,
    })
  const reply = () => turns().filter((turn) => turn.role === "assistant")

  it("ends on pi's answer, never on the stored session log", () => {
    // Observed on a preview: the reply ended with ~4,000 characters of pi's
    // session JSON ("api":"openai-completions", "stopReason":"toolUse").
    const parts = reply().flatMap((turn) => turn.parts)
    const last = parts.at(-1)
    expect(last).toEqual({
      type: "text",
      content:
        "Created and ran each script immediately after writing it:\n\n- `fibonacci-generator/w.py` → `1`\n- `fibonacci-generator/x.py` → `2`\n- `fibonacci-generator/y.py` → `3`\n- `fibonacci-generator/z.py` → `5`\n\nAll four ran successfully.",
    })
    const everything = JSON.stringify(turns())
    expect(everything).not.toContain("openai-completions")
    expect(everything).not.toContain("stopReason")
  })

  it("reads Assistant and Reasoning as prose, not as empty tool rows", () => {
    const parts = reply().flatMap((turn) => turn.parts)
    const toolNames = parts
      .filter((part) => part.type === "tool_call")
      .map((part) => part.toolCall?.name)
    expect(toolNames).not.toContain("Assistant")
    expect(toolNames).not.toContain("Reasoning")
    // Fragments join back exactly as streamed, with no run of adjacent rows.
    const reasoning = parts.filter((part) => part.type === "reasoning")
    expect(reasoning.map((part) => part.content)).toEqual([
      expect.stringMatching(
        /^\*\*Choosing Fibonacci numbers\*\*[\s\S]*search again\. I know that might be unnecessary/
      ),
      expect.stringMatching(
        /no Git repo to make a commit\. The user wants[\s\S]*"ditto-code" feeding in consistent content/
      ),
      expect.stringMatching(
        /focus on using unique identifiers for each vendor ID to prevent issues\.$/
      ),
    ])
    parts.forEach((part, index) => {
      if (part.type !== "reasoning" && part.type !== "text") return
      expect(parts[index + 1]?.type).not.toBe(part.type)
    })
  })

  it("keeps every tool call paired with its result", () => {
    const parts = reply().flatMap((turn) => turn.parts)
    const calls = parts.filter((part) => part.type === "tool_call")
    const results = parts.filter((part) => part.type === "tool_result")
    expect(calls.length).toBeGreaterThan(5)
    expect(results.map((part) => part.toolCallResponse?.id)).toEqual(
      calls.map((part) => part.toolCall?.id)
    )
  })
})

describe("isHarnessSessionLog", () => {
  it("recognises pi's stored session log", () => {
    expect(isHarnessSessionLog(PI_JOB_OUTPUT)).toBe(true)
    // The same log one level escaped, cut mid-token as the runner stores it.
    expect(
      isHarnessSessionLog(
        'itle\\":\\"Hello\\",\\"source\\":\\"ditto-code\\",\\"preview\\":\\"x\\",\\"match\\":\\"both\\",\\"charLen\\":242},{\\"id\\":\\"a\\",\\"timestamp\\":\\"t\\"}'
      )
    ).toBe(true)
  })

  it("keeps prose, including prose that quotes JSON in a code block", () => {
    expect(isHarnessSessionLog("There are two files.")).toBe(false)
    expect(
      isHarnessSessionLog(
        'Updated the config:\n\n```json\n{"name": "app", "version": "1.0.0", "private": true, "type": "module", "main": "index.js", "scripts": {"test": "vitest"}}\n```\n\nThe "name" field is unchanged.'
      )
    ).toBe(false)
  })
})
