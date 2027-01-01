import { describe, expect, it } from "vitest"
import type { AgentJobEvent } from "@/api/agentJobs"
import { parseMessageTokenUsage } from "@/lib/messageTokenUsage"
import {
  collapseAdjacentDuplicateActions,
  isHarnessSessionLog,
  jobTokenUsage,
  jobTranscript,
  mergeJobEvents,
} from "./jobTranscriptModel"
import { startupStepIndex } from "./JobStartupProgress"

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

// The tail of pi's session JSONL, as the runner stores it in job.output.
const PI_SESSION_LOG =
  'ext":"done"}],"api":"openai-completions","provider":"ditto","model":"gpt-5.4","usage":{"input":1200,"output":80},"stopReason":"toolUse","timestamp":1759045901},{"role":"toolResult","toolCallId":"call_1","toolName":"bash","content":[{"type":"text","text":"5\\n"}],"isError":false}'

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

  it("never collapses streamed prose that repeats", () => {
    const events = [
      event(1, "agent_action", "Assistant", " the"),
      event(2, "agent_action", "Assistant", " the"),
    ]
    expect(collapseAdjacentDuplicateActions(events)).toEqual(events)
  })
})

describe("mergeJobEvents", () => {
  const first = [event(1, "agent_action", "bash", "ls")]
  const seen = mergeJobEvents(undefined, "job-1", first)

  it("keeps the run through a blank or partial poll", () => {
    expect(mergeJobEvents(seen, "job-1", [])).toBe(seen)
    const grown = mergeJobEvents(seen, "job-1", [
      event(3, "agent_answer", "", "done"),
      event(2, "agent_observation", "bash", "a.txt"),
    ])
    expect(grown.events.map((e) => e.id)).toEqual([1, 2, 3])
    expect(mergeJobEvents(grown, "job-1", first)).toBe(grown)
    // An id already seen keeps its row.
    const replay = { ...first[0], payload: { label: "bash", content: "x" } }
    expect(mergeJobEvents(grown, "job-1", [replay])).toBe(grown)
  })

  it("starts over for another job", () => {
    expect(mergeJobEvents(seen, "job-2", []).events).toEqual([])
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

  it("closes a call whose observation was harness noise", () => {
    const turns = jobTranscript({
      jobId: "j",
      prompt: "",
      createdAt: "2026-09-23T23:13:00Z",
      events: [
        event(1, "agent_action", "bash", '{"command":"true"}'),
        event(2, "agent_observation", "bash", "No observation"),
        event(3, "agent_observation", "", "stray"),
      ],
    })
    expect(turns[0].parts.map((p) => p.type)).toEqual([
      "tool_call",
      "tool_result",
      "text",
    ])
    expect(turns[0].parts[1].toolCallResponse?.id).toBe("job-j-evt-1")
  })

  it("closes a call a steer interrupted", () => {
    const steer = event(2, "user_message", "", "")
    steer.payload = { message: "Stop and use pnpm" }
    const turns = jobTranscript({
      jobId: "j",
      prompt: "",
      createdAt: "2026-09-23T23:13:00Z",
      events: [event(1, "agent_action", "bash", '{"command":"npm i"}'), steer],
    })
    expect(turns[0].parts.map((p) => p.type)).toEqual([
      "tool_call",
      "tool_result",
    ])
    expect(turns[1].role).toBe("user")
  })

  it("keeps tools whose names contain message or finish as tools", () => {
    const turns = jobTranscript({
      jobId: "j",
      prompt: "",
      createdAt: "2026-09-23T23:13:00Z",
      events: [
        event(1, "agent_action", "send_message", '{"to":"team"}'),
        event(2, "agent_observation", "send_message", "sent"),
        event(3, "agent_action", "AgentThinkAction", "Plan the change."),
      ],
    })
    expect(turns[0].parts.map((p) => p.type)).toEqual([
      "tool_call",
      "tool_result",
      "text",
    ])
  })

  it("shows a DOCX failure's reason", () => {
    const failed = event(1, "docx_failed", "", "")
    failed.payload = { error: "The template has no body." }
    const turns = jobTranscript({
      jobId: "d",
      prompt: "",
      createdAt: "2026-09-23T23:13:00Z",
      events: [failed],
    })
    expect(turns[0].parts).toEqual([
      { type: "text", content: "The template has no body." },
    ])
  })

  it("dates an answer that arrives only as output after the last event", () => {
    const steer = event(5, "user_message", "", "")
    steer.payload = { message: "And count lines" }
    const turns = jobTranscript({
      jobId: "j",
      prompt: "List files",
      createdAt: "2026-09-23T23:13:00Z",
      output: "Two files, 12 lines.",
      events: [steer],
    })
    expect(turns.at(-1)).toMatchObject({
      role: "assistant",
      at: steer.createdAt,
    })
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

  it("leaves out the refusal a stopped run's last model call gets", () => {
    const refusal =
      '403: {"code":"code_task_ended","message":"This Ditto Code run has ended, so its key no longer works. Send a new message on the task to continue it.","type":"authentication_error"}'
    const turns = jobTranscript({
      jobId: "stopped",
      prompt: "",
      createdAt: "2027-01-01T06:16:00Z",
      output: refusal,
      events: [
        event(1, "agent_action", "bash", "sleep 60"),
        event(2, "agent_observation", "Error", refusal),
        event(3, "agent_observation", "Error", refusal),
        event(4, "agent_observation", "Error", "500: try again"),
      ],
    })
    expect(turns[0].parts.map((part) => part.type)).toEqual([
      "tool_call",
      "tool_result",
      "text",
    ])
    expect(JSON.stringify(turns)).not.toContain("code_task_ended")
    // Any other error still shows.
    expect(turns[0].parts.at(-1)?.content).toBe("500: try again")
  })

  it("reads pi's Reasoning and Assistant fragments as prose, joined as streamed", () => {
    const turns = jobTranscript({
      jobId: "pi",
      prompt: "Write w.py",
      createdAt: "2026-09-28T07:51:00Z",
      output: PI_SESSION_LOG,
      events: [
        event(1, "agent_action", "Reasoning", "**Choosing numbers**\n\nI need"),
        event(2, "agent_action", "Reasoning", " distinct numbers."),
        event(3, "agent_action", "Reasoning", "**Running it**\n\nThen run."),
        event(4, "agent_action", "bash", '{"command":"python w.py"}'),
        event(5, "agent_observation", "bash", "1\n"),
        event(6, "agent_action", "Assistant", "Created"),
        event(7, "agent_action", "Assistant", " and ran w.py."),
      ],
    })
    const parts = turns[1].parts
    expect(parts.map((part) => part.type)).toEqual([
      "reasoning",
      "tool_call",
      "tool_result",
      "text",
    ])
    expect(parts[0].content).toBe(
      "**Choosing numbers**\n\nI need distinct numbers.\n\n**Running it**\n\nThen run."
    )
    expect(parts.at(-1)?.content).toBe("Created and ran w.py.")
    // The stored session log never reaches the reply.
    expect(JSON.stringify(turns)).not.toContain("openai-completions")
  })

  it("carries the run's usage on the last reply as the chat's token_usage part", () => {
    const usage = jobTokenUsage({
      model: "gpt-5.4-mini",
      billingMode: "ditto_tokens",
      modelCalls: 12,
      inputTokens: 18_400,
      outputTokens: 5_200,
      estimatedCostMillicents: 420,
    })
    const turns = jobTranscript({
      jobId: "job-1",
      prompt: "Fix it",
      createdAt: "2026-09-23T23:13:00Z",
      usage,
      events: [event(1, "agent_answer", "", "Fixed.")],
    })
    const part = turns[1].parts.at(-1)!
    expect(part.type).toBe("token_usage")
    // The chat's own parser accepts it, so the reply's ⋯ menu shows it.
    expect(parseMessageTokenUsage(part.content)).toEqual({
      model: "gpt-5.4-mini",
      agentTurns: 12,
      inputTokens: 18_400,
      outputTokens: 5_200,
      // 420 millicents = $0.0042 = 4,200,000 credits.
      costCredits: 4_200_000,
      billed: true,
      costAvailable: true,
      byok: false,
    })
    expect(turns[0].parts.some((p) => p.type === "token_usage")).toBe(false)
  })

  it("prefers the Router-metered usage a task carries", () => {
    const usage = jobTokenUsage({
      model: "openai/gpt-6.1-sol",
      billingMode: "ditto_tokens",
      modelCalls: 0,
      inputTokens: 0,
      outputTokens: 0,
      estimatedCostMillicents: 0,
      taskUsage: {
        modelCalls: 5,
        inputTokens: 9_000,
        outputTokens: 400,
        billedDittoTokens: 20_000_000,
        runtimeSeconds: 59,
        usageUnknown: false,
      },
    })
    expect(usage).toMatchObject({
      agentTurns: 5,
      inputTokens: 9_000,
      costCredits: 20_000_000,
      costAvailable: true,
    })
  })

  it("carries the share of the week a task on a weekly plan took", () => {
    const usage = jobTokenUsage({
      model: "openai/gpt-6.1-sol",
      billingMode: "ditto_tokens",
      modelCalls: 5,
      inputTokens: 9_000,
      outputTokens: 400,
      estimatedCostMillicents: 0,
      taskUsage: {
        modelCalls: 5,
        inputTokens: 9_000,
        outputTokens: 400,
        billedDittoTokens: 20_000_000,
        weekly: true,
        planShare: 0.0087,
        walletCredits: 0,
        runtimeSeconds: 59,
        usageUnknown: false,
      },
    })
    expect(usage).toMatchObject({ planShare: 0.0087, walletCredits: 0 })
  })

  it("reports no usage for a run that made no model calls", () => {
    expect(
      jobTokenUsage({
        model: "m",
        billingMode: "byok_openrouter",
        modelCalls: 0,
        inputTokens: 0,
        outputTokens: 0,
        estimatedCostMillicents: 0,
      })
    ).toBeNull()
  })
})

describe("isHarnessSessionLog", () => {
  it("recognises pi's stored session log", () => {
    expect(isHarnessSessionLog(PI_SESSION_LOG)).toBe(true)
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
    // Inline, unfenced: dense keys but one object, so still the answer.
    expect(
      isHarnessSessionLog(
        'Set {"name":"app","private":true,"type":"module","main":"i.js","test":"vitest","lint":"oxlint"}.'
      )
    ).toBe(false)
  })
})

describe("startupStepIndex", () => {
  it("does not invent container or workspace progress while Cloud Run is pending", () => {
    expect(startupStepIndex("PENDING", null, [])).toBe(1)
  })

  it("advances only on provider and runner signals", () => {
    expect(startupStepIndex("RUNNING", null, [])).toBe(2)
    const phase = event(4, "startup_phase", "", "")
    phase.payload = { phase: "preparing_workspace" }
    expect(startupStepIndex("PENDING", null, [phase])).toBe(3)
    expect(startupStepIndex("PENDING", "2026-09-24T22:44:48Z", [])).toBe(5)
  })
})
