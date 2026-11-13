import type { User } from "firebase/auth"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { HomeDataRequest, HomeDataset } from "@/lib/homeDataRequests"
import type { HomePanelsResult } from "@/lib/homePanels"
import { requestHomePanels } from "./homePanels"

const mocks = vi.hoisted(() => ({
  infer: vi.fn(),
  data: vi.fn(),
  accounts: vi.fn(),
  search: vi.fn(),
}))
vi.mock("@/api/homeMemorySearch", () => ({ searchHomeMemories: mocks.search }))
vi.mock("@/api/documentAssistant", () => ({
  requestDocumentAssistant: mocks.infer,
}))
vi.mock("@/api/homeData", () => ({
  requestHomeData: mocks.data,
  getHomeCalendarAccounts: mocks.accounts,
}))
vi.mock("@/firebaseConfig", () => ({ getAPIBaseURL: () => "https://api.test" }))
const source = {
  id: "photo-1",
  title: "Sample",
  excerpt: "An image",
  kind: "image" as const,
}
const base = () => ({
  user: { uid: "user-a" } as User,
  graphId: "",
  timezone: "UTC",
  sources: [source],
  previousPlan: null,
  messages: [],
  signal: new AbortController().signal,
})
const planning = (kind: "calendar" | "memory_stats" = "calendar") =>
  JSON.stringify({
    version: 1,
    focus: "data",
    message: "",
    reads: [
      kind === "calendar"
        ? {
            id: "calendar",
            kind,
            range: { preset: "next_365_days" },
            q: "laser",
          }
        : {
            id: "memory",
            kind,
            range: { preset: "last_30_days" },
            bucket: "day",
          },
    ],
  })
function dataset(request: HomeDataRequest): HomeDataset {
  return {
    id: "dataset:trusted",
    requestId: request.id,
    request,
    scopeKey: "scope",
    fetchedAt: new Date().toISOString(),
    from: request.from,
    to: request.to,
    timezone: request.timezone,
    kind: "calendar",
    status: "ready",
    scope: "personal_account",
    accountId: "owned",
    accountLabel: "Owned account",
    calendarLabel: "Primary",
    calendarId: "owned@example.test",
    events: [],
    complete: true,
    truncated: false,
  }
}
const dataPlan = {
  message: "Your matching appointments.",
  filter: null,
  panels: [
    {
      id: "calendar",
      title: "Appointments",
      layout: "timeline",
      sourceIds: ["dataset:trusted"],
    },
  ],
}
beforeEach(() => {
  vi.resetAllMocks()
  mocks.infer.mockImplementation(async ({ systemPrompt, prompt }) => {
    if (systemPrompt.includes("GROUNDING REVIEW:"))
      return JSON.stringify(JSON.parse(prompt).draft)
    throw new Error("Unexpected model call")
  })
  mocks.accounts.mockResolvedValue([])
  mocks.data.mockImplementation(async ({ request }) => dataset(request))
})

describe("two-stage Home planner", () => {
  it("repairs presentation IDs without repeating reads or accepting invented data", async () => {
    mocks.infer
      .mockResolvedValueOnce(planning())
      .mockResolvedValueOnce(
        JSON.stringify({
          ...dataPlan,
          panels: [{ ...dataPlan.panels[0], id: "calendar with spaces" }],
        })
      )
      .mockResolvedValueOnce(JSON.stringify(dataPlan))
    const result = await requestHomePanels({
      ...base(),
      instruction: "Show my calendar",
    })
    expect(result.panels[0].id).toBe("calendar")
    expect(mocks.infer).toHaveBeenCalledTimes(3)
    expect(mocks.data).toHaveBeenCalledTimes(1)
  })
  it.each(["calendar", "memory_stats"] as const)(
    "keeps trusted %s data visible after two invalid presentation replies",
    async (kind) => {
      mocks.data.mockImplementation(async ({ request }) =>
        kind === "calendar"
          ? dataset(request)
          : {
              id: "dataset:trusted",
              requestId: request.id,
              request,
              kind: "memory_stats",
              status: "ready",
              scope: "graph",
              scopeKey: "scope",
              graphId: "",
              fetchedAt: new Date().toISOString(),
              from: request.from,
              to: request.to,
              timezone: request.timezone,
              bucket: "day",
              measure: "recorded_memory_pairs",
              total: 0,
              buckets: [],
              complete: true,
            }
      )
      const invalid = JSON.stringify({
        ...dataPlan,
        filter: { sourceIds: ["invented-source"] },
      })
      mocks.infer
        .mockResolvedValueOnce(planning(kind))
        .mockResolvedValueOnce(invalid)
        .mockResolvedValueOnce(invalid)
      const result = await requestHomePanels({
        ...base(),
        instruction:
          kind === "calendar"
            ? "Show my calendar"
            : "Show my memory activity and statistics",
      })
      expect(result.filter).toBeNull()
      expect(result.panels.map((panel) => panel.layout)).toEqual(
        kind === "calendar" ? ["calendar"] : ["line", "stats"]
      )
      expect(
        result.panels.every(
          (panel) =>
            panel.sourceIds.length === 1 &&
            panel.sourceIds[0] === "dataset:trusted"
        )
      ).toBe(true)
      expect(mocks.data).toHaveBeenCalledTimes(1)
      expect(mocks.infer).toHaveBeenCalledTimes(3)
    }
  )
  it.each(["line", "stats", "capped", "capped-stats"])(
    "retains projection chart and totals for a %s presentation",
    async (mode) => {
      mocks.data.mockImplementation(async ({ request }) =>
        request.kind === "calendar"
          ? { ...dataset(request), id: "dataset:calendar" }
          : {
              id: "dataset:trusted",
              requestId: request.id,
              request,
              kind: "memory_stats",
              status: "ready",
              scope: "graph",
              scopeKey: "scope",
              graphId: "",
              fetchedAt: new Date().toISOString(),
              from: request.from,
              to: request.to,
              timezone: request.timezone,
              bucket: "day",
              measure: "recorded_memory_pairs",
              total: 3,
              buckets: [{ key: "2026-11-06", count: 3 }],
              complete: true,
              projection: {
                method: "trailing_mean_7_days",
                basisLabel: "Sample baseline",
                windowDays: 7,
                horizonDays: 1,
                points: [{ key: "2026-12-01", count: 3 }],
              },
            }
      )
      const readPlan = JSON.parse(planning("memory_stats"))
      if (mode.startsWith("capped"))
        readPlan.reads.unshift(JSON.parse(planning()).reads[0])
      mocks.infer
        .mockResolvedValueOnce(JSON.stringify(readPlan))
        .mockResolvedValueOnce(
          JSON.stringify({
            message: "Projection",
            filter: null,
            panels: mode.startsWith("capped")
              ? [
                  ...(mode === "capped-stats"
                    ? [
                        {
                          id: "existing-stats",
                          title: "Existing stats",
                          layout: "stats",
                          sourceIds: ["dataset:trusted"],
                        },
                      ]
                    : []),
                  ...Array.from({ length: 5 }, (_, index) => ({
                    id: `calendar-${index}`,
                    title: "Calendar",
                    layout: "calendar",
                    sourceIds: ["dataset:calendar"],
                  })),
                ]
              : [
                  {
                    id: "data-0-stats",
                    title: "Chart",
                    layout: mode,
                    sourceIds: ["dataset:trusted"],
                  },
                ],
          })
        )
      const result = await requestHomePanels({
        ...base(),
        instruction:
          "Project next month's memory activity with an estimated total",
      })
      expect(
        result.panels
          .filter((panel) => panel.sourceIds[0] === "dataset:trusted")
          .map((panel) => panel.layout)
          .sort()
      ).toEqual(["line", "stats"])
      expect(result.panels.length).toBeLessThanOrEqual(6)
      expect(new Set(result.panels.map((panel) => panel.id)).size).toBe(
        result.panels.length
      )
      if (mode.startsWith("capped"))
        expect(
          result.panels.some(
            (panel) => panel.sourceIds[0] === "dataset:calendar"
          )
        ).toBe(true)
      if (mode === "capped-stats") {
        expect(
          result.panels.some((panel) => panel.id === "existing-stats")
        ).toBe(true)
        expect(
          result.panels.filter(
            (panel) => panel.sourceIds[0] === "dataset:calendar"
          )
        ).toHaveLength(4)
      }
      expect(result.message).toContain("Actual counts may differ")
      expect(mocks.data).toHaveBeenCalledTimes(
        mode.startsWith("capped") ? 2 : 1
      )
    }
  )
  it("repairs an invalid read plan once before accessing data", async () => {
    mocks.infer
      .mockResolvedValueOnce(
        '{"version":1,"focus":"data","reads":[{"id":"calendar","kind":"calendar","range":{"preset":"next_60_days"}}]}'
      )
      .mockResolvedValueOnce(planning())
      .mockResolvedValueOnce(JSON.stringify(dataPlan))
    await requestHomePanels({
      ...base(),
      instruction: "When is my next laser appointment?",
    })
    expect(mocks.infer).toHaveBeenCalledTimes(3)
    expect(mocks.infer.mock.calls[1][0].systemPrompt).toContain(
      "previous plan failed validation"
    )
    expect(mocks.data).toHaveBeenCalledTimes(1)
    expect(mocks.data.mock.invocationCallOrder[0]).toBeGreaterThan(
      mocks.infer.mock.invocationCallOrder[1]
    )
  })
  it("fails closed after one unsuccessful repair without reading data", async () => {
    mocks.infer.mockResolvedValue("invalid")
    await expect(
      requestHomePanels({ ...base(), instruction: "Show my calendar" })
    ).rejects.toMatchObject({ diagnostic: "read_plan" })
    expect(mocks.infer).toHaveBeenCalledTimes(2)
    expect(mocks.data).not.toHaveBeenCalled()
  })
  it("plans source views without reading Calendar events", async () => {
    const plan = {
      message: "Your photos.",
      filter: null,
      panels: [
        {
          id: "photos",
          title: "Photos",
          layout: "gallery",
          sourceIds: [source.id],
        },
      ],
    }
    mocks.infer
      .mockResolvedValueOnce(
        JSON.stringify({
          version: 1,
          focus: "sources",
          context: "provided",
          reads: [],
        })
      )
      .mockResolvedValueOnce(JSON.stringify(plan))
    expect(
      await requestHomePanels({ ...base(), instruction: "Show my photos" })
    ).toEqual({ ...plan, datasets: [], requests: [] })
    expect(mocks.infer).toHaveBeenCalledTimes(2)
    expect(mocks.data).not.toHaveBeenCalled()
  })
  it("presents only fetched dataset references and does not carry old topic panels", async () => {
    mocks.infer
      .mockResolvedValueOnce(planning())
      .mockResolvedValueOnce(JSON.stringify(dataPlan))
    const previous: HomePanelsResult = {
      message: "Photos",
      filter: null,
      panels: [
        {
          id: "photos",
          title: "Photos",
          layout: "gallery",
          sourceIds: [source.id],
        },
      ],
      datasets: [],
      requests: [],
    }
    const result = await requestHomePanels({
      ...base(),
      previousPlan: previous,
      instruction: "When is my next laser appointment?",
    })
    expect(result.panels).toEqual([
      { ...dataPlan.panels[0], title: "Calendar" },
    ])
    expect(result.message).toBe(
      "No matching events were found in the selected calendar for the requested window."
    )
    expect(result.datasets).toHaveLength(1)
    expect(result.requests[0]).toMatchObject({ kind: "calendar", q: "laser" })
    const prompt = JSON.parse(mocks.infer.mock.calls[1][0].prompt)
    expect(prompt).toMatchObject({
      sources: [],
      previousPlan: null,
      conversation: [],
      dataOnly: true,
    })
    expect(prompt.datasets[0]).not.toHaveProperty("accountId")
    expect(prompt.datasets[0]).not.toHaveProperty("scopeKey")
  })
  it("returns an honest limitation and no filler without a second model call when unavailable", async () => {
    mocks.infer.mockResolvedValueOnce(planning())
    mocks.data.mockImplementationOnce(async ({ request }) => ({
      ...dataset(request),
      kind: "calendar",
      status: "unavailable",
      reason: "not_supported",
      message: "Calendar is unavailable on this backend.",
    }))
    const result = await requestHomePanels({
      ...base(),
      instruction: "Show my calendar",
    })
    expect(result.message).toBe("Calendar is unavailable on this backend.")
    expect(result.panels).toEqual([
      expect.objectContaining({ layout: "brief", body: result.message }),
    ])
    expect(mocks.infer).toHaveBeenCalledTimes(1)
  })
  it("replaces fabricated data prose and distinguishes an empty partial Calendar read", async () => {
    mocks.infer.mockResolvedValueOnce(planning()).mockResolvedValueOnce(
      JSON.stringify({
        ...dataPlan,
        message: "Your appointment is tomorrow at noon",
        panels: [{ ...dataPlan.panels[0], title: "Tomorrow at noon" }],
      })
    )
    mocks.data.mockImplementationOnce(async ({ request }) => ({
      ...dataset(request),
      complete: false,
      truncated: true,
    }))
    const result = await requestHomePanels({
      ...base(),
      instruction: "Show Calendar",
    })
    expect(result.message).toContain("partial read of the selected calendar")
    expect(result.message).not.toContain("tomorrow")
    expect(result.panels[0].title).toBe("Calendar")
  })
  it("does not publish factual model claims on the clarification path", async () => {
    mocks.infer.mockResolvedValueOnce(
      JSON.stringify({
        version: 1,
        focus: "clarify",
        message: "Your appointment is tomorrow at noon",
        reads: [],
      })
    )
    const result = await requestHomePanels({
      ...base(),
      instruction: "Show Calendar",
    })
    expect(result.message).toContain("Please specify")
    expect(result.message).not.toContain("tomorrow")
    expect(mocks.data).not.toHaveBeenCalled()
  })
  it.each([
    {
      ...dataPlan,
      panels: [{ ...dataPlan.panels[0], sourceIds: ["invented"] }],
    },
    {
      ...dataPlan,
      panels: [{ ...dataPlan.panels[0], points: [{ x: 1, y: 999 }] }],
    },
    {
      ...dataPlan,
      panels: [
        {
          id: "filler",
          title: "Photos",
          layout: "gallery",
          sourceIds: [source.id],
        },
      ],
    },
    { ...dataPlan, datasets: [] },
  ])(
    "rejects model-authored values, unknown references or unrelated filler (%#)",
    async (output) => {
      mocks.infer
        .mockResolvedValueOnce(planning())
        .mockResolvedValueOnce(JSON.stringify(output))
      await expect(
        requestHomePanels({ ...base(), instruction: "Show Calendar" })
      ).rejects.toThrow()
    }
  )
  it("never fetches an account ID invented by the planner", async () => {
    const plan = JSON.parse(planning())
    plan.reads[0].accountId = "foreign"
    mocks.infer.mockResolvedValueOnce(JSON.stringify(plan))
    await expect(
      requestHomePanels({ ...base(), instruction: "Show Calendar" })
    ).rejects.toThrow()
    expect(mocks.data).not.toHaveBeenCalled()
  })
  it("stops between data retrieval and presentation without publishing a partial result", async () => {
    const controller = new AbortController()
    mocks.infer.mockResolvedValueOnce(planning())
    mocks.data.mockImplementationOnce(async ({ request }) => {
      controller.abort()
      return dataset(request)
    })
    await expect(
      requestHomePanels({
        ...base(),
        signal: controller.signal,
        instruction: "Show Calendar",
      })
    ).rejects.toMatchObject({ name: "AbortError" })
    expect(mocks.infer).toHaveBeenCalledTimes(1)
  })
  it("rejects oversized inputs before any metadata or model request", async () => {
    await expect(
      requestHomePanels({
        ...base(),
        instruction: `Calendar ${"x".repeat(4000)}`,
      })
    ).rejects.toThrow()
    expect(mocks.accounts).not.toHaveBeenCalled()
    expect(mocks.infer).not.toHaveBeenCalled()
  })
})

it("switches from a data view to photos instead without dropping the source request", async () => {
  const request: HomeDataRequest = {
    id: "calendar",
    kind: "calendar",
    from: "2026-11-01T00:00:00Z",
    to: "2026-12-01T00:00:00Z",
    timezone: "UTC",
  }
  const previous: HomePanelsResult = {
    message: "Calendar",
    filter: null,
    panels: [],
    datasets: [dataset(request)],
    requests: [request],
  }
  mocks.infer
    .mockResolvedValueOnce(
      JSON.stringify({
        version: 1,
        focus: "sources",
        context: "provided",
        message: "",
        reads: [],
      })
    )
    .mockResolvedValueOnce(
      JSON.stringify({
        message: "Your photos",
        filter: null,
        panels: [
          {
            id: "photos",
            title: "Photos",
            layout: "gallery",
            sourceIds: [source.id],
          },
        ],
      })
    )
  const result = await requestHomePanels({
    ...base(),
    previousPlan: previous,
    instruction: "Show my photos instead",
  })
  expect(result.panels[0]).toMatchObject({
    layout: "gallery",
    sourceIds: [source.id],
  })
  expect(result.datasets).toEqual([])
  expect(mocks.data).not.toHaveBeenCalled()
  expect(JSON.parse(mocks.infer.mock.calls[1][0].prompt).sources).toEqual([
    { ...source, id: "source_1" },
  ])
})

it("allows a validated calendar name on a follow-up but still rejects invented names", async () => {
  const request: HomeDataRequest = {
    id: "calendar",
    kind: "calendar",
    calendarName: "Work",
    from: "2026-11-01T00:00:00Z",
    to: "2026-12-01T00:00:00Z",
    timezone: "UTC",
  }
  const previous: HomePanelsResult = {
    message: "Calendar",
    filter: null,
    panels: [],
    datasets: [dataset(request)],
    requests: [request],
  }
  const plan = JSON.parse(planning())
  plan.reads[0].calendarName = "Work"
  mocks.infer
    .mockResolvedValueOnce(JSON.stringify(plan))
    .mockResolvedValueOnce(JSON.stringify(dataPlan))
  await requestHomePanels({
    ...base(),
    previousPlan: previous,
    instruction: "Show that calendar tomorrow",
  })
  expect(mocks.data).toHaveBeenCalledWith(
    expect.objectContaining({
      request: expect.objectContaining({ calendarName: "Work" }),
    })
  )
  plan.reads[0].calendarName = "Invented"
  mocks.infer.mockResolvedValueOnce(JSON.stringify(plan))
  await expect(
    requestHomePanels({
      ...base(),
      previousPlan: previous,
      instruction: "Show that calendar tomorrow",
    })
  ).rejects.toThrow()
  expect(mocks.data).toHaveBeenCalledTimes(1)
})

it("plans Calendar reads for natural shorthand without keyword gating", async () => {
  mocks.infer
    .mockResolvedValueOnce(planning())
    .mockResolvedValueOnce(JSON.stringify(dataPlan))
  const result = await requestHomePanels({
    ...base(),
    instruction: "when is my laser appt",
  })
  expect(mocks.data).toHaveBeenCalledTimes(1)
  expect(result.panels[0].layout).toBe("timeline")
})

it("renders ready datasets even when the presentation model omits cards", async () => {
  mocks.infer
    .mockResolvedValueOnce(planning())
    .mockResolvedValueOnce(
      JSON.stringify({ message: "Nothing found", filter: null, panels: [] })
    )
  const result = await requestHomePanels({
    ...base(),
    instruction: "Show my calendar",
  })
  expect(result.panels).toEqual([
    {
      id: "data-0-calendar",
      title: "Calendar",
      layout: "calendar",
      sourceIds: ["dataset:trusted"],
    },
  ])
})

it("searches the active space for historical questions and renders retrieved evidence", async () => {
  const evidence = {
    id: "memory:old",
    kind: "memory",
    title: "Home redesign discussion",
    excerpt: "Peyton proposed notebook-like panels.",
  }
  mocks.search.mockResolvedValueOnce({
    query: "Peyton home redesign",
    sources: [evidence],
    memories: [],
  })
  mocks.infer
    .mockResolvedValueOnce(
      JSON.stringify({
        version: 1,
        focus: "sources",
        searchQuery: "Peyton home redesign",
        reads: [],
      })
    )
    .mockResolvedValueOnce(
      JSON.stringify({ message: "Nothing found", filter: null, panels: [] })
    )
    .mockResolvedValueOnce(
      JSON.stringify({
        message: "Peyton proposed notebook-like panels.",
        filter: null,
        panels: [
          {
            id: "discussion",
            title: "Discussion",
            layout: "list",
            sourceIds: [evidence.id],
          },
        ],
      })
    )
  const result = await requestHomePanels({
    ...base(),
    graphId: "app_test_owner",
    instruction: "What did Peyton and I discuss about the home redesign?",
  })
  expect(mocks.search).toHaveBeenCalledWith(
    expect.objectContaining({
      graphId: "app_test_owner",
      user: { uid: "user-a" },
    })
  )
  expect(JSON.parse(mocks.infer.mock.calls[1][0].prompt).sources).toEqual([
    { ...evidence, id: "source_1" },
  ])
  expect(result.panels[0].sourceIds).toEqual(["memory:old"])
  expect(result.message).not.toContain("Nothing found")
  expect(result.memorySearch?.sources).toEqual([evidence])
})

it("distinguishes memory search failure from zero matches", async () => {
  mocks.search.mockRejectedValueOnce(new Error("offline"))
  mocks.infer.mockResolvedValueOnce(
    JSON.stringify({
      version: 1,
      focus: "sources",
      searchQuery: "Peyton home redesign",
      reads: [],
    })
  )
  mocks.infer.mockResolvedValueOnce(
    JSON.stringify({
      message: "I couldn't search your memories just now.",
      filter: null,
      panels: [],
    })
  )
  const result = await requestHomePanels({
    ...base(),
    instruction: "What did Peyton and I decide?",
  })
  expect(result.message).toContain("couldn't finish")
  expect(result.panels).toEqual([
    expect.objectContaining({ layout: "brief", body: result.message }),
  ])
  expect(mocks.infer).toHaveBeenCalledTimes(1)
})

it("does not answer a zero-match historical search using unrelated Home titles", async () => {
  mocks.search.mockResolvedValueOnce({
    query: "Peyton redesign",
    sources: [],
    memories: [],
  })
  mocks.infer.mockResolvedValueOnce(
    JSON.stringify({
      version: 1,
      focus: "sources",
      searchQuery: "Peyton redesign",
      reads: [],
    })
  )
  mocks.infer.mockResolvedValueOnce(
    JSON.stringify({
      message: "The memory search returned no matches for this question.",
      filter: null,
      panels: [],
    })
  )
  const result = await requestHomePanels({
    ...base(),
    instruction: "What did Peyton and I discuss about the redesign?",
  })
  expect(result.panels).toEqual([
    expect.objectContaining({ layout: "brief", body: result.message }),
  ])
  expect(result.message).toContain("search returned no matches")
  expect(mocks.infer).toHaveBeenCalledTimes(2)
  expect(JSON.parse(mocks.infer.mock.calls[1][0].prompt)).toMatchObject({
    sources: [],
    retrievalStatus: "empty",
  })
})

it("searches direct photo requests without a model or Calendar waterfall", async () => {
  const photo = {
    id: "memory:buddy:image:1",
    kind: "image",
    title: "Buddy",
    excerpt: "Buddy outdoors",
  }
  mocks.search.mockResolvedValue({
    query: "my dog Buddy",
    media: "images",
    sources: [photo],
    memories: [],
  })
  const result = await requestHomePanels({
    ...base(),
    instruction: "Show me photos of my dog Buddy",
  })
  expect(mocks.search).toHaveBeenCalledWith(
    expect.objectContaining({ query: "my dog Buddy", media: "images" })
  )
  expect(mocks.infer).not.toHaveBeenCalled()
  expect(mocks.accounts).not.toHaveBeenCalled()
  expect(result.panels[0]).toMatchObject({
    layout: "gallery",
    sourceIds: [photo.id],
  })
})

it("uses the photo search for planner-recognized questions too", async () => {
  mocks.infer.mockResolvedValueOnce(
    JSON.stringify({
      version: 1,
      focus: "sources",
      reads: [],
      searchQuery: "Buddy dog",
      searchMedia: "images",
    })
  )
  mocks.search.mockResolvedValue({
    query: "Buddy dog",
    media: "images",
    sources: [],
    memories: [],
    images: [],
  })
  const result = await requestHomePanels({
    ...base(),
    instruction: "Do you have any pictures featuring Buddy?",
  })
  expect(mocks.search).toHaveBeenCalledWith(
    expect.objectContaining({ media: "images", query: "Buddy dog" })
  )
  expect(result.message).toContain(
    "no photo attachments in the matching memories"
  )
  expect(mocks.infer).toHaveBeenCalledTimes(1)
})

it("does not describe a failed photo search as missing photos", async () => {
  mocks.search.mockRejectedValue(new DOMException("Timed out", "TimeoutError"))
  const result = await requestHomePanels({
    ...base(),
    instruction: "Photos of my dog Buddy",
  })
  expect(result.message).toContain("does not mean your photos are missing")
  expect(result.panels).toEqual([
    expect.objectContaining({ layout: "brief", body: result.message }),
  ])
  expect(mocks.infer).not.toHaveBeenCalled()
})

it("does not turn an ordinary memory question into a photo-only search", async () => {
  mocks.infer.mockResolvedValueOnce(
    JSON.stringify({
      version: 1,
      focus: "sources",
      reads: [],
      searchQuery: "Peyton dashboard",
      searchMedia: "images",
    })
  )
  mocks.search.mockResolvedValue({
    query: "Peyton dashboard",
    sources: [],
    memories: [],
  })
  mocks.infer.mockResolvedValueOnce(
    JSON.stringify({
      message: "The memory search returned no matches for this question.",
      filter: null,
      panels: [],
    })
  )
  const result = await requestHomePanels({
    ...base(),
    instruction: "What did Peyton say about the dashboard?",
  })
  expect(mocks.search.mock.calls[0][0].media).toBeUndefined()
  expect(result.message).toContain("memory search returned no matches")
  expect(JSON.parse(mocks.infer.mock.calls[1][0].prompt)).toMatchObject({
    sources: [],
    retrievalStatus: "empty",
  })
})

const generalPlan: import("@/lib/homePanels").HomePlan = {
  message: "Here is a suggested agenda.",
  filter: null,
  panels: [
    {
      id: "agenda",
      title: "20-minute team meeting",
      layout: "brief",
      sourceIds: [],
      body: "5 minutes: context\n10 minutes: decisions\n5 minutes: owners and next steps",
    },
  ],
}
it.each([
  "Help me design a 20-minute team meeting",
  "Explain how weather predictions work",
  "Write a poem about memory",
  "Compare a queue and a stack",
])(
  "answers general questions without forcing a data read: %s",
  async (instruction) => {
    mocks.infer
      .mockResolvedValueOnce(
        JSON.stringify({
          version: 1,
          focus: "answer",
          context: "provided",
          reads: [],
        })
      )
      .mockResolvedValueOnce(JSON.stringify(generalPlan))
    const result = await requestHomePanels({ ...base(), instruction })
    expect(result.panels).toEqual(generalPlan.panels)
    expect(mocks.data).not.toHaveBeenCalled()
    expect(mocks.search).not.toHaveBeenCalled()
    expect(mocks.accounts).not.toHaveBeenCalled()
    expect(JSON.parse(mocks.infer.mock.calls[1][0].prompt).sources).toEqual([])
  }
)
it("can still help when a personal-context search has no matches", async () => {
  mocks.infer
    .mockResolvedValueOnce(
      JSON.stringify({
        version: 1,
        focus: "sources",
        reads: [],
        searchQuery: "team facilitation preferences",
      })
    )
    .mockResolvedValueOnce(JSON.stringify(generalPlan))
  mocks.search.mockResolvedValueOnce({
    query: "team facilitation preferences",
    memories: [],
    sources: [],
  })
  const result = await requestHomePanels({
    ...base(),
    instruction: "Use my facilitation preferences to suggest a meeting agenda",
  })
  expect(result.panels).toEqual(generalPlan.panels)
  expect(JSON.parse(mocks.infer.mock.calls[1][0].prompt).retrievalStatus).toBe(
    "empty"
  )
})
it("retains the previous answer's card text for a semantic follow-up", async () => {
  mocks.infer
    .mockResolvedValueOnce(
      JSON.stringify({
        version: 1,
        focus: "answer",
        context: "provided",
        reads: [],
        useConversation: true,
      })
    )
    .mockResolvedValueOnce(JSON.stringify(generalPlan))
  await requestHomePanels({
    ...base(),
    instruction: "Shorter, with a more casual tone",
    previousPlan: generalPlan,
    messages: [
      { id: "u", role: "user", content: "Design a meeting" },
      { id: "a", role: "assistant", content: generalPlan.message },
    ],
  })
  expect(
    JSON.parse(mocks.infer.mock.calls[1][0].prompt).conversation.at(-1).content
  ).toContain("10 minutes: decisions")
})

it("resolves multiple calendar accounts after selecting a real Calendar read", async () => {
  mocks.accounts.mockResolvedValueOnce([
    { id: "work", email: "work@example.test", selected: false, primary: false },
    {
      id: "personal",
      email: "personal@example.test",
      selected: true,
      primary: true,
    },
  ])
  const selected = JSON.parse(planning())
  selected.reads[0].accountId = "work"
  mocks.infer
    .mockResolvedValueOnce(planning())
    .mockResolvedValueOnce(JSON.stringify(selected))
    .mockResolvedValueOnce(JSON.stringify(dataPlan))
  await requestHomePanels({
    ...base(),
    instruction: "Show appointments on work@example.test",
  })
  expect(JSON.parse(mocks.infer.mock.calls[1][0].prompt).accounts).toHaveLength(
    2
  )
  expect(mocks.data).toHaveBeenCalledWith(
    expect.objectContaining({
      request: expect.objectContaining({ accountId: "work" }),
    })
  )
})

it("qualifies stale evidence for recency questions even if the model calls it recent", async () => {
  const evidence = {
    id: "memory:old",
    kind: "memory",
    title: "Project plan",
    excerpt: "2000-06-19 · Proposed a project",
  }
  mocks.search.mockResolvedValueOnce({
    query: "Peyton projects",
    sources: [evidence],
    memories: [{ id: "old", timestamp: new Date("2000-06-19T12:00:00Z") }],
  })
  mocks.infer
    .mockResolvedValueOnce(
      JSON.stringify({
        version: 1,
        focus: "sources",
        searchQuery: "Peyton projects",
        reads: [],
      })
    )
    .mockResolvedValueOnce(
      JSON.stringify({
        message: "Recently you launched a project.",
        filter: null,
        panels: [
          {
            id: "work",
            title: "Latest work",
            layout: "brief",
            sourceIds: [evidence.id],
            body: "A project was proposed.",
          },
        ],
      })
    )
  const result = await requestHomePanels({
    ...base(),
    instruction: "What have Peyton and I worked on lately?",
  })
  expect(result.message).toContain("2000-06-19")
  expect(result.message).toContain("may not reflect your latest activity")
  expect(result.message).not.toContain("Recently")
  expect(result.panels[0].title).not.toContain("Latest")
})

it.each([
  "Tell me my life story",
  "Can you give me an Omni Aura daily briefing",
])(
  "retrieves personal context even when classified as an answer with an empty Home: %s",
  async (instruction) => {
    mocks.infer
      .mockResolvedValueOnce(
        JSON.stringify({ version: 1, focus: "answer", reads: [] })
      )
      .mockResolvedValueOnce(
        JSON.stringify({
          message: "From your memories",
          filter: null,
          panels: [
            {
              id: "story",
              title: "Your journey",
              layout: "brief",
              body: "You started a company.",
              sourceIds: ["memory:one"],
            },
          ],
        })
      )
    mocks.search.mockResolvedValueOnce({
      query: instruction,
      memories: [],
      sources: [
        {
          id: "memory:one",
          kind: "memory",
          title: "Founding",
          excerpt: "Started a company",
        },
      ],
    })
    const progress = vi.fn()
    const result = await requestHomePanels({
      ...base(),
      sources: [],
      instruction,
      onProgress: progress,
    })
    expect(mocks.search).toHaveBeenCalledWith(
      expect.objectContaining({
        query: instruction,
        graphId: "",
        user: base().user,
      })
    )
    expect(JSON.parse(mocks.infer.mock.calls[1][0].prompt)).toMatchObject({
      retrievalStatus: "ready",
      sources: [expect.objectContaining({ id: "source_1" })],
    })
    expect(result.panels[0].body).toContain("company")
    expect(progress.mock.calls.map(([p]) => p.phase)).toEqual([
      "planning",
      "searching",
      "composing",
      "checking",
    ])
  }
)
it("uses complementary queries for broad synthesis and reports only actual searches", async () => {
  mocks.infer
    .mockResolvedValueOnce(
      JSON.stringify({
        version: 1,
        focus: "sources",
        context: "personal",
        searchQuery: "Omni Aura decisions",
        additionalQueries: [
          "Omni Aura active projects",
          "Omni Aura priorities open loops",
        ],
      })
    )
    .mockResolvedValueOnce(
      JSON.stringify({
        message: "No matching evidence in this search.",
        filter: null,
        panels: [],
      })
    )
  mocks.search.mockResolvedValueOnce({
    query: "Omni Aura decisions",
    sources: [],
    memories: [],
  })
  const onProgress = vi.fn()
  const result = await requestHomePanels({
    ...base(),
    instruction: "Daily briefing",
    onProgress,
  })
  expect(mocks.search).toHaveBeenCalledWith(
    expect.objectContaining({
      additionalQueries: [
        "Omni Aura active projects",
        "Omni Aura priorities open loops",
      ],
    })
  )
  expect(onProgress).toHaveBeenCalledWith({
    phase: "searching",
    queries: [
      "Omni Aura decisions",
      "Omni Aura active projects",
      "Omni Aura priorities open loops",
    ],
  })
  expect(result.panels[0]).toMatchObject({
    layout: "brief",
    body: result.message,
  })
})
it("renders a short general answer as a card even if the model omits cards", async () => {
  mocks.infer
    .mockResolvedValueOnce(
      JSON.stringify({ version: 1, focus: "answer", context: "provided" })
    )
    .mockResolvedValueOnce(
      JSON.stringify({
        message: "A queue is first in, first out.",
        filter: null,
        panels: [],
      })
    )
  const result = await requestHomePanels({
    ...base(),
    instruction: "What is a queue?",
  })
  expect(result.panels).toEqual([
    expect.objectContaining({ layout: "brief", body: result.message }),
  ])
  expect(mocks.search).not.toHaveBeenCalled()
})

it("bounds a daily briefing search to recent evidence instead of post-filtering stale hits", async () => {
  mocks.infer
    .mockResolvedValueOnce(
      JSON.stringify({
        version: 1,
        focus: "sources",
        searchQuery: "company updates",
      })
    )
    .mockResolvedValueOnce(
      JSON.stringify({
        message: "Nothing matched this window.",
        filter: null,
        panels: [],
      })
    )
  mocks.search.mockResolvedValueOnce({
    query: "company updates",
    memories: [],
    sources: [],
  })
  const before = Date.now()
  await requestHomePanels({
    ...base(),
    instruction: "Give me a daily briefing",
  })
  const window = mocks.search.mock.calls[0][0].window
  expect(Date.parse(window.until)).toBeGreaterThanOrEqual(before)
  expect(Date.parse(window.until) - Date.parse(window.since)).toBe(
    7 * 86_400_000
  )
})
it("preserves an explicit historical window instead of replacing it with recent dates", async () => {
  const window = {
    since: "2024-01-01T00:00:00Z",
    until: "2025-01-01T00:00:00Z",
  }
  mocks.infer
    .mockResolvedValueOnce(
      JSON.stringify({
        version: 1,
        focus: "sources",
        searchQuery: "company updates",
        searchWindow: window,
      })
    )
    .mockResolvedValueOnce(
      JSON.stringify({
        message: "Nothing matched this window.",
        filter: null,
        panels: [],
      })
    )
  mocks.search.mockResolvedValueOnce({
    query: "company updates",
    memories: [],
    sources: [],
  })
  await requestHomePanels({
    ...base(),
    instruction: "A briefing on my work in 2024",
  })
  expect(mocks.search.mock.calls[0][0].window).toEqual(window)
})

it("retains original evidence for a follow-up instead of treating assistant prose as fact", async () => {
  const evidence = {
    id: "memory:school",
    kind: "memory" as const,
    title: "Education",
    excerpt: "2024-01-01: Studied at Auburn",
  }
  const prior: HomePanelsResult = {
    ...generalPlan,
    datasets: [],
    requests: [],
    memorySearch: { query: "education", sources: [evidence], memories: [] },
  }
  mocks.infer
    .mockResolvedValueOnce(
      JSON.stringify({
        version: 1,
        focus: "answer",
        context: "provided",
        reads: [],
        useConversation: true,
      })
    )
    .mockResolvedValueOnce(
      JSON.stringify({
        message: "A short bio",
        filter: null,
        panels: [
          {
            id: "bio",
            title: "Bio",
            layout: "brief",
            body: "I studied at Auburn.",
            sourceIds: [evidence.id],
          },
        ],
      })
    )
  const result = await requestHomePanels({
    ...base(),
    previousPlan: prior,
    instruction: "Make that a concise bio and leave out guesses",
    messages: [
      { id: "a", role: "assistant", content: "Unsupported personal claim" },
    ],
  })
  const prompt = JSON.parse(mocks.infer.mock.calls[1][0].prompt)
  expect(prompt.sources).toEqual([{ ...evidence, id: "source_1" }])
  expect(result.memorySearch).toEqual(prior.memorySearch)
  expect(mocks.search).not.toHaveBeenCalled()
})

it.each(["What's my daily routine like?", "Where do I live today?"])(
  "does not bound timeless personal context for %s",
  async (instruction) => {
    mocks.infer
      .mockResolvedValueOnce(
        JSON.stringify({
          version: 1,
          focus: "sources",
          searchQuery: instruction,
        })
      )
      .mockResolvedValueOnce(JSON.stringify(generalPlan))
    mocks.search.mockResolvedValueOnce({
      query: instruction,
      memories: [],
      sources: [],
    })
    await requestHomePanels({ ...base(), instruction })
    expect(mocks.search.mock.calls[0][0].window).toBeUndefined()
  }
)

it("does not carry memory evidence into a calendar follow-up", async () => {
  const requestPlan = JSON.parse(planning())
  requestPlan.useConversation = true
  mocks.infer
    .mockResolvedValueOnce(JSON.stringify(requestPlan))
    .mockResolvedValueOnce(JSON.stringify(dataPlan))
  const previous: HomePanelsResult = {
    ...generalPlan,
    datasets: [],
    requests: [],
    memorySearch: {
      query: "history",
      sources: [
        {
          id: "memory:p",
          kind: "memory",
          title: "Old topic",
          excerpt: "Old evidence",
        },
      ],
      memories: [],
    },
  }
  const result = await requestHomePanels({
    ...base(),
    previousPlan: previous,
    instruction: "Now show that in my calendar",
  })
  expect(result.memorySearch).toBeUndefined()
  expect(
    result.panels.every((panel) =>
      panel.sourceIds.every((id) => id.startsWith("dataset:"))
    )
  ).toBe(true)
})

it.each(["A concise bio", "x".repeat(1799) + "😀"])(
  "keeps earlier evidence and discloses a failed follow-up refresh (%#)",
  async (message) => {
    const evidence = {
      id: "memory:p",
      kind: "memory" as const,
      title: "Education",
      excerpt: "Studied at Auburn",
    }
    const previous: HomePanelsResult = {
      ...generalPlan,
      datasets: [],
      requests: [],
      memorySearch: { query: "history", sources: [evidence], memories: [] },
    }
    mocks.infer
      .mockResolvedValueOnce(
        JSON.stringify({
          version: 1,
          focus: "sources",
          context: "personal",
          useConversation: true,
          searchQuery: "education",
        })
      )
      .mockResolvedValueOnce(
        JSON.stringify({
          message,
          filter: null,
          panels: [
            {
              id: "bio",
              title: "Bio",
              layout: "brief",
              body: "I studied at Auburn.",
              sourceIds: [evidence.id],
            },
          ],
        })
      )
    mocks.search.mockRejectedValueOnce(new Error("offline"))
    const result = await requestHomePanels({
      ...base(),
      previousPlan: previous,
      instruction: "Make that a concise bio",
    })
    expect(result.memorySearch).toEqual(previous.memorySearch)
    expect(result.message).toContain("couldn't refresh")
    expect(result.message).not.toMatch(/[\uD800-\uDBFF]$/)
    expect(JSON.parse(mocks.infer.mock.calls[1][0].prompt).sources).toEqual([
      { ...evidence, id: "source_1" },
    ])
  }
)

it("marks a current-minute search window as rolling without changing its first read", async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date("2026-11-07T20:36:47.123Z"))
  try {
    const window = {
      since: "2026-10-31T20:36:00.000Z",
      until: "2026-11-07T20:36:00.000Z",
    }
    mocks.infer
      .mockResolvedValueOnce(
        JSON.stringify({
          version: 1,
          focus: "sources",
          searchQuery: "company updates",
          searchWindow: window,
        })
      )
      .mockResolvedValueOnce(JSON.stringify(generalPlan))
    mocks.search.mockResolvedValueOnce({
      query: "company updates",
      sources: [],
      memories: [],
      window,
    })
    const result = await requestHomePanels({
      ...base(),
      instruction: "Give me a daily briefing",
    })
    expect(mocks.search.mock.calls[0][0].window).toEqual(window)
    expect(result.memorySearch?.rollingWindowMs).toBe(7 * 86_400_000)
  } finally {
    vi.useRealTimers()
  }
})

const recordedStatus = {
  id: "memory:qa",
  kind: "memory" as const,
  title: "QA request",
  excerpt: "2026-11-05: QA was requested for PR 3878.",
}
const uncheckedSummary = {
  message: "Your open work",
  filter: null,
  panels: [
    {
      id: "followup",
      title: "QA",
      layout: "brief",
      sourceIds: [recordedStatus.id],
      body: "QA is still pending.",
    },
  ],
}
function setupPersonalSummary() {
  mocks.search.mockResolvedValueOnce({
    query: "QA",
    sources: [recordedStatus],
    memories: [],
  })
  mocks.infer
    .mockResolvedValueOnce(
      JSON.stringify({ version: 1, focus: "sources", searchQuery: "QA" })
    )
    .mockResolvedValueOnce(JSON.stringify(uncheckedSummary))
}
it("checks personal prose against original evidence before returning the reviewed cards", async () => {
  setupPersonalSummary()
  const reviewed = {
    ...uncheckedSummary,
    message: "From your saved records",
    panels: [
      {
        ...uncheckedSummary.panels[0],
        body: "The **November 5** note requested QA. Completion is not verified here.",
      },
    ],
  }
  mocks.infer.mockResolvedValueOnce(
    JSON.stringify({
      ...reviewed,
      panels: [{ ...reviewed.panels[0], sourceIds: ["source_1"] }],
    })
  )
  const progress = vi.fn()
  const result = await requestHomePanels({
    ...base(),
    instruction: "What needs follow-up?",
    onProgress: progress,
  })
  expect(result.panels).toEqual(reviewed.panels)
  const review = mocks.infer.mock.calls[2][0]
  expect(review.systemPrompt).toContain("GROUNDING REVIEW:")
  expect(JSON.parse(review.prompt)).toMatchObject({
    sources: [{ ...recordedStatus, id: "source_1" }],
    draft: {
      ...uncheckedSummary,
      panels: [{ ...uncheckedSummary.panels[0], sourceIds: ["source_1"] }],
    },
  })
  expect(progress).toHaveBeenLastCalledWith({
    phase: "checking",
    sourceCount: 1,
  })
  expect(mocks.search).toHaveBeenCalledTimes(1)
})
it.each(["invalid-reference", "offline"])(
  "preserves evidence without unchecked prose when grounding fails: %s",
  async (failure) => {
    setupPersonalSummary()
    if (failure === "offline")
      mocks.infer.mockRejectedValueOnce(new Error("offline"))
    else
      mocks.infer.mockResolvedValueOnce(
        JSON.stringify({
          ...uncheckedSummary,
          panels: [
            { ...uncheckedSummary.panels[0], sourceIds: ["memory:invented"] },
          ],
        })
      )
    const result = await requestHomePanels({
      ...base(),
      instruction: "What needs follow-up?",
    })
    expect(result.message).toContain("couldn't finish checking")
    expect(result.panels).toEqual([
      expect.objectContaining({
        layout: "list",
        sourceIds: [recordedStatus.id],
      }),
    ])
    expect(JSON.stringify(result)).not.toContain("still pending")
  }
)
it("does not publish even a reviewed personal answer after cancellation", async () => {
  setupPersonalSummary()
  const controller = new AbortController()
  mocks.infer.mockImplementationOnce(async () => {
    controller.abort()
    return JSON.stringify(uncheckedSummary)
  })
  await expect(
    requestHomePanels({
      ...base(),
      signal: controller.signal,
      instruction: "What needs follow-up?",
    })
  ).rejects.toMatchObject({ name: "AbortError" })
})

it("retains original memory cards after two invalid presentations without rebinding invented references", async () => {
  mocks.search.mockResolvedValueOnce({
    query: "QA",
    sources: [recordedStatus],
    memories: [],
  })
  const invalid = {
    ...uncheckedSummary,
    panels: [{ ...uncheckedSummary.panels[0], sourceIds: ["memory:invented"] }],
  }
  mocks.infer
    .mockResolvedValueOnce(
      JSON.stringify({ version: 1, focus: "sources", searchQuery: "QA" })
    )
    .mockResolvedValueOnce(JSON.stringify(invalid))
    .mockResolvedValueOnce(JSON.stringify(invalid))
  const result = await requestHomePanels({
    ...base(),
    instruction: "What needs follow-up?",
  })
  expect(result.message).toContain("couldn't finish arranging")
  expect(result.panels).toEqual([
    expect.objectContaining({ layout: "list", sourceIds: [recordedStatus.id] }),
  ])
  expect(JSON.stringify(result)).not.toContain("still pending")
  expect(JSON.parse(mocks.infer.mock.calls[2][0].prompt)).toMatchObject({
    validationError: "unknown_source",
    allowedSourceIds: ["source_1"],
  })
  expect(mocks.infer).toHaveBeenCalledTimes(3)
})

it("checks factual summary messages even on bodyless source cards", async () => {
  setupPersonalSummary()
  const draft = {
    ...uncheckedSummary,
    message: "QA is still pending",
    panels: [
      { ...uncheckedSummary.panels[0], layout: "list", body: undefined },
    ],
  }
  mocks.infer.mockReset()
  mocks.infer
    .mockResolvedValueOnce(
      JSON.stringify({ version: 1, focus: "sources", searchQuery: "QA" })
    )
    .mockResolvedValueOnce(JSON.stringify(draft))
    .mockResolvedValueOnce(
      JSON.stringify({
        ...draft,
        message:
          "The November 5 note requested QA; current status was not checked.",
      })
    )
  const result = await requestHomePanels({
    ...base(),
    instruction: "What needs follow-up?",
  })
  expect(mocks.infer).toHaveBeenCalledTimes(3)
  expect(result.message).toContain("current status was not checked")
})
it("keeps the failed-review disclosure alongside stale-evidence dates", async () => {
  setupPersonalSummary()
  mocks.search.mockReset()
  mocks.search.mockResolvedValueOnce({
    query: "QA",
    sources: [recordedStatus],
    memories: [{ id: "qa", timestamp: new Date("2000-01-01") }],
  })
  mocks.infer.mockRejectedValueOnce(new Error("offline"))
  const result = await requestHomePanels({
    ...base(),
    instruction: "Give me a daily briefing",
  })
  expect(result.message).toContain("couldn't finish checking")
  expect(result.message).toContain("2000-01-01")
  expect(result.message).not.toContain("themes")
})

it("keeps a reviewed answer as a card when the reviewer omits panels", async () => {
  setupPersonalSummary()
  const message =
    "The November 5 note requested QA; completion is not verified here."
  mocks.infer.mockResolvedValueOnce(
    JSON.stringify({ message, filter: null, panels: [] })
  )
  const result = await requestHomePanels({
    ...base(),
    instruction: "What needs follow-up?",
  })
  expect(result.message).toBe(message)
  expect(result.panels).toContainEqual(
    expect.objectContaining({ layout: "brief", body: message, sourceIds: [] })
  )
  expect(result.panels).toContainEqual(
    expect.objectContaining({ layout: "list", sourceIds: [recordedStatus.id] })
  )
})
it("advertises only dataset references when repairing data-only presentation", async () => {
  mocks.search.mockResolvedValueOnce({
    query: "QA",
    sources: [recordedStatus],
    memories: [],
  })
  const readPlan = JSON.parse(planning())
  mocks.infer
    .mockResolvedValueOnce(JSON.stringify(readPlan))
    .mockResolvedValueOnce(
      JSON.stringify({
        ...dataPlan,
        panels: [{ ...dataPlan.panels[0], id: "invalid id" }],
      })
    )
    .mockResolvedValueOnce(JSON.stringify(dataPlan))
  await requestHomePanels({ ...base(), instruction: "Show my calendar" })
  expect(JSON.parse(mocks.infer.mock.calls[2][0].prompt)).toMatchObject({
    allowedSourceIds: [],
    allowedDatasetIds: ["source_1"],
  })
})

describe("Home session follow-ups", () => {
  const history = [
    { id: "u", role: "user" as const, content: "What's on my calendar today?" },
    { id: "a", role: "assistant" as const, content: "Two meetings today." },
  ]
  const previous: HomePanelsResult = {
    message: "Two meetings today.",
    filter: null,
    panels: [
      {
        id: "today",
        title: "Today",
        layout: "brief",
        body: "Standup and review.",
        sourceIds: [],
      },
    ],
    datasets: [],
    requests: [],
  }

  it("sends the conversation and previous plan for a follow-up without trigger words", async () => {
    mocks.infer
      .mockResolvedValueOnce(
        JSON.stringify({
          version: 1,
          focus: "sources",
          context: "provided",
          message: "",
          reads: [],
        })
      )
      .mockResolvedValueOnce(
        JSON.stringify({
          message: "Tomorrow looks lighter.",
          filter: null,
          panels: [
            {
              id: "tomorrow",
              title: "Tomorrow",
              layout: "brief",
              body: "One meeting.",
              sourceIds: [],
            },
          ],
        })
      )
    await requestHomePanels({
      ...base(),
      previousPlan: previous,
      messages: history,
      instruction: "and tomorrow?",
    })
    const readPrompt = JSON.parse(mocks.infer.mock.calls[0][0].prompt)
    expect(readPrompt.conversation).toHaveLength(2)
    expect(readPrompt.conversation[0]).toEqual({
      role: "user",
      content: history[0].content,
    })
    const cardPrompt = JSON.parse(mocks.infer.mock.calls[1][0].prompt)
    expect(cardPrompt.conversation).toHaveLength(2)
    expect(cardPrompt.conversation[0].content).toBe(history[0].content)
    expect(cardPrompt.previousPlan).toMatchObject({
      message: previous.message,
      panels: [{ id: "today" }],
    })
  })

  it("still drops the previous plan when a follow-up fetches fresh data", async () => {
    mocks.infer
      .mockResolvedValueOnce(planning())
      .mockResolvedValueOnce(JSON.stringify(dataPlan))
    await requestHomePanels({
      ...base(),
      previousPlan: previous,
      messages: history,
      instruction: "and tomorrow?",
    })
    const cardPrompt = JSON.parse(mocks.infer.mock.calls[1][0].prompt)
    expect(cardPrompt.previousPlan).toBeNull()
    expect(cardPrompt.conversation).toHaveLength(2)
    expect(cardPrompt.dataOnly).toBe(true)
  })

  it("gives the grounding review the user's prior statements on a follow-up without trigger words", async () => {
    const evidence = {
      id: "memory:plans",
      kind: "memory" as const,
      title: "Plans",
      excerpt: "Dentist on Friday",
    }
    mocks.infer
      .mockResolvedValueOnce(
        JSON.stringify({
          version: 1,
          focus: "sources",
          context: "personal",
          searchQuery: "plans tomorrow",
        })
      )
      .mockResolvedValueOnce(
        JSON.stringify({
          message: "Tomorrow you fly to Denver.",
          filter: null,
          panels: [
            {
              id: "tomorrow",
              title: "Tomorrow",
              layout: "brief",
              body: "You said you fly to Denver.",
              sourceIds: [evidence.id],
            },
          ],
        })
      )
    mocks.search.mockResolvedValueOnce({
      query: "plans tomorrow",
      memories: [],
      sources: [evidence],
    })
    const statement = "I fly to Denver tomorrow morning."
    await requestHomePanels({
      ...base(),
      previousPlan: previous,
      messages: [
        { id: "u1", role: "user", content: statement },
        { id: "a1", role: "assistant", content: "Noted." },
      ],
      instruction: "and tomorrow?",
    })
    const review = mocks.infer.mock.calls.find(([call]) =>
      call.systemPrompt.includes("GROUNDING REVIEW:")
    )
    expect(review).toBeDefined()
    const reviewPrompt = JSON.parse(review![0].prompt)
    expect(reviewPrompt.userStatements).toEqual([
      { id: "u1", role: "user", content: statement },
    ])
  })

  it("sends no conversation or previous plan on a first question", async () => {
    mocks.infer
      .mockResolvedValueOnce(
        JSON.stringify({
          version: 1,
          focus: "sources",
          context: "provided",
          message: "",
          reads: [],
        })
      )
      .mockResolvedValueOnce(
        JSON.stringify({
          message: previous.message,
          filter: null,
          panels: previous.panels,
        })
      )
    await requestHomePanels({ ...base(), instruction: "What's on today?" })
    expect(
      JSON.parse(mocks.infer.mock.calls[0][0].prompt).conversation
    ).toEqual([])
    const cardPrompt = JSON.parse(mocks.infer.mock.calls[1][0].prompt)
    expect(cardPrompt.conversation).toEqual([])
    expect(cardPrompt.previousPlan).toBeNull()
  })
})
