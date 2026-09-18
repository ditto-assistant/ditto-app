import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("@/hooks/useAgentArtifacts", () => ({
  useGrantShareAccess: () => ({ isPending: false, mutate: vi.fn() }),
  useRevokeShareAccess: () => ({ isPending: false, mutate: vi.fn() }),
  useShareAccessList: () => ({
    data: [],
    isLoading: false,
    isPending: false,
  }),
}))

vi.mock("@/hooks/useFriends", () => ({
  useFriends: () => ({ data: [], isLoading: false, isPending: false }),
}))

vi.mock("@/hooks/useAccessibleKnowledgeGraphs", () => ({
  useAccessibleKnowledgeGraphs: () => ({
    data: { knowledgeGraphs: [] },
    isLoading: false,
    isPending: false,
  }),
}))

import ShareVisibilityControl from "./ShareVisibilityControl"

afterEach(() => cleanup())

describe("ShareVisibilityControl Space identity", () => {
  it("offers the canonical Space handle and submits a manager's shorter handle", async () => {
    const onPublish = vi.fn().mockResolvedValue({
      published: true,
      shareId: "share-1",
    })

    render(() => (
      <ShareVisibilityControl
        canPublish
        busy={false}
        published={false}
        visibility=""
        publicUrl=""
        shareId=""
        ownerType="ditto"
        ownerName="ditto"
        canonicalHandle="omniaura/ditto"
        customHandle=""
        canManagePublicHandle
        onPublish={onPublish}
        onUnpublish={() => {}}
        onCopyLink={() => {}}
      />
    ))

    const trigger = screen.getByRole("button", { name: "Publish" })
    fireEvent.pointerDown(trigger, { button: 0, pointerType: "mouse" })
    fireEvent.pointerUp(trigger, { button: 0, pointerType: "mouse" })
    fireEvent.click(trigger)
    const publicItem = await screen.findByRole("menuitem", { name: "Public" })
    fireEvent.pointerMove(publicItem, { pointerType: "mouse" })
    fireEvent.pointerDown(publicItem, { button: 0, pointerType: "mouse" })
    fireEvent.pointerUp(publicItem, { button: 0, pointerType: "mouse" })
    fireEvent.click(publicItem)

    expect(
      await screen.findByRole("heading", { name: "Publish as this Space" })
    ).toBeInTheDocument()
    expect(screen.getByText("@omniaura/ditto")).toBeInTheDocument()

    const handle = screen.getByRole("textbox", { name: /Public handle/ })
    expect(handle).toHaveValue("omniaura/ditto")
    fireEvent.input(handle, { target: { value: "ditto" } })
    fireEvent.click(screen.getByRole("button", { name: "Publish" }))

    await waitFor(() =>
      expect(onPublish).toHaveBeenCalledWith("public", "ditto")
    )
  })
})
