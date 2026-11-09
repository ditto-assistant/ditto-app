import { cleanup, renderHook } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  alias: "main",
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
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({ status: "main" }),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "space-owner" }) }),
}))
vi.mock("@/lib/toast", () => ({
  toast: { success: mocks.toastSuccess, error: vi.fn() },
}))

import { useRestoreSpace } from "./useSpaceArchive"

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
