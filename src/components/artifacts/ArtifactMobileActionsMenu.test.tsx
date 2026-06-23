import { cleanup, render, screen } from "@solidjs/testing-library"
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
    expect(screen.getByLabelText("More actions")).toBeInTheDocument()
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
    expect(container.querySelector('[aria-label="More actions"]')).toBeNull()
  })
})
