import { fireEvent, render, screen } from "@solidjs/testing-library"
import { describe, expect, it, vi } from "vitest"
import CreateGroupChatDialog from "./CreateGroupChatDialog"

const mutate = vi.hoisted(() => vi.fn())

const useChatAgents = vi.hoisted(() => vi.fn((_options: unknown) => ({})))
vi.mock("@/hooks/useChatAgents", () => ({ useChatAgents }))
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
vi.mock("@/lib/queryData", () => ({
  queryData: () => ({
    agents: [
      ["Writer", "Writer"],
      ["Editor", "Editor"],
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
  }),
}))
vi.mock("@/hooks/useGroupChats", () => ({
  useCreateGroupChat: () => ({ mutate, isPending: false }),
}))

describe("CreateGroupChatDialog", () => {
  it("offers only the person's agents", () => {
    render(() => (
      <CreateGroupChatDialog
        open
        onOpenChange={() => {}}
        onCreated={() => {}}
      />
    ))
    expect(screen.getByRole("button", { name: "Writer" })).toBeInTheDocument()
    expect(screen.queryByText("inference:ditto-code")).toBeNull()
    expect(screen.queryByText("Old code")).toBeNull()
    expect(useChatAgents).toHaveBeenLastCalledWith(
      expect.objectContaining({ dittoAgentsOnly: true })
    )
  })

  it("says in the window, in plain words, that creating failed", async () => {
    mutate.mockRejectedValueOnce(new TypeError("Failed to fetch"))
    const onCreated = vi.fn()
    render(() => (
      <CreateGroupChatDialog
        open
        onOpenChange={() => {}}
        onCreated={onCreated}
      />
    ))
    await fireEvent.click(screen.getByRole("button", { name: "Writer" }))
    await fireEvent.click(screen.getByRole("button", { name: "Editor" }))
    await fireEvent.click(
      screen.getByRole("button", { name: "Create group chat" })
    )
    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent("Couldn't create the group chat")
    expect(alert).toHaveTextContent("Check your connection and try again.")
    expect(alert).not.toHaveTextContent("Failed to fetch")
    expect(onCreated).not.toHaveBeenCalled()
    expect(screen.getByRole("button", { name: "Writer" })).toHaveAttribute(
      "aria-pressed",
      "true"
    )
  })
})
