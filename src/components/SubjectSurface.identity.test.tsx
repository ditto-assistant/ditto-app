import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { flush, Show } from "solid-js"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { Subject } from "@/types/common"
import { SubjectBrowser, SubjectDirectory } from "./SubjectSurface"
import {
  activeSubjectData,
  mainSurface,
  requestFiles,
  setActiveSubject,
  setSubjectsFilter,
  subjectsFilter,
} from "@/hooks/useHomeScreen"

vi.mock("@/hooks/useTopSubjects", () => ({
  useTopSubjects: () => ({
    subjects: () => [subject("Library subject", 2)],
    error: () => null,
    isPending: () => false,
    hasNextPage: () => false,
    isFetchingNextPage: () => false,
  }),
}))
const ingestion = vi.hoisted(() => ({
  pending: false,
  pendingId: "pending-subject",
}))
vi.mock("@/hooks/useAtlasStatus", () => ({
  useAtlasStatus: () => ({
    status: () =>
      ingestion.pending
        ? {
            pendingSubjects: [
              { id: ingestion.pendingId, title: "Pending subject" },
            ],
          }
        : null,
    pendingCount: () => (ingestion.pending ? 1 : 0),
    isLoading: () => false,
  }),
}))

afterEach(cleanup)

const subject = (name: string, pairCount: number): Subject => ({
  id: "subject-1",
  subjectText: name,
  description: `description-${pairCount}`,
  pairCount,
})

describe("Library subject navigation", () => {
  it("opens the full subject from the file tray", async () => {
    requestFiles()
    flush()
    setActiveSubject(null)
    flush()
    render(() => <SubjectDirectory fileTray />)
    await fireEvent.click(
      screen.getByRole("button", {
        name: "View memory subject: Library subject",
      })
    )
    flush()
    expect(mainSurface()).toBe("memories")
    flush()
    expect(activeSubjectData()?.id).toBe("subject-1")
  })

  it.each(["pending-subject", "subject-1"])(
    "keeps ingesting subject %s on the Library surface",
    async (pendingId) => {
      requestFiles()
      flush()
      setActiveSubject(null)
      flush()
      ingestion.pending = true
      ingestion.pendingId = pendingId
      setSubjectsFilter("ingesting")
      flush()
      render(() => <SubjectDirectory fileTray />)
      await fireEvent.click(
        screen.getByRole("button", {
          name:
            pendingId === "subject-1"
              ? "View memory subject: Library subject"
              : "View memory subject: Pending subject",
        })
      )
      flush()
      expect(mainSurface()).toBe("files")
      flush()
      expect(activeSubjectData()?.id).toBe(pendingId)
      ingestion.pending = false
      setSubjectsFilter("all")
      flush()
    }
  )

  it("returns from the ingesting view to the full subject list", async () => {
    setActiveSubject(null)
    ingestion.pending = true
    ingestion.pendingId = "pending-subject"
    setSubjectsFilter("ingesting")
    flush()
    render(() => <SubjectDirectory />)
    expect(
      screen.getByRole("button", {
        name: "View memory subject: Pending subject",
      })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", {
        name: "View memory subject: Library subject",
      })
    ).toBeNull()

    await fireEvent.click(
      screen.getByRole("button", { name: "Show all subjects" })
    )
    flush()

    expect(subjectsFilter()).toBe("all")
    expect(
      screen.getByRole("button", {
        name: "View memory subject: Library subject",
      })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Show all subjects" })
    ).toBeNull()
    ingestion.pending = false
  })

  it("keeps embedded sidebar selection on its current surface", async () => {
    requestFiles()
    flush()
    setActiveSubject(null)
    flush()
    render(() => <SubjectDirectory />)
    await fireEvent.click(
      screen.getByRole("button", {
        name: "View memory subject: Library subject",
      })
    )
    flush()
    expect(mainSurface()).toBe("files")
    flush()
    expect(activeSubjectData()?.id).toBe("subject-1")
  })
})

const browserHost = vi.hoisted(() => ({ desktop: true }))
vi.mock("@/hooks/useMediaQuery", () => ({
  useMediaQuery: () => () => browserHost.desktop,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => undefined }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
}))
vi.mock("@/hooks/useAccessibleKnowledgeGraphs", () => ({
  useSelectedKgWritable: () => () => false,
}))
vi.mock("@/hooks/useMemoryViewer", () => ({
  useMemoryViewer: () => ({ viewMemory: vi.fn(), isLoading: () => false }),
}))
vi.mock("@/hooks/useArtifactViewer", () => ({
  useArtifactViewer: () => ({ viewArtifact: vi.fn() }),
}))
// No hidden or locked subjects: the privacy bar renders nothing.
vi.mock("@/hooks/useSubjectPrivacy", () => ({
  useSubjectPrivacy: () => ({
    state: () => undefined,
    lockedCount: () => 0,
    hiddenCount: () => 0,
    hasUnlockMethod: () => false,
    acceptGrant: vi.fn(),
    lockNow: vi.fn(),
    refresh: vi.fn(),
  }),
}))
it.each([true, false])(
  "returns the selected full subject to the graph directory on V2 desktop=%s",
  async (desktop) => {
    browserHost.desktop = desktop
    setActiveSubject({ id: "selected", name: "Selected subject" })
    flush()
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    const view = render(() => (
      <QueryClientProvider client={client}>
        <Show when={activeSubjectData()} fallback={<h1>Knowledge graphs</h1>}>
          <SubjectBrowser onBack={() => setActiveSubject(null)} />
        </Show>
      </QueryClientProvider>
    ))
    const back = screen.getByRole("button", { name: "All memories" })
    back.focus()
    flush()
    expect(back).toHaveFocus()
    await fireEvent.click(back)
    flush()
    expect(activeSubjectData()).toBeNull()
    flush()
    expect(
      screen.getByRole("heading", { name: "Knowledge graphs" })
    ).toBeInTheDocument()
    flush()
    expect(screen.queryByText("Selected subject")).toBeNull()
    view.unmount()
    client.clear()
  }
)
