/// <reference lib="dom" />
import { cleanup, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { Suspense } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { LibraryItem, LibraryPage } from "@/api/library"
import { useLibraryItems } from "./useLibraryItems"

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  update: vi.fn(),
  setSource: vi.fn(),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-1" }) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
}))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: mocks.fetch,
}))
vi.mock("@/api/library", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/library")>()),
  updateLibraryItem: mocks.update,
  setLibrarySourceEnabled: mocks.setSource,
}))

const item = (
  id: string,
  overrides: Partial<LibraryItem> = {}
): LibraryItem => ({
  id,
  provider: "google_drive",
  externalId: `ext-${id}`,
  name: `File ${id}`,
  mimeType: "application/pdf",
  fileType: "pdf",
  webUrl: `https://drive.google.com/file/d/ext-${id}/view`,
  lastActivityKind: "opened",
  firstActivityAt: "2026-09-20T00:00:00Z",
  lastActivityAt: "2026-09-21T00:00:00Z",
  lastThreadId: "thread-1",
  threadIds: ["thread-1"],
  favorite: false,
  hidden: false,
  ...overrides,
})

const page = (items: LibraryItem[], enabled = true): LibraryPage => ({
  items,
  nextCursor: "",
  sources: [
    {
      provider: "google_drive",
      label: "Google Drive",
      enabled,
      itemCount: items.length,
    },
  ],
})

let client: QueryClient
beforeEach(() => {
  mocks.fetch.mockReset()
  mocks.update.mockReset()
  mocks.setSource.mockReset()
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
})
afterEach(() => {
  cleanup()
  client.clear()
})

function renderLibrary() {
  let controller!: ReturnType<typeof useLibraryItems>
  const suspended = vi.fn(() => <span>Suspended</span>)
  const Probe = () => {
    controller = useLibraryItems({
      enabled: () => true,
      includeHidden: () => false,
    })
    return (
      <div>
        <span data-testid="available">{String(controller.available())}</span>
        <span data-testid="names">
          {controller
            .items()
            .map((entry) => entry.name)
            .join(",")}
        </span>
        <span data-testid="drive">
          {String(controller.driveSource()?.enabled ?? "none")}
        </span>
      </div>
    )
  }
  render(() => (
    <QueryClientProvider client={client}>
      <Suspense fallback={suspended()}>
        <Probe />
      </Suspense>
    </QueryClientProvider>
  ))
  return { controller: () => controller, suspended }
}

describe("useLibraryItems", () => {
  it("never suspends and reads as unavailable on a backend without the Library", async () => {
    mocks.fetch.mockRejectedValue(
      Object.assign(new Error("not found"), { status: 404 })
    )
    const { suspended } = renderLibrary()
    expect(suspended).not.toHaveBeenCalled()
    await waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(1))
    expect(screen.getByTestId("available")).toHaveTextContent("false")
    expect(screen.getByTestId("names")).toHaveTextContent("")
    expect(screen.getByTestId("drive")).toHaveTextContent("none")
    expect(suspended).not.toHaveBeenCalled()
  })

  it("pages every cursor and lists the Drive items", async () => {
    mocks.fetch
      .mockResolvedValueOnce({ ...page([item("a")]), nextCursor: "c1" })
      .mockResolvedValueOnce(page([item("b")]))
    renderLibrary()
    await waitFor(() =>
      expect(screen.getByTestId("names")).toHaveTextContent("File a,File b")
    )
    expect(mocks.fetch.mock.calls[1][0]).toContain("cursor=c1")
    expect(screen.getByTestId("available")).toHaveTextContent("true")
  })

  it("rolls a refused favorite back", async () => {
    mocks.fetch.mockResolvedValue(page([item("a")]))
    mocks.update.mockResolvedValue({ err: new Error("nope") })
    const { controller } = renderLibrary()
    await waitFor(() =>
      expect(screen.getByTestId("names")).toHaveTextContent("File a")
    )
    await controller().setFavorite(controller().items()[0], true)
    expect(mocks.update).toHaveBeenCalledWith(
      "a",
      { favorite: true },
      undefined
    )
    expect(controller().items()[0].favorite).toBe(false)
  })

  it("hides a switched-off source immediately", async () => {
    mocks.fetch.mockResolvedValue(page([item("a")]))
    mocks.setSource.mockReturnValue(new Promise(() => {}))
    const { controller } = renderLibrary()
    await waitFor(() =>
      expect(screen.getByTestId("names")).toHaveTextContent("File a")
    )
    void controller().setSourceEnabled("google_drive", false)
    await waitFor(() =>
      expect(screen.getByTestId("names")).toHaveTextContent("")
    )
    expect(screen.getByTestId("drive")).toHaveTextContent("false")
  })
})
