/// <reference lib="dom" />
import { fireEvent, render, screen } from "@solidjs/testing-library"
import { flush } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import type { ArchivedSpace } from "@/api/spaceArchive"

const { state, archiveMutate, restoreMutate, showConfirmation } = vi.hoisted(
  () => ({
    state: {
      archived: {
        isPending: false,
        isSuccess: true,
        isError: false,
        isRefetchError: false,
        data: { spaces: [] as ArchivedSpace[] } as
          | { spaces: ArchivedSpace[] }
          | undefined,
        refetch: vi.fn(() => Promise.resolve()),
      },
      uid: "u1",
    },
    archiveMutate: vi.fn(() => Promise.resolve({ changed: true })),
    restoreMutate: vi.fn(() => Promise.resolve({ changed: true })),
    showConfirmation: vi.fn(),
  })
)

vi.mock("lucide-solid", () => {
  const Icon = () => <svg />
  return {
    Archive: Icon,
    ArchiveRestore: Icon,
    Building2: Icon,
    Loader2: Icon,
  }
})

vi.mock("@/hooks/useSpaceArchive", () => ({
  useArchivedSpaces: () => state.archived,
  useArchiveSpace: () => ({ mutate: archiveMutate, isPending: false }),
  useRestoreSpace: () => ({
    mutate: restoreMutate,
    isPending: false,
    variables: undefined,
  }),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: state.uid }) }),
}))

vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({ showConfirmationDialog: showConfirmation }),
}))

import {
  ArchiveSpaceCard,
  ArchivedSpacesPanel,
} from "@/components/modals/Settings/SpaceArchivePanels"

const space = (over: Partial<ArchivedSpace>): ArchivedSpace => ({
  appID: "client-a-9f2",
  kgID: "app_client-a-9f2_u1",
  name: "Client A",
  slug: "client-a",
  archivedAt: "2026-11-08T09:00:00Z",
  archivedBy: "u1",
  mode: "personal",
  canRestore: true,
  canRead: true,
  owned: true,
  ...over,
})

const graph: AccessibleKnowledgeGraph = {
  alias: "client-a-9f2",
  kgID: "app_client-a-9f2_u1",
  appID: "client-a-9f2",
  graphSlug: "client-a",
  isMain: false,
  isCompanyMain: false,
  mode: "personal",
  role: "owner",
  canRead: true,
  canWrite: true,
  name: "Client A",
  owned: true,
}

describe("ArchivedSpacesPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    state.archived.data = { spaces: [] }
    state.archived.isSuccess = true
    state.archived.isError = false
  })

  it("is hidden when nothing is archived", () => {
    const { container } = render(() => <ArchivedSpacesPanel />)
    flush()
    expect(container.textContent).toBe("")
  })

  it("says so, with a retry, when archived Spaces fail to load", () => {
    state.archived.data = undefined
    state.archived.isSuccess = false
    state.archived.isError = true
    render(() => <ArchivedSpacesPanel />)
    flush()
    expect(screen.getByRole("alert").textContent).toContain(
      "Archived Spaces couldn't be loaded."
    )
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(state.archived.refetch).toHaveBeenCalledTimes(1)
  })

  it("offers Restore only on Spaces the user can restore", () => {
    state.archived.data = {
      spaces: [
        space({}),
        space({
          appID: "acme-77",
          kgID: "app_acme-77_u2",
          name: "Acme matter",
          mode: "company",
          companyName: "Law Firm",
          canRestore: false,
          archivedBy: "u2",
        }),
      ],
    }
    render(() => <ArchivedSpacesPanel />)
    flush()
    expect(screen.getByText("Client A")).toBeTruthy()
    expect(screen.getByText("Acme matter")).toBeTruthy()
    const restore = screen.getAllByRole("button")
    expect(restore).toHaveLength(1)
    expect(restore[0].getAttribute("aria-label")).toBe("Restore Client A")
    expect(
      screen.getByText("Its owner or an organization admin can restore it.")
    ).toBeTruthy()
    fireEvent.click(restore[0])
    expect(restoreMutate).toHaveBeenCalledWith({
      appID: "client-a-9f2",
      label: "Client A",
    })
  })
})

describe("ArchiveSpaceCard", () => {
  beforeEach(() => vi.clearAllMocks())

  it("asks before archiving and archives the selected Space by id", async () => {
    render(() => <ArchiveSpaceCard graph={graph} />)
    flush()
    fireEvent.click(screen.getByRole("button", { name: /Archive Space/ }))
    expect(showConfirmation).toHaveBeenCalledTimes(1)
    expect(archiveMutate).not.toHaveBeenCalled()
    const config = showConfirmation.mock.calls[0][0] as {
      title: string
      variant?: string
      onConfirm: () => Promise<unknown>
    }
    expect(config.title).toBe("Archive Client A?")
    // Archive is reversible: not presented as a destructive delete.
    expect(config.variant).toBeUndefined()
    await config.onConfirm()
    expect(archiveMutate).toHaveBeenCalledWith({
      appID: "client-a-9f2",
      label: "Client A",
      alias: "client-a-9f2",
    })
  })

  it("does not surface a failed archive as an unhandled rejection", async () => {
    archiveMutate.mockImplementationOnce(() =>
      Promise.reject(new Error("refused"))
    )
    render(() => <ArchiveSpaceCard graph={graph} />)
    flush()
    fireEvent.click(screen.getByRole("button", { name: /Archive Space/ }))
    const config = showConfirmation.mock.calls[0][0] as {
      onConfirm: () => Promise<unknown>
    }
    await expect(config.onConfirm()).resolves.toBeUndefined()
  })
})
