import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  readCreativeProjectDraft,
  writeCreativeProjectDraft,
} from "@/lib/creativeProjectManifest"
import { documentProjectForArtifact } from "@/lib/studioDocumentDrafts"
import { recordV2RecentFile } from "@/lib/v2RecentFiles"

const mocks = vi.hoisted(() => ({
  uid: "member-a",
  graphKgID: "app_42_owner",
  target: null as null | { artifactId: string; artifact: unknown },
  openArtifactById: vi.fn(),
  openFiles: vi.fn(),
  createDocument: vi.fn(),
  error: vi.fn(),
}))

vi.mock("@/components/v2/V2FilesDirectory", () => ({
  useV2FilesDirectory: () => ({
    previewTarget: () => mocks.target,
    createPending: () => false,
    createDocument: mocks.createDocument,
    openArtifactById: mocks.openArtifactById,
  }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({
    ready: true,
    canWrite: true,
    kgID: mocks.graphKgID,
  }),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: mocks.uid }) }),
}))
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({ openFiles: mocks.openFiles }),
}))
vi.mock("@/lib/toast", () => ({ toast: { error: mocks.error } }))
vi.mock("@/components/v2/V2StudioImageWorkbench", () => ({
  default: () => <div>Image Studio</div>,
}))

import V2StudioEntrySurface from "./V2StudioEntrySurface"

const artifact = {
  id: "document-1",
  agentId: "main",
  kgId: "app_42_owner",
  revision: 1,
  title: "Workshop notes",
  artifactType: "markdown",
  fileType: "md",
  contentType: "text/markdown",
  path: "documents/document-1.md",
}
const draftScope = {
  uid: "member-a",
  graphKgID: "app_42_owner",
  projectId: artifact.id,
}

beforeEach(() => {
  localStorage.clear()
  mocks.uid = "member-a"
  mocks.graphKgID = "app_42_owner"
  mocks.target = null
  mocks.createDocument.mockImplementation(async () => {
    recordV2RecentFile(mocks.uid, mocks.graphKgID, artifact)
    mocks.target = { artifactId: artifact.id, artifact }
  })
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function seedDraft(brief = "First note") {
  const project = documentProjectForArtifact(draftScope.graphKgID, artifact)!
  project.inputs.brief = brief
  recordV2RecentFile(draftScope.uid, draftScope.graphKgID, artifact)
  expect(writeCreativeProjectDraft(draftScope, project, 0).status).toBe("saved")
}

describe("V2 Studio document entry", () => {
  it("moves Studio tabs into a shell header that mounts after the surface", async () => {
    render(() => <V2StudioEntrySurface />)
    const host = document.createElement("div")
    host.id = "v2-studio-header-controls"
    document.body.append(host)
    try {
      await waitFor(() =>
        expect(host.querySelector('[aria-label="Studio tools"]')).toBeTruthy()
      )
      expect(
        document.querySelectorAll('[aria-label="Studio tools"]')
      ).toHaveLength(1)
      await fireEvent.click(screen.getByRole("button", { name: "Documents" }))
      expect(
        screen.getByRole("button", { name: "Create document" })
      ).toBeTruthy()
    } finally {
      host.remove()
    }
  })

  it("saves a local project for a created artifact and reopens through Library by ID", async () => {
    render(() => <V2StudioEntrySurface />)
    await fireEvent.click(screen.getByRole("button", { name: "Documents" }))
    await fireEvent.click(
      screen.getByRole("button", { name: "Create document" })
    )
    await waitFor(() =>
      expect(readCreativeProjectDraft(draftScope).status).toBe("ready")
    )

    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Continue a document" })
      ).toBeTruthy()
    )
    await fireEvent.input(
      screen.getByRole("textbox", { name: "Project brief" }),
      {
        target: { value: "Second note" },
      }
    )
    await fireEvent.click(
      screen.getByRole("button", { name: "Save local note" })
    )
    expect(readCreativeProjectDraft(draftScope)).toMatchObject({
      status: "ready",
      draft: {
        localRevision: 2,
        manifest: { inputs: { brief: "Second note" } },
      },
    })

    await fireEvent.click(
      screen.getByRole("button", { name: "Reopen in Library" })
    )
    expect(mocks.openArtifactById).toHaveBeenCalledExactlyOnceWith(
      artifact.id,
      artifact.agentId
    )
  })

  it("shows a stale note conflict and reloads the newer local revision", async () => {
    seedDraft()
    render(() => <V2StudioEntrySurface />)
    await fireEvent.click(screen.getByRole("button", { name: "Documents" }))
    const current = readCreativeProjectDraft(draftScope)
    if (current.status !== "ready") throw new Error("Expected seeded draft")
    expect(
      writeCreativeProjectDraft(
        draftScope,
        {
          ...current.draft.manifest,
          inputs: { ...current.draft.manifest.inputs, brief: "Other tab note" },
        },
        current.draft.localRevision
      )
    ).toEqual({ status: "saved", localRevision: 2 })

    await fireEvent.input(
      screen.getByRole("textbox", { name: "Project brief" }),
      {
        target: { value: "Stale note" },
      }
    )
    await fireEvent.click(
      screen.getByRole("button", { name: "Save local note" })
    )
    expect(
      screen.getByText("A newer local note exists. Reload it before saving.")
    ).toBeTruthy()
    expect(readCreativeProjectDraft(draftScope)).toMatchObject({
      status: "ready",
      draft: { manifest: { inputs: { brief: "Other tab note" } } },
    })

    await fireEvent.click(
      screen.getByRole("button", { name: "Reload newer note" })
    )
    expect(
      screen.getByRole<HTMLTextAreaElement>("textbox", {
        name: "Project brief",
      }).value
    ).toBe("Other tab note")
    expect(
      screen.queryByRole("button", { name: "Reload newer note" })
    ).toBeNull()
  })

  it("does not save a created project's note after the account changes", async () => {
    mocks.createDocument.mockImplementation(async () => {
      mocks.target = { artifactId: artifact.id, artifact }
      mocks.uid = "member-b"
    })
    render(() => <V2StudioEntrySurface />)
    await fireEvent.click(screen.getByRole("button", { name: "Documents" }))
    await fireEvent.click(
      screen.getByRole("button", { name: "Create document" })
    )
    await waitFor(() => expect(mocks.createDocument).toHaveBeenCalledOnce())
    expect(readCreativeProjectDraft(draftScope).status).toBe("missing")
  })
})
