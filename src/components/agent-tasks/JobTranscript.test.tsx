import { render, screen } from "@solidjs/testing-library"
import { describe, expect, it, vi } from "vitest"
import type { AgentJobEvent } from "@/api/agentJobs"

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "actor" }) }),
}))
vi.mock("@/hooks/useUserAvatar", () => ({ useUserAvatar: () => () => null }))
// The rows are the chat's own ChatMessage (tested on its own); here only
// which turns the transcript hands it, and what stands in for the reply.
vi.mock("@/components/chat-message/ChatMessage", () => ({
  default: (props: { isUser: boolean; assistantFrame?: string }) => (
    <div
      data-testid={props.isUser ? "user-turn" : "reply-turn"}
      data-assistant-frame={props.assistantFrame}
    />
  ),
}))

import { JobTranscript } from "./JobTranscript"

const startup: AgentJobEvent = {
  id: 1,
  jobId: "job",
  eventType: "startup_phase",
  payload: { phase: "ready" },
  createdAt: "2026-11-08T00:00:00Z",
}

describe("JobTranscript", () => {
  it("keeps the startup line until the reply has something to show", () => {
    render(() => (
      <JobTranscript
        jobId="job"
        prompt="Fix it"
        createdAt="2026-11-08T00:00:00Z"
        events={[startup]}
        isRunning
        firstEventAt="2026-11-08T00:00:05Z"
      />
    ))
    expect(screen.getByTestId("user-turn")).toBeInTheDocument()
    expect(screen.queryByTestId("reply-turn")).toBeNull()
    expect(screen.getByTestId("job-startup-progress")).toHaveTextContent(
      "Agent ready"
    )
  })

  it("gives way to the reply once there is one", () => {
    render(() => (
      <JobTranscript
        jobId="job"
        prompt="Fix it"
        createdAt="2026-11-08T00:00:00Z"
        events={[
          startup,
          {
            ...startup,
            id: 2,
            eventType: "agent_answer",
            payload: { content: "Done." },
          },
        ]}
        isRunning
        firstEventAt="2026-11-08T00:00:05Z"
      />
    ))
    expect(screen.getByTestId("reply-turn")).toBeInTheDocument()
    // A Code run reads as a document, not a chat: no reply bubble (DITTO-2635).
    expect(screen.getByTestId("reply-turn")).toHaveAttribute(
      "data-assistant-frame",
      "flat"
    )
    expect(screen.queryByTestId("job-startup-progress")).toBeNull()
  })
})
