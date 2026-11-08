import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { TrajectoryControl } from "./TrajectoryControl"
import {
  DEFAULT_TRAJECTORY_CONTROL,
  readTrajectoryControl,
  writeTrajectoryControl,
} from "@/lib/trajectoryControl"

const state = vi.hoisted(() => ({ enabled: true, ready: true }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "test-user" }) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
}))
vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: () => ({ data: state }),
}))
vi.mock("@/lib/queryData", () => ({ queryData: () => state }))

beforeEach(() => {
  localStorage.clear()
  state.enabled = true
  state.ready = true
})
afterEach(cleanup)

describe("Fast tools control", () => {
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
})
