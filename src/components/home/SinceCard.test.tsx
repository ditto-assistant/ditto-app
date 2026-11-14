import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { HomeSinceDigestSchema } from "@/api/homeSince"
import SinceCard from "./SinceCard"
import { bulletSources, groupBullets, shortAge, sinceLabel } from "./sinceModel"

const mocks = vi.hoisted(() => ({
  digest: undefined as unknown,
  flag: true,
  openThread: vi.fn(),
  viewMemory: vi.fn(),
  requestAgentTask: vi.fn(),
  markSeen: vi.fn(async () => undefined),
  invalidate: vi.fn(async () => undefined),
}))
vi.mock("@tanstack/solid-query", () => ({
  useQueryClient: () => ({ invalidateQueries: mocks.invalidate }),
}))
vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: () => ({
    get data() {
      return mocks.digest
    },
    isPending: false,
    isError: false,
  }),
}))
vi.mock("@/lib/queryData", () => ({
  queryData: (q: { data: unknown }) => q.data,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({ ready: true, kgID: "" }),
}))
vi.mock("@/hooks/useFeatures", () => ({
  useFeature: () => () => mocks.flag,
}))
vi.mock("@/hooks/useMemoryViewer", () => ({
  useMemoryViewer: () => ({ viewMemory: mocks.viewMemory }),
}))
vi.mock("@/hooks/useAgentTaskNavigation", () => ({
  requestAgentTask: mocks.requestAgentTask,
}))
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({ openThread: mocks.openThread }),
}))
vi.mock("@/api/homeSince", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/homeSince")>()),
  markHomeSinceSeen: mocks.markSeen,
}))
vi.mock("@/lib/errors", () => ({ notifyError: vi.fn() }))

const now = new Date("2026-11-13T15:00:00")
const digest = () =>
  HomeSinceDigestSchema.parse({
    since: new Date("2026-11-11T18:40:00").toISOString(),
    until: now.toISOString(),
    generatedAt: now.toISOString(),
    headline: "The launch review moved, and one task is waiting on you.",
    bullets: [
      {
        group: "done",
        text: "Release notes are drafted.",
        sources: ["t2"],
      },
      {
        group: "waiting",
        text: "Approve the installation task.",
        sources: ["t1", "gone"],
      },
      {
        group: "decided",
        text: "The review moved to 3pm.",
        sources: ["c1"],
      },
      { group: "new", text: "Interview notes saved.", sources: ["m1"] },
    ],
    openDecisions: [{ text: "Keep the take-home optional?", sources: ["m1"] }],
    nextSteps: [{ text: "Reply to Elena.", sources: ["c1"] }],
    items: [
      {
        id: "c1",
        kind: "chat",
        ref: "external:telegram-sim-1",
        title: "Aurora Launch Crew",
        who: "Leo Park",
        provider: "telegram",
        at: new Date(now.getTime() - 2 * 3_600_000).toISOString(),
      },
      {
        id: "t1",
        kind: "task",
        ref: "job-1",
        title: "Record the installation",
        status: "awaiting_approval",
        at: now.toISOString(),
      },
      {
        id: "t2",
        kind: "task",
        ref: "job-2",
        title: "Draft release notes",
        status: "completed",
        at: now.toISOString(),
      },
      {
        id: "m1",
        kind: "memory",
        ref: "pair-1",
        title: "Interview loop",
        at: now.toISOString(),
      },
    ],
    counts: { memories: 1, chats: 1, tasks: 2 },
    summarized: true,
    cached: false,
  })

describe("since model", () => {
  it("words the window the way a person says it", () => {
    expect(sinceLabel("2026-11-13T09:12:00", now, "en-US")).toEqual({
      kind: "today",
      text: "9:12 AM",
    })
    expect(sinceLabel("2026-11-12T18:40:00", now, "en-US").kind).toBe(
      "yesterday"
    )
    expect(sinceLabel("2026-11-10T18:40:00", now, "en-US")).toEqual({
      kind: "weekday",
      text: "Tuesday 6:40 PM",
    })
    expect(sinceLabel("2026-10-01T18:40:00", now, "en-US").kind).toBe("date")
  })

  it("ages chips compactly", () => {
    const at = (ms: number) => new Date(now.getTime() - ms).toISOString()
    expect(shortAge(at(10_000), now)).toBe("now")
    expect(shortAge(at(12 * 60_000), now)).toBe("12m")
    expect(shortAge(at(3 * 3_600_000), now)).toBe("3h")
    expect(shortAge(at(50 * 3_600_000), now)).toBe("2d")
  })

  it("orders groups waiting first and resolves only carried sources", () => {
    const d = digest()
    expect(groupBullets(d.bullets).map((g) => g.group)).toEqual([
      "waiting",
      "decided",
      "new",
      "done",
    ])
    expect(bulletSources(d.bullets[1], d).map((i) => i.id)).toEqual(["t1"])
  })
})

describe("SinceCard", () => {
  beforeEach(() => {
    mocks.digest = digest()
    mocks.flag = true
    vi.clearAllMocks()
  })
  afterEach(cleanup)

  it("renders nothing while the flag is off", () => {
    mocks.flag = false
    const { container } = render(() => <SinceCard />)
    expect(container.querySelector("[data-since-card]")).toBeNull()
  })

  it("shows grouped, cited lines with explicit decisions and next steps", () => {
    render(() => <SinceCard />)
    expect(screen.getByText("Waiting on you")).toBeTruthy()
    expect(screen.getByText("Done by your agents")).toBeTruthy()
    expect(screen.getByText("Open decisions")).toBeTruthy()
    expect(screen.getByText("Next steps")).toBeTruthy()
    expect(
      screen.getByText(
        "The launch review moved, and one task is waiting on you."
      )
    ).toBeTruthy()
    const lines = document.querySelectorAll("[data-since-line]")
    expect(lines.length).toBe(6)
    for (const line of lines)
      expect(
        line.querySelectorAll("[data-since-source]").length
      ).toBeGreaterThan(0)
  })

  it("opens the exact source behind each chip", () => {
    render(() => <SinceCard />)
    const chips = (kind: string) =>
      document.querySelectorAll<HTMLButtonElement>(
        `[data-since-source="${kind}"]`
      )
    fireEvent.click(chips("chat")[0])
    expect(mocks.openThread).toHaveBeenCalledWith("external:telegram-sim-1")
    fireEvent.click(chips("memory")[0])
    expect(mocks.viewMemory).toHaveBeenCalledWith("pair-1")
    fireEvent.click(chips("task")[0])
    expect(mocks.requestAgentTask).toHaveBeenCalledWith({
      jobId: "job-1",
      userId: "u1",
      kgID: "",
    })
  })

  it("folds to one line on mark caught up and records the digest's end", async () => {
    render(() => <SinceCard />)
    fireEvent.click(screen.getByText("Mark caught up"))
    flush()
    const card = document.querySelector("[data-since-card]")!
    expect(card.getAttribute("data-since-state")).toBe("caught-up")
    expect(screen.getByText("All caught up.")).toBeTruthy()
    await Promise.resolve()
    expect(mocks.markSeen).toHaveBeenCalledWith(
      undefined,
      (mocks.digest as { until: string }).until
    )
    fireEvent.click(screen.getByText("Show again"))
    flush()
    expect(card.getAttribute("data-since-state")).toBe("open")
  })
})
