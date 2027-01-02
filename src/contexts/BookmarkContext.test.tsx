import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  createArtifact: vi.fn(async (_input: object): Promise<void> => undefined),
  applyView: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  isMessageGone: vi.fn(async (..._args: unknown[]) => false),
}))

vi.mock("@/lib/goneMessage", () => ({
  MESSAGE_GONE: "This message was deleted.",
  isMessageGone: mocks.isMessageGone,
}))

vi.mock("@/i18n", () => ({
  msg: (text: string) => text,
  useT: () => (text: string) => text,
}))
vi.mock("@/lib/toast", () => ({
  toast: { success: mocks.toastSuccess, error: mocks.toastError },
}))
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }))
vi.mock("@/lib/haptics", () => ({
  HapticPattern: { Light: "light" },
  triggerHaptic: vi.fn(),
}))
vi.mock("@/api/getSingleMemory", () => ({
  fetchSingleMemory: vi.fn(async () => ({
    input: [{ type: "text", content: "What is a plum?" }],
    output: [{ type: "text", content: "A fruit." }],
  })),
}))
vi.mock("@/hooks/useAgentArtifacts", () => ({
  useAgentArtifactsInfinite: () => ({
    isPending: false,
    isSuccess: true,
    hasNextPage: false,
    isFetchingNextPage: false,
    data: { pages: [{ items: [] }] },
  }),
  useBookmarkedMessages: () => ({ isPending: true }),
  useCreateAgentArtifact: () => ({ mutate: mocks.createArtifact }),
  useDeleteAgentArtifact: () => ({ mutate: vi.fn() }),
}))
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({ applyView: mocks.applyView }),
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({ activeThreadId: () => "main" }),
}))

import { fetchSingleMemory } from "@/api/getSingleMemory"
import { onMemoryUpdated } from "@/lib/memoryEvents"
import { DittoHTTPError } from "@/types/errors"
import { BookmarkProvider, useBookmarkContext } from "./BookmarkContext"

const scope = { kgID: "", sessionID: "main" }

function BookmarkButton() {
  const bookmarks = useBookmarkContext()
  return (
    <button
      type="button"
      onClick={() => void bookmarks.toggleBookmark("p1", scope)}
    >
      Bookmark
    </button>
  )
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe("bookmark notice", () => {
  it("uses the menu's word and links to the bookmarks", async () => {
    const shown = Promise.withResolvers<void>()
    mocks.toastSuccess.mockImplementationOnce(() => shown.resolve())
    render(() => (
      <BookmarkProvider>
        <BookmarkButton />
      </BookmarkProvider>
    ))
    fireEvent.click(screen.getByRole("button", { name: "Bookmark" }))

    await shown.promise
    const [title, options] = mocks.toastSuccess.mock.calls[0]
    expect(title).toBe("Bookmark saved")
    expect(options.action.label).toBe("View bookmarks")

    options.action.onClick()
    expect(mocks.applyView).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ surface: "files", filesCategory: "bookmarks" }),
      { announce: true }
    )
  })

  it.each([
    [
      new TypeError("Failed to fetch"),
      "Couldn't bookmark the message. Check your connection and try again.",
    ],
    [new Error("boom"), "Couldn't bookmark the message. Try again."],
  ])("names the bookmark once when saving fails: %s", async (error, text) => {
    vi.spyOn(console, "error").mockImplementationOnce(() => {})
    const shown = Promise.withResolvers<void>()
    mocks.toastError.mockImplementationOnce(() => shown.resolve())
    mocks.createArtifact.mockRejectedValueOnce(error)
    render(() => (
      <BookmarkProvider>
        <BookmarkButton />
      </BookmarkProvider>
    ))
    fireEvent.click(screen.getByRole("button", { name: "Bookmark" }))

    await shown.promise
    expect(mocks.toastError.mock.calls).toEqual([[text]])
    expect(mocks.createArtifact).toHaveBeenCalledWith(
      expect.objectContaining({ suppressErrorToast: true })
    )
  })

  it("says that the message was deleted, and removes it from the chat", async () => {
    vi.spyOn(console, "error").mockImplementationOnce(() => {})
    const gone = new DittoHTTPError(404, "HTTP 404: memory not found")
    vi.mocked(fetchSingleMemory).mockRejectedValueOnce(gone)
    mocks.isMessageGone.mockResolvedValueOnce(true)
    const removed = Promise.withResolvers<unknown>()
    const stop = onMemoryUpdated(({ detail }) => removed.resolve(detail))
    render(() => (
      <BookmarkProvider>
        <BookmarkButton />
      </BookmarkProvider>
    ))
    fireEvent.click(screen.getByRole("button", { name: "Bookmark" }))

    expect(await removed.promise).toEqual({
      memoryId: "p1",
      action: "deleted",
      kgID: "",
    })
    stop()
    expect(mocks.isMessageGone).toHaveBeenCalledWith(gone, "p1", scope)
    expect(mocks.toastError.mock.calls).toEqual([["This message was deleted."]])
    expect(mocks.createArtifact).not.toHaveBeenCalled()
  })
})
