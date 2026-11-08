import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { TrajectoryControl } from "./TrajectoryControl"
import {
  DEFAULT_TRAJECTORY_CONTROL,
  readTrajectoryControl,
  writeTrajectoryControl,
} from "@/lib/trajectoryControl"

const state = vi.hoisted(() => ({
  enabled: true,
  ready: true,
  canCreatePreviewCredits: false,
}))
const setup = vi.hoisted(() => ({
  post: vi.fn().mockResolvedValue({}),
  refetch: vi.fn(),
}))
vi.mock("@/lib/fetchDittoAPI", () => ({ fetchDittoAPIOrThrow: setup.post }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "test-user" }) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
}))
vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: () => ({ data: state, refetch: setup.refetch }),
}))
vi.mock("@/lib/queryData", () => ({ queryData: () => state }))

beforeEach(() => {
  localStorage.clear()
  state.enabled = true
  state.ready = true
  state.canCreatePreviewCredits = false
  setup.post.mockClear()
  setup.refetch.mockClear()
})
afterEach(cleanup)

describe("Fast tools control", () => {
  it("creates a preview test balance only after an explicit setup click", async () => {
    state.ready = false
    state.canCreatePreviewCredits = true
    render(() => <TrajectoryControl />)
    flush()
    expect(setup.post).not.toHaveBeenCalled()
    expect(
      screen.getByText(/production plan and card are unchanged/)
    ).toBeInTheDocument()
    fireEvent.click(
      screen.getByRole("button", { name: "Set up preview test balance" })
    )
    await waitFor(() => expect(setup.refetch).toHaveBeenCalled())
    expect(setup.post).toHaveBeenCalledWith(
      "/api/v2/users/test-user/orchestration/preview-credits",
      expect.anything(),
      { method: "POST" }
    )
    expect(readTrajectoryControl("test-user")).toBeUndefined()
  })
  it("requires opt-in and permits a zero-checkpoint setting", () => {
    render(() => <TrajectoryControl />)
    flush()
    const toggle = screen.getByRole("switch", { name: "Fast tools" })
    expect(toggle).toHaveAttribute("aria-checked", "false")
    fireEvent.click(toggle)
    flush()
    expect(readTrajectoryControl("test-user")).toEqual(
      DEFAULT_TRAJECTORY_CONTROL
    )
    fireEvent.change(screen.getByLabelText("Main-model checks"), {
      target: { value: "0" },
    })
    flush()
    expect(readTrajectoryControl("test-user")?.maxMainCheckpoints).toBe(0)
    fireEvent.click(toggle)
    flush()
    expect(readTrajectoryControl("test-user")).toBeUndefined()
  })

  it("lets a user turn off an unavailable controller", () => {
    state.ready = false
    writeTrajectoryControl("test-user", "", DEFAULT_TRAJECTORY_CONTROL)
    render(() => <TrajectoryControl />)
    flush()
    expect(screen.getByRole("status")).toHaveTextContent(
      "provider is unavailable"
    )
    fireEvent.click(screen.getByRole("switch", { name: "Fast tools" }))
    flush()
    expect(readTrajectoryControl("test-user")).toBeUndefined()
  })

  it("does not offer the pilot on a disabled backend", () => {
    state.enabled = false
    render(() => <TrajectoryControl />)
    flush()
    expect(screen.queryByRole("switch", { name: "Fast tools" })).toBeNull()
  })

  it("allows a revoked pilot user to clear their remembered opt-in", () => {
    state.enabled = false
    state.ready = false
    writeTrajectoryControl("test-user", "", DEFAULT_TRAJECTORY_CONTROL)
    render(() => <TrajectoryControl />)
    flush()
    fireEvent.click(screen.getByRole("switch", { name: "Fast tools" }))
    flush()
    expect(readTrajectoryControl("test-user")).toBeUndefined()
    expect(screen.queryByRole("switch", { name: "Fast tools" })).toBeNull()
  })
})
