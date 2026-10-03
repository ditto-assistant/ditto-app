import type { ContentV2 } from "@/types/memory"
import {
  addSimulatorPartsConversation,
  createSimulatorSession,
} from "./mockChatState"

/**
 * `?simCodeRouter=1`: code tasks run "on Ditto Router" — a started task gets
 * a chat thread (the Ditto Code endpoint's session thread) holding a recorded
 * run with tool calls, so the app opens it on the chat surface like the real
 * backend's. `?simCodeFollowups=1` also turns follow-ups on for those
 * threads. Both are opt-in so every existing scenario keeps the legacy task
 * view.
 */
function flag(name: string, storageKey: string): boolean {
  if (typeof window === "undefined") return false
  const value = new URLSearchParams(window.location.search).get(name)
  if (value === "1" || value === "0") {
    try {
      if (value === "1") sessionStorage.setItem(storageKey, "1")
      else sessionStorage.removeItem(storageKey)
    } catch {
      /* The explicit URL choice does not require storage access. */
    }
    return value === "1"
  }
  try {
    return sessionStorage.getItem(storageKey) === "1"
  } catch {
    return false
  }
}

export const simulatorCodeRouterEnabled = () =>
  flag("simCodeRouter", "ditto-sim-code-router")
const simulatorCodeFollowupsEnabled = () =>
  flag("simCodeFollowups", "ditto-sim-code-followups")

/** Feature flags the Router code-task mode adds to GET /api/v5/features. */
export function simulatorCodeRouterFeatures(): Record<string, boolean> {
  if (!simulatorCodeRouterEnabled()) return {}
  return {
    code_router_tasks: true,
    code_task_repo_urls: true,
    code_task_followups: simulatorCodeFollowupsEnabled(),
  }
}

const text = (content: string): ContentV2 => ({ type: "text", content })

/**
 * The task's thread with one recorded harness turn: the prompt, a tool call
 * and its result, and the harness's reply — the shape the gateway records.
 */
export function createSimulatorCodeTaskThread(input: {
  jobId: string
  prompt: string
  repoUrls: readonly string[]
  projectId?: string
}): { threadId: string; sessionId: string; agentId: string } {
  const sessionId = `code-${input.jobId}`
  const agentId = "external:inference-5117c0de0001"
  const session = createSimulatorSession({
    title: input.prompt.split("\n")[0]?.slice(0, 60) || "Code task",
    agentId,
    threadKind: "normal",
    metadata: {
      kind: "inference_endpoint",
      inference: {
        endpointId: "sim-ditto-code-endpoint",
        slug: "ditto-code",
        session: sessionId,
        harness: "pi",
        systemKind: "ditto-code",
      },
      codeTask: {
        jobId: input.jobId,
        sessionId,
        repoUrls: [...input.repoUrls],
        projectId: input.projectId,
        harness: "pi",
      },
    },
  })
  const callId = `sim-code-call-${input.jobId}`
  addSimulatorPartsConversation(
    session.id,
    [text(input.prompt)],
    [
      text("I'll look at the repository layout first."),
      {
        type: "tool_call",
        content: "",
        toolCall: {
          id: callId,
          name: "bash",
          args: JSON.stringify({ command: "ls -la && git status --short" }),
        },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: callId,
          output: "README.md\npackage.json\nsrc/\n",
        },
      },
      text(
        "The workspace is clean. I added the smoke test and opened a pull request."
      ),
    ],
    `sim-code-pair-${input.jobId}`
  )
  return { threadId: session.id, sessionId, agentId }
}
