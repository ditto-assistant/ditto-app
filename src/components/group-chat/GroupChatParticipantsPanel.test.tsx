/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { flush } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { GroupChatSummary } from "@/api/groupChats"

const mocks = vi.hoisted(() => ({
  add: vi.fn(),
  error: vi.fn(),
  success: vi.fn(),
  agentOptions: undefined as { dittoAgentsOnly?: boolean } | undefined,
}))

vi.mock("@/hooks/useGroupChats", () => ({
  useAddGroupChatParticipant: () => ({
    mutate: (input: { human: string }) => mocks.add(input),
    isPending: false,
  }),
  useRemoveGroupChatParticipant: () => ({
    mutate: vi.fn(),
    isPending: false,
  }),
}))

vi.mock("@/hooks/useChatAgents", () => ({
  useChatAgents: (options: { dittoAgentsOnly?: boolean }) => {
    mocks.agentOptions = options
    return {
      data: {
        agents: [
          ["writer", "Writer"],
          ["external:inference-abcdef012345", "inference:ditto-code"],
          ["legacy-code", "Old code"],
        ].map(([id, name]) => ({
          id,
          name,
          kind: "chat",
          status: "active",
          metadata: {},
          connections: [],
        })),
      },
      isSuccess: true,
      isRefetchError: false,
    }
  },
}))

vi.mock("@/hooks/useThreads", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useThreads")>()),
  useThreads: () => ({
    sessions: () => [
      {
        id: "code-1",
        agentId: "legacy-code",
        metadata: { codeTask: { jobId: "job-1" } },
      },
    ],
  }),
}))

vi.mock("@/lib/toast", () => ({
  toast: { error: mocks.error, success: mocks.success },
}))

import GroupChatParticipantsPanel from "./GroupChatParticipantsPanel"

const groupChat: GroupChatSummary = {
  id: "group:gc-1",
  threadUserId: "user-alice",
  title: "Crew",
  status: "active",
  kgId: "",
  creatorUid: "user-alice",
  canManageParticipants: true,
  turnPolicy: {
    mode: "addressed_or_lead",
    maxAgentHops: 2,
    maxRepliesPerTurn: 4,
    allowAgentToAgent: true,
  },
  participants: [],
  createdAt: "2026-11-29T10:00:00Z",
  updatedAt: "2026-11-29T10:05:00Z",
}

/** Invites `value`, with the people in `failures` failing with that reason. */
async function invite(value: string, failures: Record<string, Error | string>) {
  mocks.add.mockImplementation(async ({ human }: { human: string }) => {
    if (human in failures) throw failures[human]
  })
  render(() => <GroupChatParticipantsPanel groupChat={groupChat} />)
  const input = screen.getByLabelText(
    "Invite person by @handle or email"
  ) as HTMLInputElement
  fireEvent.input(input, { target: { value } })
  flush()
  // Every case has a failure, and its toast comes after all invites settled.
  const reported = Promise.withResolvers<void>()
  mocks.error.mockImplementation(() => reported.resolve())
  fireEvent.submit(input.closest("form")!)
  await reported.promise
  flush()
  // The failed people stay in the field to retry.
  expect(input.value).toBe(Object.keys(failures).join(", "))
  return input
}

describe("GroupChatParticipantsPanel invites", () => {
  afterEach(() => {
    cleanup()
    mocks.add.mockReset()
    mocks.error.mockReset()
    mocks.success.mockReset()
  })

  it("reports every failed invite of a submission in one toast", async () => {
    await invite("@ana, @bo, @cy, @dee", {
      "@bo": new Error("No user with that handle"),
      "@dee": new Error("Already in this chat"),
    })

    expect(mocks.add).toHaveBeenCalledTimes(4)
    expect(mocks.error).toHaveBeenCalledTimes(1)
    expect(mocks.error).toHaveBeenCalledWith("Could not add @bo, @dee")
    expect(mocks.success).toHaveBeenCalledWith("2 participants added")
  })

  it("keeps the reason when every failure gave the same one", async () => {
    await invite("@bo @dee", {
      "@bo": new Error("No user with that handle"),
      "@dee": new Error("No user with that handle"),
    })

    expect(mocks.error).toHaveBeenCalledTimes(1)
    expect(mocks.error).toHaveBeenCalledWith(
      "@bo, @dee: No user with that handle"
    )
    expect(mocks.success).not.toHaveBeenCalled()
  })

  it("reports a single failure as before", async () => {
    await invite("@ana @bo", { "@bo": new Error("No user with that handle") })
    expect(mocks.error).toHaveBeenCalledWith("@bo: No user with that handle")
    expect(mocks.success).toHaveBeenCalledWith("Participant added")
  })

  it("names the person when a failure has no reason", async () => {
    await invite("@bo", { "@bo": "offline" })
    expect(mocks.error).toHaveBeenCalledTimes(1)
    expect(mocks.error).toHaveBeenCalledWith("Could not add @bo")
  })
})

it("offers only the person's agents to add", () => {
  render(() => <GroupChatParticipantsPanel groupChat={groupChat} />)
  const select = screen.getByLabelText("Select agent to add")
  expect(
    [...(select as HTMLSelectElement).options].map((o) => o.textContent)
  ).toEqual(["Add an agent…", "Writer"])
  expect(mocks.agentOptions?.dittoAgentsOnly).toBe(true)
  cleanup()
})
