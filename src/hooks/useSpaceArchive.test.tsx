import { cleanup, renderHook } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  alias: "main",
  graphStatus: "main",
  listAllArchivedSpaces: vi.fn(),
  setActiveGraphAlias: vi.fn(),
  unarchiveSpace: vi.fn(),
  toastSuccess: vi.fn(),
}))

vi.mock("@/hooks/activeGraphParam", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/activeGraphParam")>()),
  activeGraphAlias: () => mocks.alias,
  setActiveGraphAlias: mocks.setActiveGraphAlias,
}))
vi.mock("@/api/spaceArchive", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/spaceArchive")>()),
  unarchiveSpace: mocks.unarchiveSpace,
  listAllArchivedSpaces: mocks.listAllArchivedSpaces,
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({ status: mocks.graphStatus }),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "space-owner" }) }),
}))
vi.mock("@/lib/toast", () => ({
  toast: { success: mocks.toastSuccess, error: vi.fn() },
}))

import {
  missingSpaceReason,
  useActiveArchivedSpaceLookup,
  useRestoreSpace,
} from "./useSpaceArchive"

// A restore that had to move the Space: "client-a" was taken while it was
// archived, so the Space is now at "client-a-2".
const moved = {
  appID: "client-a-9f2",
  kgID: "app_client-a-9f2_u1",
  name: "Client A",
  slug: "client-a-2",
  archived: false,
  changed: true,
  previousSlug: "client-a",
}

const restoreHook = () => {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  })
  return renderHook(() => useRestoreSpace(), {
    wrapper: (props) => (
      <QueryClientProvider client={client}>
        {props.children}
      </QueryClientProvider>
    ),
  }).result
}

beforeEach(() => {
  mocks.alias = "main"
  mocks.graphStatus = "main"
  mocks.listAllArchivedSpaces.mockReset()
  mocks.setActiveGraphAlias.mockReset()
  mocks.unarchiveSpace.mockReset()
  mocks.toastSuccess.mockReset()
})
afterEach(() => cleanup())

describe("useRestoreSpace", () => {
  it("follows the restored Space when restore moved it away from the alias being viewed", async () => {
    mocks.alias = "client-a"
    mocks.unarchiveSpace.mockResolvedValue(moved)
    await restoreHook().mutate({
      appID: "client-a-9f2",
      label: "Client A",
      alias: "client-a",
    })
    // The storage id names only the restored Space; the old alias now names
    // the Space that took it.
    expect(mocks.setActiveGraphAlias).toHaveBeenCalledTimes(1)
    expect(mocks.setActiveGraphAlias).toHaveBeenCalledWith(
      "app_client-a-9f2_u1"
    )
  })

  it("leaves the active Space alone when it is not the one restored", async () => {
    mocks.unarchiveSpace.mockResolvedValue(moved)
    // From Settings: no alias given, even though the active alias is the old
    // slug, which now belongs to the Space the user chose.
    mocks.alias = "client-a"
    await restoreHook().mutate({ appID: "client-a-9f2", label: "Client A" })
    // From the banner, but the user has since moved to another Space.
    mocks.alias = "other-space"
    await restoreHook().mutate({
      appID: "client-a-9f2",
      label: "Client A",
      alias: "client-a",
    })
    expect(mocks.setActiveGraphAlias).not.toHaveBeenCalled()
  })

  it("keeps the alias when restore kept the Space's address", async () => {
    mocks.alias = "client-a"
    mocks.unarchiveSpace.mockResolvedValue({
      ...moved,
      slug: "client-a",
      previousSlug: undefined,
    })
    await restoreHook().mutate({
      appID: "client-a-9f2",
      label: "Client A",
      alias: "client-a",
    })
    expect(mocks.setActiveGraphAlias).not.toHaveBeenCalled()
    expect(mocks.toastSuccess).toHaveBeenCalledTimes(1)
  })
})

describe("useActiveArchivedSpaceLookup", () => {
  const archivedClientA = {
    appID: "client-a-9f2",
    kgID: "app_client-a-9f2_u1",
    name: "Client A",
    slug: "client-a",
    archivedAt: "2026-11-08T09:00:00Z",
    archivedBy: "u1",
    mode: "personal" as const,
    canRestore: true,
    canRead: true,
    owned: true,
  }
  const lookupHook = () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    return renderHook(() => useActiveArchivedSpaceLookup(), {
      wrapper: (props) => (
        <QueryClientProvider client={client}>
          {props.children}
        </QueryClientProvider>
      ),
    }).result
  }

  it("tells a failed lookup apart from a Space that is not archived, and retries", async () => {
    mocks.graphStatus = "missing"
    mocks.alias = "client-a"
    mocks.listAllArchivedSpaces.mockRejectedValueOnce(
      new Error("archived list unavailable")
    )
    const lookup = lookupHook()
    await vi.waitFor(() => expect(lookup.failed()).toBe(true))
    expect(lookup.space()).toBeUndefined()

    mocks.listAllArchivedSpaces.mockResolvedValueOnce([archivedClientA])
    lookup.retry()
    await vi.waitFor(() => expect(lookup.space()?.appID).toBe("client-a-9f2"))
    expect(lookup.failed()).toBe(false)
  })

  it("reports a lookup still in flight as checking, not as a non-match", async () => {
    mocks.graphStatus = "missing"
    mocks.alias = "client-a"
    let settle: (spaces: (typeof archivedClientA)[]) => void = () => {}
    mocks.listAllArchivedSpaces.mockReturnValueOnce(
      new Promise((resolve) => {
        settle = resolve
      })
    )
    const lookup = lookupHook()
    await vi.waitFor(() => expect(lookup.checking()).toBe(true))
    expect(lookup.space()).toBeUndefined()
    expect(lookup.failed()).toBe(false)
    settle([archivedClientA])
    await vi.waitFor(() => expect(lookup.space()?.appID).toBe("client-a-9f2"))
    expect(lookup.checking()).toBe(false)
  })

  it("is not a failure when the list loads and the Space is not in it", async () => {
    mocks.graphStatus = "missing"
    mocks.alias = "client-b"
    mocks.listAllArchivedSpaces.mockResolvedValueOnce([archivedClientA])
    const lookup = lookupHook()
    await vi.waitFor(() =>
      expect(mocks.listAllArchivedSpaces).toHaveBeenCalledTimes(1)
    )
    await vi.waitFor(() => expect(lookup.checking()).toBe(false))
    expect(lookup.space()).toBeUndefined()
    expect(lookup.failed()).toBe(false)
  })
})

describe("missingSpaceReason", () => {
  const lookup = (
    space: unknown,
    checking: boolean,
    failed: boolean
  ): Parameters<typeof missingSpaceReason>[0] => ({
    space: () => space as never,
    checking: () => checking,
    failed: () => failed,
  })

  it("calls a Space unavailable only after a settled non-match", () => {
    expect(missingSpaceReason(lookup({ appID: "a" }, false, false))).toBe(
      "archived"
    )
    expect(missingSpaceReason(lookup(undefined, true, false))).toBe(
      "checking"
    )
    expect(missingSpaceReason(lookup(undefined, false, true))).toBe("unknown")
    expect(missingSpaceReason(lookup(undefined, false, false))).toBe(
      "unavailable"
    )
  })
})
