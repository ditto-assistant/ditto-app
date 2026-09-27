import { describe, expect, it } from "vitest"
import type { AgentJobEvent } from "@/api/agentJobs"
import {
  collapseAdjacentDuplicateActions,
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
