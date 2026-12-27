import { describe, expect, it } from "vitest"
import type { Memory } from "@/api/getMemories"
import {
  agentActivityNoteKind,
  agentActivityPreview,
  hasUnansweredToolCall,
  replyWaitsOnPerson,
  settleAgentActivityNoteKind,
} from "./agentActivityNote"

const pair = (patch: Partial<Memory>): Memory =>
  ({
    id: "pair-1",
    input: [{ type: "text", content: "hello" }],
    output: [{ type: "text", content: "hi" }],
    ...patch,
  }) as Memory

const saved = { pending: false }

describe("agentActivityNoteKind", () => {
  it("keeps a saved workflow question inline without unfolding other saves", () => {
    const question = pair({
      messageOrigin: "system_notification",
      source: "notification",
      agentSaved: true,
      output: [],
      metadata: { workflowQuestion: { runId: "run", stepRunId: "step" } },
    })
    expect(agentActivityNoteKind(question, saved)).toBeNull()
    expect(
      agentActivityNoteKind({ ...question, agentSaved: undefined }, saved)
    ).toBeNull()
    expect(
      agentActivityNoteKind({ ...question, messageOrigin: undefined }, saved)
    ).toBe("saved")
    expect(agentActivityNoteKind({ ...question, metadata: {} }, saved)).toBe(
      "saved"
    )
  })

  it("folds an exchange only on the server-owned mcp origin", () => {
    expect(agentActivityNoteKind(pair({ messageOrigin: "mcp" }), saved)).toBe(
      "exchange"
    )
    expect(agentActivityNoteKind(pair({}), saved)).toBeNull()
    expect(
      agentActivityNoteKind(pair({ messageOrigin: "future-origin" }), saved)
    ).toBeNull()
  })

  it("keeps server-projected agent-to-agent mention follow-ups inline even if historical messageOrigin was mcp", () => {
    expect(
      agentActivityNoteKind(
        pair({
          messageOrigin: "mcp",
          respondingAgent: { id: "main", name: "Main Agent" },
          mentionChain: {
            triggeredByAgentID: "search-1",
            triggeredByAgentName: "Search",
            hop: 1,
            maxHops: 3,
          },
        }),
        saved
      )
    ).toBeNull()
  })

  it("never infers the origin from text, source or caller metadata", () => {
    expect(
      agentActivityNoteKind(
        pair({
          source: "mcp",
          input: [{ type: "text", content: "[Agent message] via MCP" }],
          metadata: {
            sentFrom: { surface: "mcp", client: "Codex" },
            messageOrigin: "mcp",
          },
        }),
        saved
      )
    ).toBeNull()
  })

  it("is a note while the exchange is still streaming", () => {
    expect(
      agentActivityNoteKind(pair({ messageOrigin: "mcp", output: [] }), {
        pending: true,
        output: [{ type: "text", content: "partial" }],
      })
    ).toBe("exchange")
  })

  it("stays inline when the person may have to act on it", () => {
    expect(
      agentActivityNoteKind(
        pair({ messageOrigin: "mcp", interrupted: true }),
        saved
      )
    ).toBeNull()
    const waiting = [
      {
        type: "tool_call",
        content: "",
        toolCall: { id: "t1", name: "ask_user", args: "{}" },
      },
    ] as Memory["output"]
    expect(
      agentActivityNoteKind(pair({ messageOrigin: "mcp", output: waiting }), {
        pending: true,
        output: waiting,
      })
    ).toBeNull()
  })

  it("judges a bounded-feed turn by its summary, or by its parts without one", () => {
    const unanswered = [
      {
        type: "tool_call",
        content: "",
        toolCall: { id: "t1", name: "ask_user", args: "{}" },
      },
    ] as Memory["output"]
    const feed = (activity?: { pendingToolCallCount: number }) =>
      ({ revision: "1", activity }) as unknown as Memory["feed"]
    // The summary counts a pending call the feed did not send.
    expect(
      agentActivityNoteKind(
        pair({
          messageOrigin: "mcp",
          output: [{ type: "text", content: "hi" }],
          feed: feed({ pendingToolCallCount: 1 }),
        }),
        saved
      )
    ).toBeNull()
    // No summary: a pending call it did send keeps the turn inline.
    expect(
      agentActivityNoteKind(
        pair({ messageOrigin: "mcp", output: unanswered, feed: feed() }),
        saved
      )
    ).toBeNull()
    expect(
      agentActivityNoteKind(pair({ messageOrigin: "mcp", feed: feed() }), saved)
    ).toBe("exchange")
  })

  it("folds an agent-saved memory into a saved note", () => {
    expect(
      agentActivityNoteKind(
        pair({ agentSaved: true, source: "claude-code", output: [] }),
        saved
      )
    ).toBe("saved")
    expect(
      agentActivityNoteKind(pair({ agentSaved: false, source: "x" }), saved)
    ).toBeNull()
  })

  it("leaves an ordinary typed turn alone", () => {
    expect(agentActivityNoteKind(pair({}), saved)).toBeNull()
    expect(
      agentActivityNoteKind(pair({ output: [] }), { pending: true })
    ).toBeNull()
  })
})

describe("hasUnansweredToolCall", () => {
  it("is false once every call has its result", () => {
    expect(
      hasUnansweredToolCall([
        {
          type: "tool_call",
          content: "",
          toolCall: { id: "t1", name: "x", args: "{}" },
        },
        {
          type: "tool_result",
          content: "",
          toolCallResponse: { id: "t1", name: "x", output: "ok" },
        },
      ] as Memory["output"])
    ).toBe(false)
    expect(hasUnansweredToolCall(undefined)).toBe(false)
  })
})

describe("a Discord gateway turn", () => {
  const messageContext: Memory["messageContext"] = {
    discordEvent: { kind: "subnet_webhook", totalCount: 0, messages: [] },
  }

  it("rests as an exchange unless the person has to act", () => {
    expect(
      agentActivityNoteKind(
        pair({ messageOrigin: "mcp", messageContext }),
        saved
      )
    ).toBe("exchange")
    expect(
      agentActivityNoteKind(
        pair({
          messageOrigin: "mcp",
          messageContext,
          output: [
            {
              type: "tool_call",
              content: "",
              toolCall: { id: "a", name: "subnet_discord_post", args: "{}" },
            },
          ],
        }),
        saved
      )
    ).toBeNull()
  })
})

describe("agentActivityPreview", () => {
  it("folds whitespace and clips long prompts", () => {
    expect(agentActivityPreview("  a\n\n b  ")).toBe("a b")
    const long = "x".repeat(300)
    const preview = agentActivityPreview(long)
    expect(preview.endsWith("…")).toBe(true)
    expect(preview.length).toBeLessThanOrEqual(121)
  })

  it("reads markdown as plain text, from any source (DITTO-4461)", () => {
    expect(
      agentActivityPreview(
        "**Digest — Failed**\n\nYou're out of credits.\n\n[View run details](/ai/workflows?r=1&run=2)"
      )
    ).toBe("Digest — Failed You're out of credits. View run details")
    // Marks that are part of the words stay.
    expect(agentActivityPreview("rename my_var_name, 2 * 3 * 4")).toBe(
      "rename my_var_name, 2 * 3 * 4"
    )
  })
})

const jobCall = {
  type: "tool_call",
  content: "",
  toolCall: { id: "job-1", name: "create_agent_job", args: "{}" },
}
const jobResult = (status: string) => ({
  type: "tool_result",
  content: "",
  toolCallResponse: {
    id: "job-1",
    output: JSON.stringify({
      kind: "job_approval_proposal",
      status,
      jobId: "j1",
    }),
  },
})

describe("replyWaitsOnPerson", () => {
  it("keeps an exchange with a pending approval card inline", () => {
    const output = [jobCall, jobResult("awaiting_approval")] as Memory["output"]
    expect(hasUnansweredToolCall(output)).toBe(false)
    expect(replyWaitsOnPerson(output)).toBe(true)
    expect(
      agentActivityNoteKind(pair({ messageOrigin: "mcp", output }), saved)
    ).toBeNull()
  })

  it("folds the exchange once the approval has settled", () => {
    for (const status of [
      "approved",
      "rejected",
      "completed",
      "confirmed",
      "created",
      "committed",
      "started",
      "ran",
      "running",
      "queued",
    ]) {
      const output = [jobCall, jobResult(status)] as Memory["output"]
      expect(replyWaitsOnPerson(output)).toBe(false)
      expect(
        agentActivityNoteKind(pair({ messageOrigin: "mcp", output }), saved)
      ).toBe("exchange")
    }
  })

  it("keeps every waiting status unresolved", () => {
    expect(
      replyWaitsOnPerson([
        jobCall,
        jobResult("awaiting_approval"),
      ] as Memory["output"])
    ).toBe(true)
    for (const status of ["pending", "awaiting_confirmation", "draft"]) {
      const output = [
        {
          type: "tool_result",
          content: "",
          toolCallResponse: {
            id: "r1",
            output: JSON.stringify({ kind: "recipe_proposal", status }),
          },
        },
      ] as Memory["output"]
      expect(replyWaitsOnPerson(output)).toBe(true)
    }
  })

  it("reads a job approval's pending status as dispatched, like its card", () => {
    const output = [jobCall, jobResult("pending")] as Memory["output"]
    expect(replyWaitsOnPerson(output)).toBe(false)
    expect(
      agentActivityNoteKind(pair({ messageOrigin: "mcp", output }), saved)
    ).toBe("exchange")
  })

  it("treats a tool approval with no status as unresolved", () => {
    const output = [
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "t9",
          output: JSON.stringify({ kind: "tool_approval_proposal" }),
        },
      },
    ] as Memory["output"]
    expect(replyWaitsOnPerson(output)).toBe(true)
  })

  it("counts a finalized image result as answering its call", () => {
    const call = {
      type: "tool_call",
      content: "",
      toolCall: { id: "img-1", name: "generate_image", args: "{}" },
    }
    const image = (content: string) => ({
      type: "tool_result_image",
      content,
      toolCallResponse: { id: "img-1", output: "" },
    })
    expect(
      hasUnansweredToolCall([
        call,
        image("https://cdn.example/final.png"),
      ] as Memory["output"])
    ).toBe(false)
    expect(
      hasUnansweredToolCall([
        call,
        image("data:image/png;base64,AAAA"),
      ] as Memory["output"])
    ).toBe(true)
  })
})

describe("agentActivityPreview code points", () => {
  it("never splits an emoji into a lone surrogate", () => {
    const preview = agentActivityPreview(`${"a".repeat(119)}😀 trailing text`)
    expect(preview).toBe(`${"a".repeat(119)}😀…`)
    expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(preview)).toBe(false)
  })
})

describe("settleAgentActivityNoteKind", () => {
  const live = { pending: true, dialogOpen: false }
  const done = { pending: false, dialogOpen: false }

  it("takes the classification on the first frame", () => {
    expect(settleAgentActivityNoteKind(undefined, "exchange", live)).toBe(
      "exchange"
    )
    expect(settleAgentActivityNoteKind(undefined, null, live)).toBeNull()
  })

  it("keeps a live turn inline once it went inline", () => {
    // tool_call (inline) → tool_result arrives mid-stream: no fold back.
    expect(settleAgentActivityNoteKind(null, "exchange", live)).toBeNull()
  })

  it("lets a finished turn fold into a note", () => {
    expect(settleAgentActivityNoteKind(null, "exchange", done)).toBe("exchange")
  })

  it("still unfolds a live note when the person must act", () => {
    expect(settleAgentActivityNoteKind("exchange", null, live)).toBeNull()
  })

  it("never tears down an open audit dialog", () => {
    expect(
      settleAgentActivityNoteKind("exchange", null, {
        pending: true,
        dialogOpen: true,
      })
    ).toBe("exchange")
    expect(
      settleAgentActivityNoteKind("exchange", null, {
        pending: false,
        dialogOpen: true,
      })
    ).toBe("exchange")
  })
})
