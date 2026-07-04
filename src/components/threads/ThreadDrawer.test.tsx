/// <reference lib="dom" />
import { render, screen } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { ThreadDrawer } from "./ThreadDrawer"

const mocks = vi.hoisted(() => ({
  activeThreadId: "thread-1",
  mainSurface: "new-chat",
  requestedFilesWorkspaceId: undefined as string | null | undefined,
}))

vi.mock("@/components/files/FilesSurface", () => ({
  FilesSurface: (props: { initialWorkspaceId: string | null }) => (
    <div>Files browser: {props.initialWorkspaceId ?? "all"}</div>
  ),
}))

vi.mock("./MenuPanelContent", () => ({
  MenuPanelContent: (props: { hidePrimaryNavigation?: boolean }) => (
    <div>
      Thread menu
      {props.hidePrimaryNavigation ? " without primary nav" : ""}
    </div>
  ),
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  mainSurface: () => mocks.mainSurface,
  requestedFilesWorkspaceId: () => mocks.requestedFilesWorkspaceId,
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    activeThreadId: () => mocks.activeThreadId,
    sessions: () => [{ id: "thread-1", title: "Thread One" }],
  }),
}))

vi.mock("@/lib/modal-accessibility", () => ({
  activateModalFocusTrap: () => () => undefined,
}))

vi.mock("@/lib/utils", () => ({
  cn: (...classes: Array<string | false | null | undefined>) =>
    classes.filter(Boolean).join(" "),
}))

describe("ThreadDrawer", () => {
  beforeEach(() => {
    mocks.activeThreadId = "thread-1"
    mocks.mainSurface = "new-chat"
    mocks.requestedFilesWorkspaceId = undefined
  })

  it("renders the thread menu without duplicated primary navigation by default", () => {
    render(() => <ThreadDrawer open onClose={vi.fn()} />)

    expect(screen.getByText(/Thread menu/)).toHaveTextContent(
      "without primary nav"
    )
    expect(screen.queryByText(/Files browser/)).toBeNull()
  })

  it("renders the files browser when Files is the active mobile surface", () => {
    mocks.mainSurface = "files"

    render(() => <ThreadDrawer open onClose={vi.fn()} />)

    expect(screen.getByText("Files browser: thread-1")).toBeInTheDocument()
    expect(screen.queryByText(/Thread menu/)).toBeNull()
  })

  it("honors an explicit requested files workspace", () => {
    mocks.mainSurface = "files"
    mocks.requestedFilesWorkspaceId = null

    render(() => <ThreadDrawer open onClose={vi.fn()} />)

    expect(screen.getByText("Files browser: all")).toBeInTheDocument()
  })
})
