import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("@/hooks/useFriends", () => ({
  useFriends: () => ({ isLoading: false, isPending: false, data: [] }),
}))

vi.mock("@/hooks/useAgentArtifacts", () => ({
  useShareAccessList: () => ({ isLoading: false, isPending: false, data: [] }),
  useGrantShareAccess: () => ({ isPending: false, mutate: vi.fn() }),
  useRevokeShareAccess: () => ({ isPending: false, mutate: vi.fn() }),
}))

import ArtifactMobileActionsMenu from "@/components/artifacts/ArtifactMobileActionsMenu"

afterEach(cleanup)

const baseProps = {
  canPublish: true,
  busy: false,
  published: false,
  visibility: "",
  publicUrl: "",
  shareId: "",
  onPublish: vi.fn().mockResolvedValue(null),
  onUnpublish: vi.fn(),
  onCopyLink: vi.fn(),
  canCopyMarkdown: true,
  onCopyMarkdown: vi.fn(),
  canDownload: true,
  downloadDisabled: false,
  onDownloadMarkdown: vi.fn(),
  onDownloadPdf: vi.fn(),
  canDelete: true,
  deleteDisabled: false,
  onDelete: vi.fn(),
}

describe("ArtifactMobileActionsMenu", () => {
  it("mounts and renders the trigger without throwing", () => {
    render(() => <ArtifactMobileActionsMenu {...baseProps} />)
    expect(screen.getByLabelText("Actions")).toBeInTheDocument()
  })

  // Regression: the "Share" DropdownMenuLabel must live inside a
  // DropdownMenuGroup. Kobalte's GroupLabel throws "must be used within a
  // Menu.Group" when it has no group ancestor, which crashed the whole modal
  // ErrorBoundary ("Failed to Load Modal") the instant the menu opened.
  it("opens and renders every action without throwing", async () => {
    const { baseElement } = render(() => (
      <ArtifactMobileActionsMenu {...baseProps} />
    ))
    const trigger = screen.getByLabelText("Actions")
    fireEvent.pointerDown(trigger, { button: 0, pointerType: "mouse" })
    fireEvent.pointerUp(trigger, { button: 0, pointerType: "mouse" })
    fireEvent.click(trigger)
    await Promise.resolve()

    const text = baseElement.textContent ?? ""
    expect(text).toContain("Public")
    expect(text).toContain("Specific friends")
    expect(text).toContain("Private")
    expect(text).toContain("Copy markdown")
    expect(text).toContain("Download PDF")
    expect(text).toContain("Delete")
  })

  it("renders nothing when there are no available actions", () => {
    const { container } = render(() => (
      <ArtifactMobileActionsMenu
        {...baseProps}
        canPublish={false}
        canCopyMarkdown={false}
        canDownload={false}
        canDelete={false}
      />
    ))
    expect(container.querySelector('[aria-label="Actions"]')).toBeNull()
  })
})
