import { fireEvent, render, screen } from "@solidjs/testing-library"
import { beforeEach, expect, it, vi } from "vitest"
import DecisionsFileRow from "./DecisionsFileRow"

const mocks = vi.hoisted(() => ({
  kgId: "" as string | undefined,
  openMemories: vi.fn(),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => mocks.kgId,
}))
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({ openMemories: mocks.openMemories }),
}))
beforeEach(() => mocks.openMemories.mockReset())

it("opens a space's decisions", async () => {
  mocks.kgId = "app_team_user"
  render(() => <DecisionsFileRow />)
  await fireEvent.click(screen.getByRole("button", { name: /^Decisions/ }))
  expect(mocks.openMemories).toHaveBeenCalledWith("decisions")
})

it.each(["", undefined])("shows nothing outside a space (%s)", (kgId) => {
  mocks.kgId = kgId
  render(() => <DecisionsFileRow />)
  expect(screen.queryByRole("button")).toBeNull()
})
