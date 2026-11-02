import { cleanup, render, screen } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, expect, it, vi } from "vitest"
import PendingOnboardingSetups from "./PendingOnboardingSetups"
const mocks = vi.hoisted(() => ({
  data: () => ({ journeys: [] as Array<Record<string, unknown>> }),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "owner" }) }),
}))
vi.mock("@/hooks/useOnboarding", () => ({
  useOnboardingJourneys: () => ({
    get data() {
      return mocks.data()
    },
    get dataUpdatedAt() {
      mocks.data()
      return 1
    },
    status: "success",
    fetchStatus: "idle",
    isSuccess: true,
  }),
}))
vi.mock("@solidjs/router", () => ({
  A: (props: Record<string, any>) => <a {...props} />,
}))
afterEach(cleanup)
const draft = (id: string, stage = "setting_up") => ({
  id,
  agentName: "Docs to Notion assistant",
  stage,
  requirements: [{ status: "connected" }, { status: "unresolved" }],
})
it("pins an unfinished agent with its exact resume destination even when dismissed", () => {
  mocks.data = () => ({
    journeys: [
      { ...draft("saved-1"), dismissed: true },
      draft("ready-1", "ready"),
    ],
  })
  render(() => <PendingOnboardingSetups sidebar />)
  const link = screen.getByTestId("unfinished-agent")
  expect(link).toHaveAttribute("href", "/onboarding?journey=saved-1")
  expect(link).toHaveTextContent("Unfinished agent · 1 of 2 apps connected")
  expect(link).toHaveTextContent("Finish setup")
  expect(screen.getAllByTestId("unfinished-agent")).toHaveLength(1)
})
it("removes the pinned setup once activation is acknowledged", () => {
  const [data, setData] = createSignal({ journeys: [draft("saved-1")] })
  mocks.data = data
  render(() => <PendingOnboardingSetups sidebar />)
  expect(
    screen.getByRole("region", { name: "Unfinished agents" })
  ).toBeInTheDocument()
  setData({ journeys: [draft("saved-1", "ready")] })
  flush()
  expect(screen.queryByTestId("unfinished-agent")).not.toBeInTheDocument()
})
it("keeps additional unfinished agents discoverable from home", () => {
  mocks.data = () => ({ journeys: [draft("a"), draft("b")] })
  render(() => <PendingOnboardingSetups />)
  expect(screen.getAllByTestId("unfinished-agent")).toHaveLength(1)
  expect(screen.getByText("View all 2 unfinished agents")).toHaveAttribute(
    "href",
    "/onboarding?view=saved"
  )
})
