import { fireEvent, render, screen } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  createContext,
  createMemo,
  createSignal,
  flush,
  Loading,
  useContext,
} from "solid-js"
import { ModalId, ModalProvider, useModal } from "./useModal"

const updateMocks = vi.hoisted(() => ({
  applyUpdate: vi.fn(),
  setApplying: (_value: boolean): void => {},
  setError: (_value: string | undefined): void => {},
}))

vi.mock("@/lib/updateService", async () => {
  const { createSignal } = await import("solid-js")
  const [applying, setApplying] = createSignal(false)
  const [error, setError] = createSignal<string>()
  updateMocks.setApplying = setApplying
  updateMocks.setError = setError
  return {
    applyUpdate: updateMocks.applyUpdate,
    updateApplying: applying,
    updateApplyError: error,
  }
})

beforeEach(() => {
  updateMocks.setApplying(false)
  updateMocks.setError(undefined)
  updateMocks.applyUpdate.mockReset()
  updateMocks.applyUpdate.mockImplementation(() =>
    updateMocks.setApplying(true)
  )
})

vi.mock("@/lib/haptics", () => ({
  HapticPattern: { Medium: "medium" },
  triggerHaptic: vi.fn(),
}))

function EditorProbe() {
  const modal = useModal()
  return (
    <div role="dialog">
      {modal.getModalState(ModalId.newThread)?.openingContext ?? "ditto"}
    </div>
  )
}

function EntryPoints() {
  const modal = useModal()
  const openDitto = modal.createOpenHandler(ModalId.newThread)
  flush()
  expect(modal.createOpenHandler(ModalId.newThread)).toBe(openDitto)
  return (
    <>
      <button
        onClick={() =>
          modal.createOpenHandler(ModalId.newThread, undefined, "agent")()
        }
      >
        New agent
      </button>
      <button onClick={() => openDitto()}>New Ditto</button>
      <button onClick={() => modal.createCloseHandler(ModalId.newThread)()}>
        Close editor
      </button>
    </>
  )
}

describe("modal opening context", () => {
  it("shares a content provider between the app and registered modals", () => {
    const Shared = createContext<{
      count: () => number
      increment: () => void
    }>()
    let mounts = 0
    const Scope = (props: { children: import("@solidjs/web").JSX.Element }) => {
      mounts++
      // A wrapper may itself need ModalContext, just as BookmarkProvider does.
      const modal = useModal()
      const [count, setCount] = createSignal(0)
      return (
        <Shared value={{ count, increment: () => setCount((n) => n + 1) }}>
          <button onClick={() => modal.createOpenHandler(ModalId.newThread)()}>
            Open saved memory
          </button>
          {props.children}
        </Shared>
      )
    }
    const App = () => (
      <output aria-label="Saved count">{useContext(Shared).count()}</output>
    )
    const Memory = () => {
      const shared = useContext(Shared)
      return <button onClick={shared.increment}>Bookmark memory</button>
    }
    render(() => (
      <ModalProvider
        contentProvider={Scope}
        registry={{ [ModalId.newThread]: { component: Memory } }}
      >
        <App />
        <EntryPoints />
      </ModalProvider>
    ))
    const count = screen.getByLabelText("Saved count")
    for (let i = 1; i <= 2; i++) {
      fireEvent.click(screen.getByRole("button", { name: "Open saved memory" }))
      flush()
      fireEvent.click(screen.getByRole("button", { name: "Bookmark memory" }))
      flush()
      expect(count).toHaveTextContent(String(i))
      fireEvent.click(screen.getByRole("button", { name: "Close editor" }))
      flush()
      expect(
        screen.queryByRole("button", { name: "Bookmark memory" })
      ).not.toBeInTheDocument()
    }
    expect(mounts).toBe(1)
    expect(screen.getByLabelText("Saved count")).toBe(count)
  })

  it("keeps the app attached while a newly opened modal loads", async () => {
    let finish!: (value: string) => void
    const LoadingEditor = () => {
      const data = createMemo(
        () => new Promise<string>((resolve) => (finish = resolve))
      )
      return <div role="dialog">{data()}</div>
    }
    render(() => (
      <Loading fallback={<div>App loading</div>}>
        <ModalProvider
          registry={{ [ModalId.newThread]: { component: LoadingEditor } }}
        >
          <main>
            <input aria-label="Draft" />
            <EntryPoints />
          </main>
        </ModalProvider>
      </Loading>
    ))
    const draft = screen.getByRole("textbox", { name: "Draft" })
    fireEvent.input(draft, { target: { value: "Keep this draft" } })
    for (let i = 0; i < 2; i++) {
      fireEvent.click(screen.getByRole("button", { name: "New agent" }))
      await Promise.resolve()
      flush()
      expect(screen.queryByText("App loading")).not.toBeInTheDocument()
      flush()
      expect(draft.isConnected).toBe(true)
      flush()
      expect(draft).toHaveValue("Keep this draft")
      finish("Editor ready")
      flush()
      expect(await screen.findByRole("dialog")).toHaveTextContent(
        "Editor ready"
      )
      fireEvent.click(screen.getByRole("button", { name: "Close editor" }))
    }
  })

  it("keeps agent entry context separate and clears it on a normal reopen", () => {
    render(() => (
      <ModalProvider
        registry={{ [ModalId.newThread]: { component: EditorProbe } }}
      >
        <EntryPoints />
      </ModalProvider>
    ))
    fireEvent.click(screen.getByRole("button", { name: "New agent" }))
    flush()
    expect(screen.getByRole("dialog")).toHaveTextContent("agent")
    fireEvent.click(screen.getByRole("button", { name: "New Ditto" }))
    flush()
    expect(screen.getByRole("dialog")).toHaveTextContent("ditto")
    fireEvent.click(screen.getByRole("button", { name: "New agent" }))
    fireEvent.click(screen.getByRole("button", { name: "Close editor" }))
    flush()
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "New Ditto" }))
    flush()
    expect(screen.getByRole("dialog")).toHaveTextContent("ditto")
  })

  it("shows modal reload progress and recovery through the shared update state", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {})
    try {
      render(() => (
        <ModalProvider
          registry={{
            [ModalId.newThread]: {
              component: () => {
                throw new Error("Could not load panel")
              },
            },
          }}
        >
          <EntryPoints />
        </ModalProvider>
      ))
      fireEvent.click(screen.getByRole("button", { name: "New Ditto" }))
      const reload = await screen.findByRole("button", { name: "Reload Ditto" })
      fireEvent.click(reload)
      flush()
      expect(updateMocks.applyUpdate).toHaveBeenCalledTimes(1)
      flush()
      expect(screen.getByRole("dialog")).toHaveAttribute("aria-busy", "true")
      flush()
      expect(screen.getByRole("button", { name: "Reloading…" })).toBeDisabled()
      flush()
      expect(screen.getByRole("button", { name: "Try again" })).toBeDisabled()
      flush()
      expect(screen.queryByRole("button", { name: "Close" })).toBeNull()
      updateMocks.setError("Ditto couldn’t restart. Drafts are kept.")
      updateMocks.setApplying(false)
      flush()
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Ditto couldn’t restart. Drafts are kept."
      )
      flush()
      expect(screen.getByRole("button", { name: "Reload Ditto" })).toBeEnabled()
      flush()
      expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled()
    } finally {
      log.mockRestore()
    }
  })
})
