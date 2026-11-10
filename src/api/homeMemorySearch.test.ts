import { beforeEach, expect, it, vi } from "vitest"
import type { User } from "firebase/auth"
import { searchHomeMemories } from "./homeMemorySearch"
const mocks = vi.hoisted(() => ({ read: vi.fn() }))
vi.mock("@/api/homeData", () => ({ readHomeJSON: mocks.read }))
const input = {
  user: { uid: "alice" } as User,
  graphId: "app_project_owner",
  query: "Peyton dashboard",
  backendURL: "https://api.test",
  signal: new AbortController().signal,
}
beforeEach(() => vi.clearAllMocks())
it("preserves graph and principal and includes chat and externally saved evidence", async () => {
  mocks.read.mockResolvedValue({
    memories: [
      {
        id: "pair1",
        timestamp: "2026-11-05T12:00:00Z",
        input: [{ type: "text", content: "Keep the panels configurable" }],
        output: [],
      },
    ],
    details: {},
    externalMemories: [
      {
        id: "external1",
        timestamp: "2026-11-04T12:00:00Z",
        content: "Peyton suggested notebooks",
        source: "Claude",
      },
    ],
  })
  const result = await searchHomeMemories(input)
  expect(mocks.read).toHaveBeenCalledWith(
    input.user,
    input.backendURL,
    expect.stringContaining("kg=app_project_owner"),
    expect.any(AbortSignal),
    2_000_000
  )
  expect(result.sources.map((source) => source.id)).toEqual([
    "memory:pair1",
    "memory:external:external1",
  ])
  expect(result.sources[0].excerpt).toContain("Keep the panels configurable")
  expect(result.sources[1].excerpt).toContain("Peyton suggested notebooks")
})
it("bounds and deduplicates evidence while retaining external memories", async () => {
  mocks.read.mockResolvedValue({
    memories: Array.from({ length: 40 }, (_, i) => ({
      id: `p${i % 25}`,
      timestamp: "2026-11-05T12:00:00Z",
    })),
    details: {},
    externalMemories: Array.from({ length: 15 }, (_, i) => ({
      id: `e${i}`,
      timestamp: "2026-11-05T12:00:00Z",
      content: "x".repeat(3000),
      source: "Claude",
    })),
  })
  const result = await searchHomeMemories(input)
  expect(result.sources).toHaveLength(20)
  expect(new Set(result.sources.map((source) => source.id)).size).toBe(20)
  expect(
    result.sources.every(
      (source) => source.excerpt.length <= 1200 && source.title.length <= 160
    )
  ).toBe(true)
})

it("retrieves actual image attachments as gallery sources without exposing URLs to the model", async () => {
  mocks.read.mockResolvedValue({
    memories: [
      {
        id: "buddy",
        timestamp: "2024-10-26T12:00:00Z",
        input: [
          { type: "text", content: "My dog Buddy" },
          {
            type: "image",
            content: "https://photos.test/buddy.jpg",
            alt: "Buddy outdoors",
          },
          { type: "image", content: "javascript:alert(1)" },
        ],
        output: [],
      },
    ],
    details: {},
    externalMemories: [],
  })
  const result = await searchHomeMemories({ ...input, media: "images" })
  expect(mocks.read.mock.calls[0][2]).toContain("stripImages=true")
  expect(result.sources).toHaveLength(1)
  expect(result.sources[0].kind).toBe("image")
  expect(result.images).toEqual([
    {
      sourceId: "memory:buddy:image:1",
      memoryId: "buddy",
      url: "https://photos.test/buddy.jpg",
    },
  ])
  expect(JSON.stringify(result.sources)).not.toContain("https://")
})

it("preserves caller cancellation with the search deadline", async () => {
  vi.useFakeTimers()
  try {
    mocks.read.mockResolvedValue({
      memories: [],
      details: {},
      externalMemories: [],
    })
    const controller = new AbortController()
    await searchHomeMemories({ ...input, signal: controller.signal })
    const signal = mocks.read.mock.calls[0][3] as AbortSignal
    controller.abort()
    expect(signal.aborted).toBe(true)
  } finally {
    vi.useRealTimers()
  }
})

it("reads older photo memories whose attachments are stored in prompt Markdown", async () => {
  mocks.read.mockResolvedValue({
    memories: [
      {
        id: "legacy",
        timestamp: "2024-10-26T12:00:00Z",
        input: [],
        output: [],
        prompt:
          "![image](https://photos.test/older-dog.jpg?alt=media&token=private)\nMy dog Buddy!",
        response: "Buddy is enjoying the outdoors.",
      },
    ],
    details: {},
    externalMemories: [],
  })
  const result = await searchHomeMemories({ ...input, media: "images" })
  expect(result.sources).toHaveLength(1)
  expect(result.images?.[0].url).toBe(
    "https://photos.test/older-dog.jpg?alt=media&token=private"
  )
  expect(result.memories[0].input?.some((part) => part.type === "image")).toBe(
    true
  )
  expect(result.memories[0].output?.[0].content).toBe(
    "Buddy is enjoying the outdoors."
  )
  expect(JSON.stringify(result.sources)).not.toContain("token=")
})

it("preserves canonical content and rejects unsafe legacy image URLs", async () => {
  mocks.read.mockResolvedValue({
    memories: [
      {
        id: "canonical",
        timestamp: "2026-11-05",
        input: [{ type: "image", content: "https://photos.test/current.jpg" }],
        prompt: "![image](https://photos.test/stale.jpg)",
      },
      {
        id: "unsafe",
        timestamp: "2024-10-26",
        prompt: "![image](data:image/png;base64,abc) A photo",
      },
    ],
    details: {},
    externalMemories: [],
  })
  const result = await searchHomeMemories({ ...input, media: "images" })
  expect(result.images?.map((image) => image.url)).toEqual([
    "https://photos.test/current.jpg",
  ])
})

it("loads the exact original when search has omitted an older attachment", async () => {
  mocks.read.mockResolvedValueOnce({
    memories: [
      {
        id: "older",
        timestamp: "2024-10-26",
        input: [{ type: "text", content: "[image] My dog Buddy" }],
      },
    ],
    details: {},
    externalMemories: [],
  })
  mocks.read.mockResolvedValueOnce({
    memory: {
      id: "older",
      kgID: input.graphId,
      timestamp: "2024-10-26",
      prompt: "![image](https://photos.test/buddy-original.jpg) My dog Buddy",
    },
  })
  const result = await searchHomeMemories({ ...input, media: "images" })
  expect(mocks.read.mock.calls[1][2]).toContain(
    "/memories/older/network?limit=1"
  )
  expect(result.images?.[0].url).toBe("https://photos.test/buddy-original.jpg")
})

it("rejects an original from another graph instead of showing an empty gallery", async () => {
  mocks.read.mockResolvedValueOnce({
    memories: [{ id: "older", timestamp: "2024-10-26" }],
    details: {},
    externalMemories: [],
  })
  mocks.read.mockResolvedValueOnce({
    memory: {
      id: "older",
      kgID: "another-graph",
      timestamp: "2024-10-26",
      prompt: "![image](https://photos.test/wrong.jpg)",
    },
  })
  await expect(
    searchHomeMemories({ ...input, media: "images" })
  ).rejects.toThrow("Photo originals could not be loaded")
})

it("extracts photos embedded in canonical text parts of the original memory", async () => {
  mocks.read.mockResolvedValueOnce({
    memories: [{ id: "buddy", timestamp: "2024-10-26" }],
    details: {},
  })
  mocks.read.mockResolvedValueOnce({
    memory: {
      id: "buddy",
      kgID: input.graphId,
      timestamp: "2024-10-26",
      input: [
        {
          type: "text",
          content:
            "![image](https://photos.test/buddy.jpg?token=private)\nIt's my dog Buddy!",
        },
      ],
      prompt: "![image](https://photos.test/stale.jpg)",
    },
  })
  const result = await searchHomeMemories({ ...input, media: "images" })
  expect(result.images?.map((image) => image.url)).toEqual([
    "https://photos.test/buddy.jpg?token=private",
  ])
  expect(
    result.memories[0].input
      ?.filter((part) => part.type === "text")
      .map((part) => part.content)
      .join(" ")
  ).toContain("It's my dog Buddy!")
  expect(JSON.stringify(result.sources)).not.toContain("token=")
})

it("keeps moderation on expanded Markdown photos and excludes image URLs from text evidence", async () => {
  mocks.read.mockResolvedValue({
    memories: [
      {
        id: "markdown",
        timestamp: "2024-10-26",
        input: [
          {
            type: "text",
            content: "![image](https://photos.test/flagged.jpg)",
            safety: { flagged: true },
          },
          {
            type: "text/markdown",
            content:
              "![image](https://photos.test/allowed.jpg?token=private) My dog Buddy",
          },
        ],
      },
    ],
    details: {},
  })
  const photos = await searchHomeMemories({ ...input, media: "images" })
  expect(photos.images?.map((image) => image.url)).toEqual([
    "https://photos.test/allowed.jpg?token=private",
  ])
  const memories = await searchHomeMemories(input)
  expect(memories.sources[0].excerpt).toContain("My dog Buddy")
  expect(JSON.stringify(memories.sources)).not.toContain("photos.test")
})

it("sends complementary searches in one bounded graph-scoped request", async () => {
  mocks.read.mockResolvedValueOnce({ memories: [], details: {} })
  await searchHomeMemories({
    ...input,
    additionalQueries: [
      "company decisions",
      "career milestones",
      "family interests",
      "excess",
    ],
  })
  const url = new URL(mocks.read.mock.calls[0][2], input.backendURL)
  expect(url.searchParams.getAll("queries")).toEqual([
    input.query,
    "company decisions",
    "career milestones",
    "family interests",
  ])
  expect(url.searchParams.get("kg")).toBe(input.graphId)
  expect(mocks.read).toHaveBeenCalledTimes(1)
})

it("passes evidence dates and the broader result budget to candidate retrieval", async () => {
  mocks.read.mockResolvedValueOnce({ memories: [], details: {} })
  const window = {
    since: "2026-11-01T00:00:00Z",
    until: "2026-11-08T00:00:00Z",
  }
  const result = await searchHomeMemories({ ...input, window })
  const url = new URL(mocks.read.mock.calls[0][2], input.backendURL)
  expect(url.searchParams.get("limit")).toBe("8")
  expect(url.searchParams.get("since")).toBe(window.since)
  expect(url.searchParams.get("until")).toBe(window.until)
  expect(result.window).toEqual(window)
})

it("includes canonical Markdown memory content in answer evidence", async () => {
  mocks.read.mockResolvedValue({
    memories: [
      {
        id: "markdown",
        timestamp: "2026-11-07T12:00:00Z",
        input: [
          {
            type: "text/markdown",
            content: "## Project decision\nKeep cards configurable",
          },
        ],
        output: [],
      },
    ],
    details: {},
    externalMemories: [],
  })
  const result = await searchHomeMemories(input)
  expect(result.sources[0].excerpt).toContain("Keep cards configurable")
  expect(result.sources[0].title).toContain("Project decision")
})

it("returns the scope an image search ran in, so it can be asked again", async () => {
  mocks.read.mockResolvedValue({
    memories: [
      {
        id: "buddy",
        timestamp: "2024-10-26T12:00:00Z",
        input: [
          { type: "text", content: "My dog Buddy" },
          { type: "image", content: "https://photos.test/buddy.jpg" },
        ],
        output: [],
      },
    ],
    details: {},
    externalMemories: [],
  })
  const window = {
    since: "2024-10-01T00:00:00Z",
    until: "2024-11-01T00:00:00Z",
  }
  const result = await searchHomeMemories({
    ...input,
    media: "images",
    window,
    additionalQueries: ["Buddy outdoors"],
  })
  expect(result.window).toEqual(window)
  expect(result.additionalQueries).toEqual(["Buddy outdoors"])
})
