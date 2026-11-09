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
  known: true,
  graph: "" as string | undefined,
  fundingKind: "",
  boundedWeb: false,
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
  useActiveGraphKgID: () => () => state.graph,
}))
vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: () => ({ data: state, refetch: setup.refetch }),
}))
vi.mock("@/lib/queryData", () => ({
  queryData: () => (state.known ? state : undefined),
}))

beforeEach(() => {
  localStorage.clear()
  state.enabled = true
  state.ready = true
  state.canCreatePreviewCredits = false
  state.known = true
  state.graph = ""
  state.fundingKind = ""
  state.boundedWeb = false
  setup.post.mockClear()
  setup.refetch.mockClear()
})
afterEach(cleanup)

describe("Fast tools control", () => {
  it("uses the advertised bounded web mode and persists the comparison planner", () => {
    state.boundedWeb = true
    render(() => <TrajectoryControl />)
    flush()
    fireEvent.click(screen.getByRole("switch", { name: "Fast tools" }))
    flush()
    expect(readTrajectoryControl("test-user")?.mode).toBe("mercury")
    expect(screen.getByLabelText("Turn spend limit")).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText("Tool planner"), {
      target: { value: "main_only" },
    })
    flush()
    expect(readTrajectoryControl("test-user")?.mode).toBe("main_only")
  })

  it("allows recovery when a saved comparison mode is no longer supported", () => {
    const saved = {
      ...DEFAULT_TRAJECTORY_CONTROL,
      mode: "main_only" as const,
      maxCostNanoUsd: "250000000",
    }
    writeTrajectoryControl("test-user", "", saved)
    render(() => <TrajectoryControl />)
    flush()
    expect(screen.getByLabelText("Tool planner")).toBeInTheDocument()
    expect(
      screen.getByRole("option", { name: "Selected model only" })
    ).toBeDisabled()
    const toggle = screen.getByRole("switch", { name: "Fast tools" })
    fireEvent.click(toggle)
    flush()
    fireEvent.click(toggle)
    flush()
    expect(readTrajectoryControl("test-user")).toEqual({
      ...saved,
      mode: DEFAULT_TRAJECTORY_CONTROL.mode,
    })
  })

  it("explains the legacy reserve while preserving explicit opt-in", () => {
    state.fundingKind = "legacy_wallet"
    render(() => <TrajectoryControl />)
    flush()
    expect(
      screen.getByText(/temporarily reserves the limit plus normal fees/)
    ).toBeInTheDocument()
    expect(screen.getByRole("switch", { name: "Fast tools" })).toBeEnabled()
    expect(readTrajectoryControl("test-user")).toBeUndefined()
  })
  it("hides stale preview-credit setup on a workspace graph", () => {
    state.graph = "app_other"
    state.canCreatePreviewCredits = true
    render(() => <TrajectoryControl />)
    flush()
    expect(
      screen.queryByRole("button", { name: "Set up preview test balance" })
    ).toBeNull()
    expect(setup.post).not.toHaveBeenCalled()
  })
  it("does not claim revocation before status is known", () => {
    state.known = false
    writeTrajectoryControl("test-user", "", DEFAULT_TRAJECTORY_CONTROL)
    render(() => <TrajectoryControl />)
    flush()
    expect(screen.queryByRole("status")).toBeNull()
    fireEvent.click(screen.getByRole("switch", { name: "Fast tools" }))
    flush()
    expect(readTrajectoryControl("test-user")).toBeUndefined()
  })

  it("does not expose Personal Main controls while the workspace is unresolved", () => {
    state.graph = undefined
    writeTrajectoryControl("test-user", "", DEFAULT_TRAJECTORY_CONTROL)
    render(() => <TrajectoryControl />)
    flush()
    expect(screen.queryByRole("switch", { name: "Fast tools" })).toBeNull()
    expect(readTrajectoryControl("test-user")).toEqual(
      DEFAULT_TRAJECTORY_CONTROL
    )
  })

  it("restores the chosen spend and checkpoint settings after opting out", () => {
    const saved = {
      ...DEFAULT_TRAJECTORY_CONTROL,
      maxCostNanoUsd: "250000000",
      maxMainCheckpoints: 0,
    }
    writeTrajectoryControl("test-user", "", saved)
    render(() => <TrajectoryControl />)
    flush()
    fireEvent.click(screen.getByRole("switch", { name: "Fast tools" }))
    flush()
    expect(readTrajectoryControl("test-user")).toBeUndefined()
    fireEvent.click(screen.getByRole("switch", { name: "Fast tools" }))
    flush()
    expect(readTrajectoryControl("test-user")).toEqual(saved)
  })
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
