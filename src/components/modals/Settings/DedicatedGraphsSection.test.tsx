/// <reference lib="dom" />
import { render, screen } from "@solidjs/testing-library"
import { createSignal, type JSX } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { AppResponse } from "@/api/appStore"

// Reactive mock query state so tests can flip status mid-render (e.g. a
// background refetch failing while TanStack retains the previous data).
type MockGraphsQuery = {
  isPending: boolean
  isSuccess: boolean
  isError: boolean
  data: { graphs: AppResponse[] } | undefined
}

const initialQueryState: MockGraphsQuery = {
  isPending: true,
  isSuccess: false,
  isError: false,
  data: undefined,
}
const [queryState, setQueryState] =
  createSignal<MockGraphsQuery>(initialQueryState)
const mockRefetch = vi.fn()
const mockCreateMutate = vi.fn()

const graph = (appID: string, name: string): AppResponse =>
  ({
    appID,
    name,
    kind: "graph",
    parentAppID: "",
    archived: false,
  }) as AppResponse

vi.mock("lucide-solid", () => {
  const Icon = (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  )
  return {
    AlertCircle: Icon,
    Database: Icon,
    Plus: Icon,
  }
})

vi.mock("@/hooks/useAppStore", () => ({
  useGraphs: () => ({
    get isPending() {
      return queryState().isPending
    },
    get isSuccess() {
      return queryState().isSuccess
    },
    get isError() {
      return queryState().isError
    },
    get data() {
      return queryState().data
    },
    refetch: mockRefetch,
  }),
  useCreateDedicatedGraph: () => ({
    mutate: mockCreateMutate,
    isPending: false,
  }),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "dedicated-graphs-test" }) }),
}))

vi.mock("@/hooks/useEntitlements", () => ({
  // Pending entitlements: usage badge hidden, create stays enabled.
  useEntitlements: () => ({ isPending: true, data: undefined }),
  usageFor: () => undefined,
}))

// Stub the per-graph card: what matters here is WHICH cards mount/unmount, not
// the card internals (keys, transfers, etc.).
vi.mock("./GraphManagementCard", () => ({
  default: (props: { appID: string; name: string }) => (
    <li data-testid={`card-${props.appID}`}>{props.name}</li>
  ),
}))

vi.mock("./IncomingGraphTransfers", () => ({
  default: () => null,
}))

import DedicatedGraphsSection from "@/components/modals/Settings/DedicatedGraphsSection"

describe("DedicatedGraphsSection", () => {
  beforeEach(() => {
    setQueryState(initialQueryState)
    mockRefetch.mockClear()
    mockCreateMutate.mockClear()
  })

  it("shows the empty state while pending (no error, no cards)", () => {
    render(() => <DedicatedGraphsSection />)

    expect(screen.getByText(/No Memories yet/)).toBeInTheDocument()
    expect(
      screen.queryByText("Couldn't load your Memories")
    ).not.toBeInTheDocument()
  })

  it("keeps the same graph cards mounted when a background refetch fails with retained data", () => {
    const data = { graphs: [graph("app-1", "Engineering")] }
    setQueryState({
      isPending: false,
      isSuccess: true,
      isError: false,
      data,
    })

    render(() => <DedicatedGraphsSection />)

    const card = screen.getByTestId("card-app-1")
    expect(card).toBeInTheDocument()

    // Background refetch fails: TanStack flips status to "error" but RETAINS
    // .data. The card must survive with the SAME DOM node (unmounting would
    // lose un-copied one-time minted-key state), and no error state appears.
    setQueryState({
      isPending: false,
      isSuccess: false,
      isError: true,
      data,
    })

    expect(screen.getByTestId("card-app-1")).toBe(card)
    expect(screen.getByText("Engineering")).toBeInTheDocument()
    expect(
      screen.queryByText("Couldn't load your Memories")
    ).not.toBeInTheDocument()
  })

  it("shows the retryable error state only on a cold error with nothing to show", () => {
    setQueryState({
      isPending: false,
      isSuccess: false,
      isError: true,
      data: undefined,
    })

    render(() => <DedicatedGraphsSection />)

    expect(screen.getByText("Couldn't load your Memories")).toBeInTheDocument()
    expect(screen.queryByText(/No Memories yet/)).not.toBeInTheDocument()
  })
})
