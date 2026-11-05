import { createRoot } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { useContinueHome } from "./useContinueHome"
const mocks = vi.hoisted(() => ({
  kg: "",
  ready: true,
  options: [] as {
    queryKey: () => unknown[]
    url: () => string
    enabled: () => boolean
  }[],
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({ kgID: mocks.kg, ready: mocks.ready }),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "viewer", displayName: "Sam" }) }),
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    sessions: () => [],
    isPending: () => false,
    isError: () => false,
    refetchThreads: vi.fn(),
  }),
}))
vi.mock("@/hooks/useTopSubjects", () => ({
  useTopSubjects: () => ({
    topSubjects: () => [{ id: "subject" }],
    isPending: () => false,
    error: () => null,
    refetch: vi.fn(),
  }),
}))
vi.mock("@/hooks/useAgentJobs", () => ({
  useAgentJobsList: () => ({
    isSuccess: true,
    isRefetchError: false,
    data: {
      jobs: [
        { id: "personal", kgId: "", status: "completed" },
        { id: "shared", kgId: "app_shared_owner", status: "awaiting_approval" },
      ],
    },
    refetch: vi.fn(),
  }),
}))
vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: (options: (typeof mocks.options)[number]) => {
    mocks.options.push(options)
    return {
      isSuccess: true,
      isRefetchError: false,
      data: {
        items: [
          { id: "personal", kgId: "" },
          { id: "shared", kgId: "app_shared_owner" },
        ],
      },
      refetch: vi.fn(),
    }
  },
}))
beforeEach(() => {
  mocks.kg = ""
  mocks.ready = true
  mocks.options = []
})
describe("home source isolation", () => {
  it.each(["", "app_shared_owner"])(
    "includes only the resolved graph %s",
    (kg) => {
      mocks.kg = kg
      createRoot((dispose) => {
        const home = useContinueHome()
        const expected = kg ? "shared" : "personal"
        expect(home.jobs().map((row) => row.id)).toEqual([expected])
        expect(home.images().map((row) => row.id)).toEqual([expected])
        expect(home.documents().map((row) => row.id)).toEqual([expected])
        for (const options of mocks.options) {
          expect(options.queryKey()).toContain(kg)
          expect(
            new URL(options.url(), "https://example.com").searchParams.get("kg")
          ).toBe(kg || null)
        }
        dispose()
      })
    }
  )
  it("does not expose Personal content while a requested graph is unresolved", () => {
    mocks.ready = false
    createRoot((dispose) => {
      const home = useContinueHome()
      expect(home.jobs()).toEqual([])
      expect(home.images()).toEqual([])
      expect(home.documents()).toEqual([])
      expect(home.worlds()).toEqual([])
      expect(mocks.options.every((options) => !options.enabled())).toBe(true)
      dispose()
    })
  })
})
