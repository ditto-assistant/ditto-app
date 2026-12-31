import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { AgentArtifact } from "@/api/agentArtifacts"
import { ArtifactBody } from "./ArtifactsModal"

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({ sessions: () => [], sidebarAgents: () => [] }),
}))

vi.mock("@/hooks/useFeatures", () => ({ useFeature: () => () => false }))

vi.mock("@/hooks/useImageViewerHandler", () => ({
  useImageViewerHandler: () => ({ handleImageClick: vi.fn() }),
}))

vi.mock("@/hooks/useActiveGraph", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useActiveGraph")>()),
  useActiveGraphKgID: () => () => "",
}))

afterEach(cleanup)

const csvArtifact = {
  id: "csv-1",
  path: "sheets/amounts.csv",
  title: "amounts.csv",
  contentType: "text/csv",
  fileType: "csv",
} as AgentArtifact

const tsvArtifact = {
  id: "tsv-1",
  path: "sheets/amounts.tsv.md",
  title: "amounts.tsv",
  artifactType: "markdown",
  contentType: "text/markdown",
  fileType: "markdown",
} as AgentArtifact

const renderCsv = (initial: string, artifact = csvArtifact) => {
  const [content, setContent] = createSignal(initial)
  const onSave = vi.fn()
  render(() => (
    <ArtifactBody
      artifact={artifact}
      readLoading={false}
      readError={null}
      viewMode="preview"
      content={content()}
      setContent={setContent}
      onSave={onSave}
      canEdit
      editorRestoreToken={0}
      imageHydrationToken={0}
      editorFocusToken={0}
      twoPane={false}
    />
  ))
  return { content, onSave }
}

describe("CSV table editing", () => {
  it.each([
    [
      "semicolons",
      "name;amount;date\nAnna;1,5;2026-12-31",
      "2,5",
      "name;amount;date\nAnna;2,5;2026-12-31",
    ],
    ["tabs", "name\tamount\nAnna\t1,5", "2,5", "name\tamount\nAnna\t2,5"],
    [
      "commas",
      'name,amount\n"Smith, Jane",1',
      "2,5",
      'name,amount\n"Smith, Jane","2,5"',
    ],
  ])("saves a file with %s as it came", async (_, before, typed, after) => {
    const { content, onSave } = renderCsv(before)

    fireEvent.change(screen.getByLabelText("Row 1, column 2"), {
      target: { value: typed },
    })
    fireEvent.click(await screen.findByRole("button", { name: "Save" }))

    await waitFor(() => expect(onSave).toHaveBeenCalledOnce())
    expect(content()).toBe(after)
  })

  it("splits a .tsv file on tabs only and saves its tabs and quotes", async () => {
    const { content, onSave } = renderCsv(
      'Smith, Jane\t1\nDoe, Al\t"a\tb"',
      tsvArtifact
    )

    fireEvent.change(screen.getByLabelText("Row 0, column 2"), {
      target: { value: "2" },
    })
    fireEvent.click(await screen.findByRole("button", { name: "Save" }))

    await waitFor(() => expect(onSave).toHaveBeenCalledOnce())
    expect(content()).toBe('Smith, Jane\t2\nDoe, Al\t"a\tb"')
  })
})
