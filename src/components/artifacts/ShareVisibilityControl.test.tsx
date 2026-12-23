import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import type { ComponentProps } from "@solidjs/web"
import { flush } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("@/hooks/useAgentArtifacts", () => ({
  useGrantShareAccess: () => ({ isPending: false, mutate: vi.fn() }),
  useRevokeShareAccess: () => ({ isPending: false, mutate: vi.fn() }),
  useShareAccessList: () => ({
    data: [],
    isSuccess: true,
    isRefetchError: false,
    isLoading: false,
    isPending: false,
  }),
}))

vi.mock("@/hooks/useFriends", () => ({
  useFriends: () => ({
    data: [],
    isSuccess: true,
    isRefetchError: false,
    isLoading: false,
    isPending: false,
  }),
}))

vi.mock("@/hooks/useAccessibleKnowledgeGraphs", () => ({
  useAccessibleKnowledgeGraphs: () => ({
    data: { knowledgeGraphs: [] },
    isSuccess: true,
    isRefetchError: false,
    isLoading: false,
    isPending: false,
  }),
}))

import { DittoBackendError } from "@/types/errors"
import ShareVisibilityControl from "./ShareVisibilityControl"

afterEach(() => cleanup())

function renderSpaceControl(
  onPublish: ComponentProps<typeof ShareVisibilityControl>["onPublish"],
  visibility = ""
) {
  render(() => (
    <ShareVisibilityControl
      canPublish
      busy={false}
      published={!!visibility}
      visibility={visibility}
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
}

function openShareMenu(name: string) {
  const trigger = screen.getByRole("button", { name })
  fireEvent.pointerDown(trigger, { button: 0, pointerType: "mouse" })
  flush()
  fireEvent.pointerUp(trigger, { button: 0, pointerType: "mouse" })
  flush()
  fireEvent.click(trigger)
  flush()
}

async function openIdentityDialog() {
  openShareMenu("Publish")
  const publicItem = await screen.findByRole("menuitem", { name: "Public" })
  fireEvent.pointerMove(publicItem, { pointerType: "mouse" })
  flush()
  fireEvent.pointerDown(publicItem, { button: 0, pointerType: "mouse" })
  flush()
  fireEvent.pointerUp(publicItem, { button: 0, pointerType: "mouse" })
  flush()
  fireEvent.click(publicItem)
  flush()
  await screen.findByRole("heading", { name: "Publish as this Space" })
}

describe("ShareVisibilityControl Space identity", () => {
  it("does not offer an identity edit that would republish an unlisted copy", async () => {
    HTMLElement.prototype.scrollIntoView ??= vi.fn()
    const onPublish = vi.fn()
    renderSpaceControl(onPublish, "unlisted")
    openShareMenu("Sharing: Unlisted. Change visibility")
    expect(
      await screen.findByRole("menuitem", { name: "Unpublish" })
    ).toBeVisible()
    expect(
      screen.queryByRole("menuitem", { name: /Public identity/ })
    ).toBeNull()
    expect(onPublish).not.toHaveBeenCalled()
  })

  it("shows a refused handle inline in the app's words (DITTO-2028)", async () => {
    HTMLElement.prototype.scrollIntoView ??= vi.fn()
    const onPublish = vi
      .fn<ComponentProps<typeof ShareVisibilityControl>["onPublish"]>()
      .mockRejectedValue(
        new DittoBackendError({
          status: 422,
          code: "public_handle_invalid",
          action: "fix_input",
          message: "invalid public handle",
        })
      )
    renderSpaceControl(onPublish)
    await openIdentityDialog()

    const handle = screen.getByRole("textbox", { name: /Public handle/ })
    fireEvent.input(handle, { target: { value: "x" } })
    flush()
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Publish",
      })
    )
    flush()

    const alert = await screen.findByTestId("ditto-public-handle-error")
    expect(alert).toHaveTextContent(
      "Use 3-30 lowercase letters, numbers, or hyphens."
    )
    expect(document.body.textContent).not.toMatch(/invalid public handle/i)
    expect(handle).toHaveAttribute("aria-invalid", "true")
    // The dialog stays open so the person can fix the handle.
    expect(
      screen.getByRole("heading", { name: "Publish as this Space" })
    ).toBeInTheDocument()

    fireEvent.input(handle, { target: { value: "xy-z" } })
    flush()
    expect(screen.queryByTestId("ditto-public-handle-error")).toBeNull()
  })

  it("offers the canonical Space handle and submits a manager's shorter handle", async () => {
    HTMLElement.prototype.scrollIntoView ??= vi.fn()
    HTMLElement.prototype.scrollIntoView ??= vi.fn()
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
    flush()
    fireEvent.pointerUp(trigger, { button: 0, pointerType: "mouse" })
    flush()
    fireEvent.click(trigger)
    flush()
    const publicItem = await screen.findByRole("menuitem", { name: "Public" })
    fireEvent.pointerMove(publicItem, { pointerType: "mouse" })
    flush()
    fireEvent.pointerDown(publicItem, { button: 0, pointerType: "mouse" })
    flush()
    fireEvent.pointerUp(publicItem, { button: 0, pointerType: "mouse" })
    flush()
    fireEvent.click(publicItem)
    flush()

    expect(
      await screen.findByRole("heading", { name: "Publish as this Space" })
    ).toBeInTheDocument()
    expect(screen.getByText("@omniaura/ditto")).toBeInTheDocument()

    const handle = screen.getByRole("textbox", { name: /Public handle/ })
    expect(handle).toHaveValue("omniaura/ditto")
    fireEvent.input(handle, { target: { value: "ditto" } })
    flush()
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Publish",
      })
    )
    flush()

    await waitFor(() =>
      expect(onPublish).toHaveBeenCalledWith("public", "ditto")
    )
  })
})
