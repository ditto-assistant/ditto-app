import { cleanup, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import { LibrarySpaceName } from "./Library"

const mocks = vi.hoisted(() => ({
  active: undefined as unknown,
  all: [] as unknown[],
}))

vi.mock("@/hooks/useWorkspaceDirectory", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useWorkspaceDirectory: () => ({
    activeWorkspace: () => mocks.active,
    workspaces: () => mocks.all,
  }),
}))

const space = (alias: string, name: string, isMain = false) =>
  ({ alias, name, isMain }) as AccessibleKnowledgeGraph
const personal = space("main", "Main Memory", true)
const team = space("acme", "Acme Research")

afterEach(cleanup)

describe("Library Space name (DITTO-3242)", () => {
  it.each([
    [personal, "Personal Space"],
    [team, "Acme Research"],
  ])("names the Space whose files are listed", (active, label) => {
    mocks.active = active
    mocks.all = [personal, team]
    render(() => <LibrarySpaceName />)
    expect(screen.getByText(label).closest("p")).toHaveTextContent(
      `Space: ${label}`
    )
  })

  it("stays out of the way when there is one Space or none could be opened", () => {
    mocks.active = personal
    mocks.all = [personal]
    const { container } = render(() => <LibrarySpaceName />)
    expect(container).toBeEmptyDOMElement()
    cleanup()
    mocks.active = undefined
    mocks.all = [personal, team]
    expect(render(() => <LibrarySpaceName />).container).toBeEmptyDOMElement()
  })
})
