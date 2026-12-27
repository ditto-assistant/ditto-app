/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest"
import type { SpaceLayoutResponse } from "@/api/spaceCourse"
import { ConfirmationDialogProvider } from "@/hooks/useConfirmationDialog"
import { setCourseLibraryOpen } from "@/hooks/useSpaceCourse"
import CourseFilesGate from "./CourseFilesGate"

const mocks = vi.hoisted(() => ({
  response: null as unknown,
  deleteSpaceLayout: vi.fn(),
  notifyError: vi.fn(),
}))

vi.mock("@/api/spaceCourse", async (original) => ({
  ...(await original<typeof import("@/api/spaceCourse")>()),
  fetchSpaceLayout: async () => mocks.response,
  fetchCourseProgress: async () => ({ items: [] }),
  deleteSpaceLayout: mocks.deleteSpaceLayout,
}))
vi.mock("@/api/agentArtifacts", async (original) => ({
  ...(await original<typeof import("@/api/agentArtifacts")>()),
  listRecentArtifactsPage: async () => ({ items: [], hasMore: false }),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "owner" }) }),
}))
vi.mock("@/hooks/useActiveGraph", async (original) => ({
  ...(await original<typeof import("@/hooks/useActiveGraph")>()),
  useActiveGraphState: () => () => ({ ready: true, kgID: "app_crm_owner" }),
}))
vi.mock("@/components/files/FilesSurface", () => ({
  default: () => <div>Library files</div>,
}))
vi.mock("@/lib/errors", async (original) => ({
  ...(await original<typeof import("@/lib/errors")>()),
  notifyError: mocks.notifyError,
}))

function course(viewer: Partial<SpaceLayoutResponse["viewer"]> = {}) {
  return {
    enabled: true,
    layout: {
      template: "course",
      components: [
        { id: "welcome", type: "welcome", visibility: "all_members" },
      ],
      welcomeNote: "",
      instructorName: "",
      updatedAt: "",
    },
    space: {
      appId: "crm",
      kgId: "app_crm_owner",
      name: "crm",
      description: "",
      instructorName: "",
    },
    viewer: { role: "owner", canManage: true, archived: false, ...viewer },
    lessons: [],
    builder: null,
  } satisfies SpaceLayoutResponse
}

function mount() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(() => (
    <QueryClientProvider client={client}>
      <ConfirmationDialogProvider>
        <CourseFilesGate />
      </ConfirmationDialogProvider>
    </QueryClientProvider>
  ))
}

const turnOff = () => screen.findByRole("button", { name: "Turn off course" })
async function dialogButton(name: string) {
  const dialog = await screen.findByRole("dialog")
  return [...dialog.querySelectorAll("button")].find(
    (b) => (b.querySelector(".is-current") ?? b).textContent?.trim() === name
  )!
}

describe("turning a course back into a space", () => {
  // CourseHome is lazy: load it here so its first import is not timed.
  beforeAll(async () => void (await import("./CourseHome")))
  beforeEach(() => {
    vi.clearAllMocks()
    setCourseLibraryOpen(false)
    mocks.response = course()
    mocks.deleteSpaceLayout.mockImplementation(async () => {
      mocks.response = { ...course(), layout: null }
    })
  })
  afterEach(() => cleanup())

  it("returns to the Library after the manager confirms", async () => {
    mount()
    fireEvent.click(await turnOff())
    fireEvent.click(await dialogButton("Turn off course"))
    await screen.findByText("Library files")
    expect(mocks.deleteSpaceLayout).toHaveBeenCalledExactlyOnceWith("crm")
    // The way back in is offered again.
    await screen.findByRole("button", { name: "Use course home" })
  })

  it("changes nothing when the manager cancels", async () => {
    mount()
    fireEvent.click(await turnOff())
    fireEvent.click(await dialogButton("Cancel"))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(mocks.deleteSpaceLayout).not.toHaveBeenCalled()
    await turnOff()
  })

  it("keeps the course and reports the error when the request fails", async () => {
    mocks.deleteSpaceLayout.mockRejectedValue(new Error("offline"))
    mount()
    fireEvent.click(await turnOff())
    fireEvent.click(await dialogButton("Turn off course"))
    await waitFor(() => expect(mocks.notifyError).toHaveBeenCalledOnce())
    await turnOff()
    expect(screen.queryByText("Library files")).toBeNull()
  })

  it("also works while managing files", async () => {
    setCourseLibraryOpen(true)
    mount()
    await screen.findByText("Library files")
    fireEvent.click(await turnOff())
    fireEvent.click(await dialogButton("Turn off course"))
    await screen.findByRole("button", { name: "Use course home" })
    await screen.findByText("Library files")
  })

  it.each([
    ["members who cannot manage the space", { canManage: false }],
    ["archived spaces", { archived: true }],
  ])("is hidden for %s", async (_label, viewer) => {
    mocks.response = course(viewer)
    mount()
    await screen.findByRole("heading", { name: "crm" })
    expect(screen.queryByRole("button", { name: "Turn off course" })).toBeNull()
  })
})
