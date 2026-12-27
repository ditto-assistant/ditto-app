import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { AgentArtifact } from "@/api/agentArtifacts"
import { DittoHTTPError } from "@/types/errors"
import FileRowMenu from "./FileRowMenu"

const mocks = vi.hoisted(() => ({
  submitPairFeedback: vi.fn(),
  createFeedbackReport: vi.fn(),
  graph: { ready: true, kgID: "app_1_owner" },
  back: undefined as (() => void) | undefined,
}))

vi.mock("@/api/pairFeedback", () => ({
  submitPairFeedback: mocks.submitPairFeedback,
  deletePairFeedback: vi.fn(),
}))
vi.mock("@/api/feedbackReports", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/feedbackReports")>()),
  createFeedbackReport: mocks.createFeedbackReport,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-1" }) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({
    ...mocks.graph,
    canAdminister: false,
    canWrite: false,
  }),
}))
vi.mock("@/hooks/useFeatures", () => ({ useCachedFeature: () => () => false }))
vi.mock("@/hooks/useArtifactFileDownload", () => ({
  useArtifactFileDownload: () => ({
    download: vi.fn(),
    downloading: () => false,
    downloadingId: () => null,
  }),
}))
vi.mock("@/components/artifacts/ArtifactDetailsDialog", () => ({
  ArtifactDetailsDialog: () => null,
}))
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }))
vi.mock("@capacitor/core", async (importOriginal) => {
  const original = await importOriginal<typeof import("@capacitor/core")>()
  return {
    ...original,
    Capacitor: { ...original.Capacitor, getPlatform: () => "android" },
  }
})
vi.mock("@capacitor/app", () => ({
  App: {
    addListener: async (_name: string, listener: () => void) => {
      mocks.back = listener
      return { remove: vi.fn() }
    },
  },
}))

const generated = {
  id: "image-1",
  agentId: "main",
  kgId: "app_1_owner",
  title: "Blue bird",
  path: "generated-images/blue-bird.png",
  artifactType: "image_generation",
  fileType: "png",
  contentType: "image/png",
  sourcePairID: "pair-7",
  revision: 1,
} as AgentArtifact

const openMenu = async (artifact: AgentArtifact) => {
  render(() => (
    <QueryClientProvider client={new QueryClient()}>
      <FileRowMenu artifact={artifact} onOpen={vi.fn()} />
    </QueryClientProvider>
  ))
  const trigger = screen.getByRole("button", { name: /file actions for/i })
  await fireEvent.pointerDown(trigger, { button: 0, pointerType: "mouse" })
  await fireEvent.click(trigger)
  await screen.findByRole("menuitem", { name: "Open" })
}

const openReport = async (artifact: AgentArtifact) => {
  await openMenu(artifact)
  await fireEvent.pointerUp(
    screen.getByRole("menuitem", { name: "Report image" }),
    { button: 0 }
  )
  return screen.findByRole("dialog", { name: "Report image" })
}

const submit = async (details = "") => {
  await fireEvent.click(screen.getByRole("button", { name: "Offensive" }))
  if (details)
    await fireEvent.input(screen.getByPlaceholderText("Optional details"), {
      target: { value: details },
    })
  await fireEvent.click(screen.getByRole("button", { name: "Submit report" }))
}

const identity =
  "Generated image: generated-images/blue-bird.png (artifact image-1, agent main)"
const httpError = (status: number) =>
  new DittoHTTPError(status, `HTTP ${status}`)

describe("reporting a generated image (DITTO-4430)", () => {
  beforeEach(() => {
    mocks.submitPairFeedback.mockReset()
    mocks.createFeedbackReport.mockReset()
    mocks.graph = { ready: true, kgID: "app_1_owner" }
    mocks.back = undefined
    vi.spyOn(console, "error").mockImplementation(() => {})
  })
  afterEach(() => {
    cleanup()
    // jsdom never finishes the row menu's exit animation, so the menu would
    // leave this shared root hidden for the next test.
    document.getElementById("v2-top-drawer-root")?.remove()
    vi.restoreAllMocks()
  })

  it("does not offer a report on an uploaded image", async () => {
    await openMenu({
      ...generated,
      artifactType: "attachment",
      messageRole: "input",
    })
    expect(
      screen.queryByRole("menuitem", { name: "Report image" })
    ).not.toBeInTheDocument()
  })

  it("stores the report on the chat turn that made the image", async () => {
    mocks.submitPairFeedback.mockResolvedValue({ ok: { success: true } })
    await openReport(generated)
    await submit("  too far  ")
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    )
    expect(mocks.submitPairFeedback).toHaveBeenCalledExactlyOnceWith({
      pairId: "pair-7",
      kgId: "app_1_owner",
      feedbackType: "dislike",
      comment: `[FLAG] Reason: offensive\nDetails: ${identity}\ntoo far`,
    })
    expect(mocks.createFeedbackReport).not.toHaveBeenCalled()
  })

  it.each([
    ["has no source turn", "", undefined],
    ["has a deleted source turn", "pair-7", 404],
  ])("files a feedback report when the image %s", async (_, pair, status) => {
    if (status)
      mocks.submitPairFeedback.mockResolvedValue({ err: httpError(status) })
    mocks.createFeedbackReport.mockResolvedValue({ ok: { id: "report-1" } })
    await openReport({ ...generated, sourcePairID: pair })
    await submit()
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    )
    expect(mocks.submitPairFeedback).toHaveBeenCalledTimes(pair ? 1 : 0)
    expect(mocks.createFeedbackReport).toHaveBeenCalledExactlyOnceWith(
      "user-1",
      expect.objectContaining({
        summary: `[FLAG] Reason: offensive\nDetails: ${identity}`,
        metadata: expect.objectContaining({
          artifactId: "image-1",
          kgId: "app_1_owner",
          reason: "offensive",
        }),
      })
    )
  })

  it("never guesses Personal Main while the open graph is unresolved", async () => {
    mocks.graph = { ready: false, kgID: "" }
    mocks.createFeedbackReport.mockResolvedValue({ ok: { id: "report-1" } })
    await openReport({ ...generated, kgId: undefined })
    await submit()

    await waitFor(() =>
      expect(mocks.createFeedbackReport).toHaveBeenCalledOnce()
    )
    expect(mocks.submitPairFeedback).not.toHaveBeenCalled()
  })

  it("keeps the dialog and its text when the server fails", async () => {
    mocks.submitPairFeedback.mockResolvedValue({ err: httpError(500) })
    await openReport(generated)
    await submit("too far")
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Failed to submit report"
    )
    expect(
      screen.getByRole("dialog", { name: "Report image" })
    ).toBeInTheDocument()
    expect(screen.getByPlaceholderText("Optional details")).toHaveValue(
      "too far"
    )
    expect(mocks.createFeedbackReport).not.toHaveBeenCalled()
  })

  it("closes on Android Back", async () => {
    await openReport(generated)
    await waitFor(() => expect(mocks.back).toBeTypeOf("function"))
    mocks.back!()
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    )
  })
})
