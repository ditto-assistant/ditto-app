import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { onMount } from "solid-js"
import {
  readCreativeProjectDraft,
  writeCreativeProjectDraft,
} from "@/lib/creativeProjectManifest"
import { imageProjectForArtifact } from "@/lib/studioImageProjects"
import { readStudioImageEditDraft } from "@/lib/studioImageEditDraft"
import { recordV2RecentFile } from "@/lib/v2RecentFiles"

const mocks = vi.hoisted(() => ({
  uid: "person-a",
  kgID: "",
  planTier: 1,
  images: [] as unknown[],
  prompt: vi.fn(),
  read: vi.fn(),
  content: vi.fn(),
  noteOpenedArtifact: vi.fn(),
  openArtifactById: vi.fn(),
  openSettings: vi.fn(),
  createObjectURL: vi.fn(() => "blob:studio-image"),
  revokeObjectURL: vi.fn(),
  createArtifact: vi.fn(),
  exportEdit: vi.fn(),
}))

vi.mock("@/api/LLM", () => ({ prompt: mocks.prompt }))
vi.mock("@/lib/studioImageEdits", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/studioImageEdits")>()),
  exportImageEdit: mocks.exportEdit,
}))
vi.mock("@/components/v2/V2StudioImageCanvas", () => ({
  default: (props: {
    onReady: (ready: boolean) => void
    onDimensions?: (width: number, height: number) => void
  }) => {
    onMount(() => {
      props.onDimensions?.(1600, 900)
      props.onReady(true)
    })
    return <canvas aria-label="Edited preview" />
  },
}))
vi.mock("@/api/agentArtifacts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/agentArtifacts")>()),
  readAgentArtifactDetail: mocks.read,
  fetchAgentArtifactContent: mocks.content,
}))
vi.mock("@/components/v2/V2FilesDirectory", () => ({
  useV2FilesDirectory: () => ({
    noteOpenedArtifact: mocks.noteOpenedArtifact,
    openArtifactById: mocks.openArtifactById,
  }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({
    ready: true,
    canWrite: true,
    kgID: mocks.kgID,
  }),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: mocks.uid }) }),
}))
vi.mock("@/hooks/useUser", () => ({
  useUser: () => ({ isSuccess: true, data: { planTier: mocks.planTier } }),
}))
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({ openSettings: mocks.openSettings }),
}))
vi.mock("@/hooks/useAgentArtifacts", () => ({
  useCreateAgentArtifact: () => ({ mutateAsync: mocks.createArtifact }),
  useRecentArtifactsInfinite: () => ({
    isSuccess: true,
    data: { pages: [{ items: mocks.images }] },
  }),
}))

import V2StudioImageWorkbench from "./V2StudioImageWorkbench"

const first = {
  id: "image-1",
  agentId: "main",
  kgId: "",
  userId: "person-a",
  path: "generated-images/blue-bird.png",
  title: "Blue bird",
  artifactType: "image_generation",
  fileType: "png",
  contentType: "image/png",
  content: "",
  downloadURL: "",
  fileURL: "",
  previewURL: "",
  storageKey: "",
  fileID: "file-1",
  originalFilename: "blue-bird.png",
  sourcePairID: "",
  messageRole: "",
  metadata: { prompt: "A blue bird" },
  revision: 1,
  editable: false,
  sizeBytes: 128,
  totalLines: 0,
  createdAt: "2026-10-15T00:00:00Z",
  updatedAt: "2026-10-15T00:00:00Z",
}
const edited = {
  ...first,
  id: "image-2",
  path: "generated-images/blue-bird-edit.png",
  title: "Blue bird in flight",
  metadata: { operation: "edit_image", sourceArtifactID: first.id },
}
const draftScope = { uid: "person-a", graphKgID: "", projectId: first.id }

beforeEach(() => {
  localStorage.clear()
  mocks.uid = "person-a"
  mocks.kgID = ""
  mocks.planTier = 1
  mocks.images = []
  mocks.exportEdit.mockResolvedValue(
    new Blob(["edited png"], { type: "image/png" })
  )
  mocks.createArtifact.mockResolvedValue({
    ...edited,
    id: "manual-2",
    artifactType: "image",
    title: "Blue-bird-edit.png",
    metadata: { sourceArtifactID: first.id },
  })
  mocks.read.mockImplementation(
    async (_agentId: string, artifactId: string) => ({
      artifact:
        artifactId === "manual-2"
          ? {
              ...edited,
              id: "manual-2",
              artifactType: "image",
              title: "Blue-bird-edit.png",
            }
          : artifactId === edited.id
            ? edited
            : first,
    })
  )
  mocks.content.mockImplementation(async () => ({
    blob: async () => new Blob(["real image bytes"], { type: "image/png" }),
  }))
  vi.stubGlobal(
    "URL",
    class extends URL {
      static createObjectURL = mocks.createObjectURL
      static revokeObjectURL = mocks.revokeObjectURL
    }
  )
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

function seedProject() {
  const project = imageProjectForArtifact("", first, "A blue bird")!
  recordV2RecentFile(draftScope.uid, draftScope.graphKgID, first)
  expect(writeCreativeProjectDraft(draftScope, project, 0).status).toBe("saved")
}

describe("Image Studio in the real app", () => {
  it("lets the viewer switch between a filled mobile canvas and the full image", async () => {
    seedProject()
    render(() => <V2StudioImageWorkbench />)
    await screen.findByRole("img", { name: "Blue bird" })

    const stage = screen.getByRole("region", { name: "Image preview" })
    expect(stage.classList.contains("is-filled")).toBe(false)
    await fireEvent.click(screen.getByRole("button", { name: "Fit" }))
    expect(stage.classList.contains("is-filled")).toBe(false)
    await fireEvent.click(screen.getByRole("button", { name: "Fill" }))
    expect(stage.classList.contains("is-filled")).toBe(true)

    await fireEvent.click(screen.getByRole("button", { name: "Crop" }))
    expect(stage.classList.contains("is-filled")).toBe(false)
  })

  it("lists each image once alongside Library-only images", async () => {
    seedProject()
    mocks.images = [
      { ...first, previewURL: "https://example.com/blue-bird.png" },
      { ...edited, previewURL: "https://example.com/edited.png" },
    ]
    render(() => <V2StudioImageWorkbench />)
    expect(screen.queryByRole("button", { name: "Version 1" })).toBeNull()
    await fireEvent.click(screen.getByRole("button", { name: "Assets" }))
    expect(
      screen
        .getByRole("dialog", { name: "Assets" })
        .closest("#v2-top-drawer-root")
    ).not.toBeNull()

    expect(screen.queryByRole("button", { name: "Version 1" })).toBeNull()
    expect(screen.queryByRole("heading", { name: "Versions" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Projects" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Library" })).toBeNull()
    await waitFor(() =>
      expect(
        screen
          .getByRole("button", { name: "Blue bird" })
          .querySelector("img")
          ?.getAttribute("src")
      ).toBe("blob:studio-image")
    )
    expect(
      screen
        .getByRole("button", { name: "Blue bird in flight" })
        .querySelector("img")
        ?.getAttribute("src")
    ).toBe("https://example.com/edited.png")

    await fireEvent.click(screen.getByRole("button", { name: "Close assets" }))
    expect(screen.queryByRole("button", { name: "Version 1" })).toBeNull()
    await fireEvent.click(screen.getByRole("button", { name: "Assets" }))

    expect(screen.getAllByRole("button", { name: "Blue bird" })).toHaveLength(1)
    await fireEvent.keyDown(document, { key: "Escape" })
    expect(screen.queryByRole("dialog", { name: "Assets" })).toBeNull()
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "Assets" })
      )
    )
  })

  it("accepts a presented canonical image only after reading its Library bytes", async () => {
    mocks.prompt.mockImplementation(async (options) => {
      options.onArtifactPresented({ artifact: first })
      return "Image created"
    })
    render(() => <V2StudioImageWorkbench />)
    await fireEvent.input(screen.getByRole("textbox", { name: "Prompt" }), {
      target: { value: "A blue bird" },
    })
    await fireEvent.click(screen.getByRole("button", { name: "Create image" }))
    await waitFor(() =>
      expect(readCreativeProjectDraft(draftScope).status).toBe("ready")
    )
    expect(mocks.read).toHaveBeenCalledWith("main", first.id, "")
    expect(mocks.content).toHaveBeenCalledWith("main", first.id, { kg: "" })
    const image = await screen.findByRole("img", { name: "Blue bird" })
    expect(image.getAttribute("src")).toBe("blob:studio-image")
    await fireEvent.load(image)
    expect(
      screen.getByRole("button", { name: "Download" }).hasAttribute("disabled")
    ).toBe(false)
    const download = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => {})
    await fireEvent.click(screen.getByRole("button", { name: "Download" }))
    await waitFor(() =>
      expect(mocks.content).toHaveBeenCalledWith("main", first.id, {
        kg: "",
        download: true,
      })
    )
    await waitFor(() => expect(download).toHaveBeenCalledOnce())
    download.mockRestore()
    expect(mocks.noteOpenedArtifact).toHaveBeenCalledWith(first)
  })

  it("records an edited artifact as version two and reopens the selected version", async () => {
    seedProject()
    mocks.prompt.mockImplementation(async (options) => {
      options.onArtifactPresented({ artifact: edited })
      return "Edited image"
    })
    render(() => <V2StudioImageWorkbench />)
    await fireEvent.load(await screen.findByRole("img", { name: "Blue bird" }))
    await fireEvent.input(
      screen.getByRole("textbox", { name: "Edit instructions" }),
      {
        target: { value: "Put the bird in flight" },
      }
    )
    await fireEvent.click(
      screen.getByRole("button", { name: "Make new version" })
    )
    await waitFor(() =>
      expect(readCreativeProjectDraft(draftScope)).toMatchObject({
        status: "ready",
        draft: {
          manifest: { selectedOutput: { artifactId: edited.id } },
        },
      })
    )
    await fireEvent.click(screen.getByRole("button", { name: "Assets" }))
    expect(
      screen
        .getByRole("button", { name: "Version 2" })
        .getAttribute("aria-pressed")
    ).toBe("true")
    expect(screen.getByRole("heading", { name: "Versions" })).toBeTruthy()
    expect(screen.getByRole("button", { name: "Version 2" })).toBeTruthy()
    await fireEvent.click(
      screen.getByRole("button", { name: "Show in Library" })
    )
    expect(mocks.openArtifactById).toHaveBeenCalledWith(edited.id, "main")
  })

  it("preserves a newer local project after a stale edit and offers reload", async () => {
    seedProject()
    mocks.prompt.mockImplementation(async (options) => {
      options.onArtifactPresented({ artifact: edited })
      return "Edited image"
    })
    render(() => <V2StudioImageWorkbench />)
    await fireEvent.load(await screen.findByRole("img", { name: "Blue bird" }))
    const saved = readCreativeProjectDraft(draftScope)
    if (saved.status !== "ready") throw new Error("Expected saved project")
    expect(
      writeCreativeProjectDraft(
        draftScope,
        {
          ...saved.draft.manifest,
          inputs: { ...saved.draft.manifest.inputs, brief: "Newer note" },
        },
        saved.draft.localRevision
      ).status
    ).toBe("saved")
    await fireEvent.input(
      screen.getByRole("textbox", { name: "Edit instructions" }),
      {
        target: { value: "Put the bird in flight" },
      }
    )
    await fireEvent.click(
      screen.getByRole("button", { name: "Make new version" })
    )
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Reload newer project" })
      ).toBeTruthy()
    )
    expect(readCreativeProjectDraft(draftScope)).toMatchObject({
      status: "ready",
      draft: { manifest: { outputs: [{ artifactId: first.id }] } },
    })
    await fireEvent.click(
      screen.getByRole("button", { name: "Reload newer project" })
    )
    expect(screen.getByText("Loaded the newer local project.")).toBeTruthy()
  })

  it("does not save a text-only answer as an image", async () => {
    mocks.prompt.mockResolvedValue("Here is an image concept")
    render(() => <V2StudioImageWorkbench />)
    await fireEvent.input(screen.getByRole("textbox", { name: "Prompt" }), {
      target: { value: "A blue bird" },
    })
    await fireEvent.click(screen.getByRole("button", { name: "Create image" }))
    await waitFor(() =>
      expect(screen.getByText(/No saved image was returned/)).toBeTruthy()
    )
    expect(readCreativeProjectDraft(draftScope).status).toBe("missing")
  })

  it("starts from a real Library image under the same artifact identity", async () => {
    mocks.images = [first]
    render(() => <V2StudioImageWorkbench />)
    await fireEvent.click(screen.getByRole("button", { name: "Assets" }))
    await fireEvent.click(screen.getByText("Blue bird").closest("button")!)
    await waitFor(() =>
      expect(readCreativeProjectDraft(draftScope).status).toBe("ready")
    )
    expect(mocks.read).toHaveBeenCalledWith("main", first.id, "")
    expect(mocks.noteOpenedArtifact).toHaveBeenCalledWith(first)
    expect(screen.getByRole("heading", { name: "Blue bird" })).toBeTruthy()
    expect(screen.queryByText("Library image opened in Studio.")).toBeNull()
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "Assets" })
      )
    )
  })

  it("discards a generated result after the account changes during the request", async () => {
    mocks.prompt.mockImplementation(async (options) => {
      options.onArtifactPresented({ artifact: first })
      mocks.uid = "person-b"
      return "Image created"
    })
    render(() => <V2StudioImageWorkbench />)
    await fireEvent.input(screen.getByRole("textbox", { name: "Prompt" }), {
      target: { value: "A blue bird" },
    })
    await fireEvent.click(screen.getByRole("button", { name: "Create image" }))
    await waitFor(() => expect(mocks.prompt).toHaveBeenCalledOnce())
    expect(readCreativeProjectDraft(draftScope).status).toBe("missing")
    expect(mocks.noteOpenedArtifact).not.toHaveBeenCalled()
  })

  it("disables generation outside Main Memory", () => {
    mocks.kgID = "app_12_owner"
    render(() => <V2StudioImageWorkbench />)
    expect(screen.getByText(/available in Main Memory/)).toBeTruthy()
    expect(
      screen
        .getByRole("button", { name: "Create image" })
        .hasAttribute("disabled")
    ).toBe(true)
  })

  it("offers the existing plan upgrade path while keeping saved images available", async () => {
    mocks.planTier = 0
    seedProject()
    render(() => <V2StudioImageWorkbench />)

    expect(
      screen
        .getByRole("button", { name: "Adjust" })
        .getAttribute("aria-pressed")
    ).toBe("true")
    expect(screen.getByRole("slider", { name: "Brightness" })).toBeTruthy()
    await fireEvent.click(screen.getByRole("button", { name: "Generate" }))
    expect(screen.getByText("AI generation isn't in your plan.")).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Create image" })).toBeNull()
    expect(screen.queryByRole("textbox", { name: "Prompt" })).toBeNull()
    await fireEvent.click(screen.getByRole("button", { name: "AI edit" }))
    expect(screen.getByText("AI editing isn't in your plan.")).toBeTruthy()
    await fireEvent.load(await screen.findByRole("img", { name: "Blue bird" }))
    expect(
      screen.queryByRole("button", { name: "Make new version" })
    ).toBeNull()
    expect(
      screen.queryByRole("textbox", { name: "Edit instructions" })
    ).toBeNull()
    expect(
      screen.getByRole("button", { name: "Download" }).hasAttribute("disabled")
    ).toBe(false)

    await fireEvent.click(screen.getByRole("button", { name: "Explore plans" }))
    expect(mocks.openSettings).toHaveBeenCalledExactlyOnceWith("usage")
    expect(mocks.prompt).not.toHaveBeenCalled()
  })

  it("does not export an old version when Library now serves a newer revision", async () => {
    seedProject()
    mocks.read.mockResolvedValue({ artifact: { ...first, revision: 2 } })
    render(() => <V2StudioImageWorkbench />)
    await waitFor(() =>
      expect(screen.getByText(/changed since Studio recorded it/)).toBeTruthy()
    )
    expect(
      screen.getByRole("button", { name: "Download" }).hasAttribute("disabled")
    ).toBe(true)
  })

  it("saves a manual edit as a new Library version without the AI plan", async () => {
    mocks.planTier = 0
    seedProject()
    render(() => <V2StudioImageWorkbench />)
    await fireEvent.click(screen.getByRole("button", { name: "Crop" }))
    await waitFor(() =>
      expect(
        document.querySelector(".v2-studio-image-preview canvas")
      ).not.toBeNull()
    )
    await fireEvent.click(screen.getByRole("button", { name: "Rotate right" }))
    expect(
      readStudioImageEditDraft({
        ...draftScope,
        source: "main:image-1:1",
      })?.rotation
    ).toBe(90)
    await fireEvent.click(screen.getByRole("button", { name: "Save version" }))
    await waitFor(() => expect(mocks.createArtifact).toHaveBeenCalledOnce())
    expect(mocks.createArtifact.mock.calls[0][0]).toMatchObject({
      agentId: "main",
      artifactType: "image",
      contentType: "image/png",
      metadata: {
        sourceArtifactID: first.id,
        studioEditRecipe: { rotation: 90 },
      },
    })
    await waitFor(() =>
      expect(readCreativeProjectDraft(draftScope)).toMatchObject({
        status: "ready",
        draft: { manifest: { selectedOutput: { artifactId: "manual-2" } } },
      })
    )
    expect(
      readStudioImageEditDraft({
        ...draftScope,
        source: "main:image-1:1",
      })
    ).toBeNull()
    expect(mocks.prompt).not.toHaveBeenCalled()
  })

  it("keeps pending edits visible across tools and reload, with a saved-image comparison", async () => {
    seedProject()
    render(() => <V2StudioImageWorkbench />)
    await screen.findByRole("img", { name: "Blue bird" })
    await fireEvent.click(screen.getByRole("button", { name: "Crop" }))
    await waitFor(() =>
      expect(
        document.querySelector(".v2-studio-image-preview canvas")
      ).toBeTruthy()
    )
    await fireEvent.click(screen.getByRole("button", { name: "Rotate right" }))
    expect(screen.getByText("Unsaved edits")).toBeTruthy()
    await fireEvent.click(screen.getByRole("button", { name: "AI edit" }))
    await waitFor(() =>
      expect(
        document.querySelector(".v2-studio-image-preview canvas")
      ).toBeTruthy()
    )
    expect(
      screen
        .getByRole("button", { name: "Make new version" })
        .hasAttribute("disabled")
    ).toBe(true)
    await fireEvent.click(screen.getByRole("button", { name: "Compare" }))
    expect(screen.getByRole("button", { name: /Before/ })).toBeTruthy()
    expect(document.querySelector(".v2-studio-image-preview img")).toBeTruthy()
    await fireEvent.click(screen.getByRole("button", { name: /Before/ }))
    await waitFor(() =>
      expect(
        document.querySelector(".v2-studio-image-preview canvas")
      ).toBeTruthy()
    )

    cleanup()
    render(() => <V2StudioImageWorkbench />)
    await waitFor(() => expect(screen.getByText("Unsaved edits")).toBeTruthy())
    await waitFor(() =>
      expect(
        document.querySelector(".v2-studio-image-preview canvas")
      ).toBeTruthy()
    )
  })

  it("filters the unified Assets drawer without adding another source tab", async () => {
    seedProject()
    mocks.images = [first, edited]
    render(() => <V2StudioImageWorkbench />)
    await fireEvent.click(screen.getByRole("button", { name: "Assets" }))
    await fireEvent.input(
      screen.getByRole("searchbox", { name: "Find image" }),
      {
        target: { value: "flight" },
      }
    )
    expect(screen.queryByRole("button", { name: "Blue bird" })).toBeNull()
    expect(
      screen.getByRole("button", { name: "Blue bird in flight" })
    ).toBeTruthy()
  })

  it("exports the visible crop as an edited copy without changing the Library version", async () => {
    seedProject()
    render(() => <V2StudioImageWorkbench />)
    await screen.findByRole("img", { name: "Blue bird" })
    await fireEvent.click(screen.getByRole("button", { name: "Crop" }))
    await waitFor(() =>
      expect(
        screen.getByRole("combobox", { name: "Crop aspect ratio" })
      ).toBeTruthy()
    )
    await fireEvent.change(
      screen.getByRole("combobox", { name: "Crop aspect ratio" }),
      {
        target: { value: "square" },
      }
    )
    expect(
      readStudioImageEditDraft({
        ...draftScope,
        source: "main:image-1:1",
      })?.crop
    ).toMatchObject({ x: 0.21875, width: 0.5625 })
    const download = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => {})
    await fireEvent.click(screen.getByRole("button", { name: "Download" }))
    await waitFor(() => expect(download).toHaveBeenCalledOnce())
    expect(mocks.exportEdit).toHaveBeenCalledOnce()
    expect(mocks.content).not.toHaveBeenCalledWith("main", first.id, {
      kg: "",
      download: true,
    })
    expect(readCreativeProjectDraft(draftScope)).toMatchObject({
      status: "ready",
      draft: { manifest: { outputs: [{ artifactId: first.id }] } },
    })
    download.mockRestore()
  })
})
