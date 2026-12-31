import { fireEvent, render, screen } from "@solidjs/testing-library"
import { describe, expect, it, vi } from "vitest"
import CreateGroupChatDialog from "./CreateGroupChatDialog"

const mutate = vi.hoisted(() => vi.fn())

vi.mock("@/hooks/useChatAgents", () => ({ useChatAgents: () => ({}) }))
vi.mock("@/lib/queryData", () => ({
  queryData: () => ({
    agents: ["Writer", "Editor"].map((name) => ({
      id: name,
      name,
      kind: "chat",
      status: "active",
    })),
  }),
}))
vi.mock("@/hooks/useGroupChats", () => ({
  useCreateGroupChat: () => ({ mutate, isPending: false }),
}))

describe("CreateGroupChatDialog", () => {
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
