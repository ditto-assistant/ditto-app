import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal, flush, Show } from "solid-js"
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

const edits = vi.hoisted(() => ({
  save: vi.fn(),
  cache: vi.fn(),
  writable: false,
  graph: "",
}))
vi.mock("@/api/kg", () => ({ patchSubject: edits.save }))
vi.mock("@/hooks/useTopSubjects", () => ({
  useTopSubjects: () => ({
    updateSubjectInCache: edits.cache,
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

vi.mock("@/components/MarkdownRenderer", () => ({
  default: (props: { children: string }) => <p>{props.children}</p>,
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
    "opens ingesting subject %s from the Library surface",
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
      expect(mainSurface()).toBe("memories")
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
  useActiveGraphKgID: () => () => edits.graph,
}))
vi.mock("@/hooks/useAccessibleKnowledgeGraphs", () => ({
  useSelectedKgWritable: () => () => edits.writable,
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

// Subjects still waiting on backend refinement can carry thousands of
// characters of raw " | "-joined notes (DITTO-3724). The detail clamps them
// behind Show more, and a newly selected subject starts clamped again.
it("shows the first note while a subject still has pending context", () => {
  browserHost.desktop = true
  setActiveSubject({
    id: "pending",
    name: "Omar",
    description:
      "Person who made an unidentifiable confirmation in French | Omar: Person involved in a brief conversational check-in",
  })
  flush()
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(() => (
    <QueryClientProvider client={client}>
      <Show when={activeSubjectData()}>
        <SubjectBrowser onBack={() => setActiveSubject(null)} />
      </Show>
    </QueryClientProvider>
  ))
  const body = screen.getByTestId("subject-description")
  expect(body).toHaveTextContent(
    "Person who made an unidentifiable confirmation in French"
  )
  expect(body.textContent).not.toContain(" | ")
  expect(body.textContent).not.toContain("Omar:")
})

it("clamps a long subject description behind Show more", async () => {
  browserHost.desktop = true
  const raw = Array.from(
    { length: 40 },
    (_, i) => `Ditto app: web app checked for sign-in status ${i}`
  ).join(". ")
  setActiveSubject({ id: "long-a", name: "Long subject", description: raw })
  flush()
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const view = render(() => (
    <QueryClientProvider client={client}>
      <Show when={activeSubjectData()}>
        <SubjectBrowser onBack={() => setActiveSubject(null)} />
      </Show>
    </QueryClientProvider>
  ))
  const body = screen.getByTestId("subject-description")
  expect(body).toHaveClass("line-clamp-6")
  const toggle = screen.getByRole("button", { name: "Show more" })
  expect(toggle).toHaveAttribute("aria-expanded", "false")
  expect(toggle).toHaveAttribute("aria-controls", body.id)

  await fireEvent.click(toggle)
  flush()
  expect(screen.getByTestId("subject-description")).not.toHaveClass(
    "line-clamp-6"
  )
  expect(screen.getByRole("button", { name: "Show less" })).toHaveAttribute(
    "aria-expanded",
    "true"
  )

  setActiveSubject({ id: "long-b", name: "Other subject", description: raw })
  flush()
  expect(screen.getByTestId("subject-description")).toHaveClass("line-clamp-6")

  setActiveSubject({
    id: "short",
    name: "Short subject",
    description: "Brief.",
  })
  flush()
  expect(screen.getByTestId("subject-description")).not.toHaveClass(
    "line-clamp-6"
  )
  expect(screen.queryByRole("button", { name: "Show more" })).toBeNull()
  view.unmount()
  client.clear()
  setActiveSubject(null)
  flush()
})

// QA-35: opening a subject from the Library tray swaps the tray for the
// subject browser in place. Keyboard focus moves to the opened subject's row
// in the new list (desktop) or to its heading (mobile), not to <body>.
const nextFrame = () =>
  new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))

it.each([true, false])(
  "keeps keyboard focus on the subject opened from the Library tray (desktop=%s)",
  async (desktop) => {
    browserHost.desktop = desktop
    requestFiles()
    flush()
    setActiveSubject(null)
    flush()
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    // Stands in for the Loading boundary / settled query that replaces the
    // browser after it first mounted (QA-35 re-check on prod).
    const [browserMounted, setBrowserMounted] = createSignal(true)
    const view = render(() => (
      <QueryClientProvider client={client}>
        <Show
          when={mainSurface() === "memories"}
          fallback={<SubjectDirectory fileTray />}
        >
          <Show when={browserMounted()}>
            <SubjectBrowser onBack={() => setActiveSubject(null)} />
          </Show>
        </Show>
      </QueryClientProvider>
    ))
    const trayRow = screen.getByRole("button", {
      name: "View memory subject: Library subject",
    })
    trayRow.focus()
    await fireEvent.click(trayRow)
    flush()
    expect(mainSurface()).toBe("memories")
    expect(trayRow.isConnected).toBe(false)
    await nextFrame()
    await nextFrame()
    const expectSubjectFocused = () => {
      const focused = document.activeElement as HTMLElement
      if (desktop) {
        expect(focused).toHaveAttribute("data-subject-id", "subject-1")
        expect(focused).toHaveAttribute("aria-current", "page")
        expect(focused.closest(".subject-browser")).not.toBeNull()
      } else {
        expect(focused).toHaveRole("heading")
        expect(focused).toHaveTextContent("Library subject")
      }
    }
    expectSubjectFocused()

    // The browser is replaced once more after focus landed: focus returns to
    // the opened subject instead of staying on <body>.
    setBrowserMounted(false)
    flush()
    expect(document.activeElement).toBe(document.body)
    setBrowserMounted(true)
    flush()
    await nextFrame()
    expectSubjectFocused()

    // Once the person acts, a later remount leaves focus where it falls.
    await fireEvent.keyDown(document.activeElement!, { key: "Tab" })
    setBrowserMounted(false)
    flush()
    setBrowserMounted(true)
    flush()
    await nextFrame()
    await nextFrame()
    expect(document.activeElement).toBe(document.body)
    view.unmount()
    client.clear()
    setActiveSubject(null)
    flush()
  }
)

it("describes each subject row with its visible count and description", () => {
  setActiveSubject(null)
  flush()
  render(() => <SubjectDirectory />)
  const row = screen.getByRole("button", {
    name: "View memory subject: Library subject",
  })
  expect(row).toHaveAccessibleDescription("2 memories · description-2")
})

describe("subject edit ownership", () => {
  afterEach(() => {
    edits.writable = false
    edits.graph = ""
    edits.save.mockReset()
    edits.cache.mockReset()
    setActiveSubject(null)
    flush()
  })

  const start = async (description = "Original") => {
    browserHost.desktop = true
    edits.writable = true
    setActiveSubject({ id: "a", name: "Alpha", description })
    flush()
    render(() => (
      <QueryClientProvider client={new QueryClient()}>
        <SubjectBrowser onBack={() => setActiveSubject(null)} />
      </QueryClientProvider>
    ))
    await fireEvent.click(screen.getByLabelText("Edit subject name"))
    await fireEvent.input(screen.getByLabelText("Subject name"), {
      target: { value: "Edited" },
    })
    flush()
  }
  const saved = {
    ok: {
      subject: { id: "a", subjectText: "Edited", description: "Original" },
    },
  }

  it.each([
    { field: "name", key: "Enter" },
    { field: "name", key: "Escape" },
    { field: "description", key: "Enter" },
    { field: "description", key: "Escape" },
  ])("leaves $key to the IME in the subject $field", async ({ field, key }) => {
    await start()
    if (field === "description") {
      await fireEvent.click(screen.getByLabelText("Edit description"))
      await fireEvent.input(screen.getByLabelText("Subject description"), {
        target: { value: "Edited" },
      })
    }
    const label = `Subject ${field}`
    const input = screen.getByLabelText(label)
    const shortcut = {
      key,
      ctrlKey: field === "description" && key === "Enter",
    }
    edits.save.mockResolvedValue(saved)
    for (const ime of [{ isComposing: true }, { keyCode: 229 }]) {
      await fireEvent.keyDown(input, { ...shortcut, ...ime })
      flush()
      expect(edits.save).not.toHaveBeenCalled()
      expect(screen.getByLabelText(label)).toHaveValue("Edited")
    }

    await fireEvent.keyDown(input, shortcut)
    flush()
    expect(edits.save).toHaveBeenCalledTimes(key === "Enter" ? 1 : 0)
    expect(screen.queryByLabelText(label)).toBeNull()
  })

  it("waits for a fresh Enter before saving the subject name", async () => {
    await start()
    edits.save.mockResolvedValue(saved)
    const input = screen.getByLabelText("Subject name")
    await fireEvent.keyDown(input, { key: "Enter", repeat: true })
    flush()
    expect(edits.save).not.toHaveBeenCalled()
    expect(input).toHaveValue("Edited")
    await fireEvent.keyDown(input, { key: "Enter" })
    flush()
    expect(edits.save).toHaveBeenCalledOnce()
  })

  it.each([
    ["name", "Edit subject name", "Escape"],
    ["name", "Edit subject name", "Cancel editing"],
    ["description", "Edit description", "Escape"],
    ["description", "Add a description…", "Cancel"],
  ])(
    "returns focus after cancelling %s via %s / %s",
    async (field, label, action) => {
      await start(label.startsWith("Add") ? "" : "Original")
      const trigger = () => screen.getByRole("button", { name: label })
      if (field === "description") await fireEvent.click(trigger())
      const input = screen.getByLabelText(`Subject ${field}`)
      input.focus()
      if (action === "Escape") {
        await fireEvent.keyDown(input, { key: "Escape" })
      } else {
        const cancel = screen.getByRole("button", { name: action })
        cancel.focus()
        await fireEvent.click(cancel)
      }
      flush()
      await vi.waitFor(() => expect(trigger()).toHaveFocus(), { timeout: 300 })
      expect(
        await fireEvent.keyDown(trigger(), { key: "Enter", repeat: true })
      ).toBe(false)
      expect(await fireEvent.keyDown(trigger(), { key: "Enter" })).toBe(true)
      expect(edits.save).not.toHaveBeenCalled()
    }
  )

  it.each(["name", "description"])(
    "returns focus after saving the subject %s",
    async (field) => {
      await start()
      const description = field === "description"
      const label = description ? "Edit description" : "Edit subject name"
      if (description) await fireEvent.click(screen.getByLabelText(label))
      const input = screen.getByLabelText(`Subject ${field}`)
      input.focus()
      edits.save.mockResolvedValueOnce(saved)
      await fireEvent.keyDown(input, { key: "Enter", ctrlKey: description })
      flush()
      expect(edits.save).toHaveBeenCalledOnce()
      await vi.waitFor(
        () => expect(screen.getByLabelText(label)).toHaveFocus(),
        {
          timeout: 300,
        }
      )
    }
  )

  it("keeps focus moved elsewhere while saving a subject", async () => {
    await start()
    await new Promise(requestAnimationFrame)
    const reply = Promise.withResolvers<typeof saved>()
    edits.save.mockReturnValueOnce(reply.promise)
    await fireEvent.click(screen.getByLabelText("Save name"))
    const other = screen.getByLabelText("Edit description")
    other.focus()
    reply.resolve(saved)
    await reply.promise
    flush()
    await new Promise(requestAnimationFrame)
    expect(other).toHaveFocus()
  })

  it("drops the previous editor when selecting another subject", async () => {
    await start()
    await fireEvent.click(
      screen.getByLabelText("View memory subject: Library subject")
    )
    flush()
    expect(screen.queryByLabelText("Subject name")).toBeNull()
    expect(
      screen.getByRole("heading", { name: "Library subject" })
    ).toBeVisible()
  })

  it.each(["switch", "back", "graph"])(
    "ignores a late save after %s",
    async (step) => {
      await start()
      const reply = Promise.withResolvers<typeof saved>()
      edits.save.mockReturnValueOnce(reply.promise)
      await fireEvent.click(screen.getByLabelText("Save name"))
      expect(edits.save).toHaveBeenCalledOnce()
      if (step === "switch") setActiveSubject({ id: "b", name: "Beta" })
      if (step === "back")
        await fireEvent.click(screen.getByText("All memories"))
      if (step === "graph") edits.graph = "other"
      flush()
      const selected = activeSubjectData()
      reply.resolve(saved)
      await reply.promise
      flush()
      expect(activeSubjectData()).toEqual(selected)
      if (step === "graph") expect(edits.cache).not.toHaveBeenCalled()
    }
  )

  it("keeps failed edits for retry and leaves the other draft alone", async () => {
    await start()
    await fireEvent.click(screen.getByLabelText("Edit description"))
    await fireEvent.input(screen.getByLabelText("Subject description"), {
      target: { value: "Draft" },
    })
    edits.save
      .mockResolvedValueOnce({ err: new Error("offline") })
      .mockResolvedValueOnce(saved)
    await fireEvent.click(screen.getByLabelText("Save name"))
    flush()
    expect(screen.getByLabelText("Subject name")).toHaveValue("Edited")
    await fireEvent.click(screen.getByLabelText("Save name"))
    flush()
    expect(screen.getByRole("heading", { name: "Edited" })).toBeVisible()
    expect(screen.getByLabelText("Subject description")).toHaveValue("Draft")
  })
})
