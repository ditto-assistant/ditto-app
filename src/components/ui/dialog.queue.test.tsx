import { flush } from "solid-js"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  ConfirmationDialogProvider,
  useConfirmationDialog,
} from "@/hooks/useConfirmationDialog"
import { Dialog, DialogContent, DialogTitle } from "./dialog"
import { setNotificationScope } from "@/components/notifications/notificationList"

afterEach(() => {
  cleanup()
  document.body.innerHTML = ""
})

function mount(content: () => ReturnType<typeof Dialog>) {
  const root = document.createElement("div")
  root.id = "root"
  document.body.appendChild(root)
  return render(content, { container: root })
}

describe("top drawer dialog queue", () => {
  it("prioritizes a child decision over an unrelated confirmation waiting behind its form", async () => {
    const [formOpen, setFormOpen] = createSignal(true)
    let api!: ReturnType<typeof useConfirmationDialog>
    const Capture = () => {
      api = useConfirmationDialog()
      return null
    }
    const Form = () => {
      const { showConfirmationDialog } = useConfirmationDialog()
      return (
        <>
          <input aria-label="Draft with waiting request" value="Unsaved" />
          <button
            onClick={() =>
              showConfirmationDialog({
                title: "Discard form draft?",
                content: "Review this form.",
              })
            }
          >
            Review form discard
          </button>
          <button onClick={() => setFormOpen(false)}>Finish form</button>
        </>
      )
    }
    mount(() => (
      <ConfirmationDialogProvider>
        <Capture />
        <Dialog open={formOpen()} onOpenChange={setFormOpen}>
          <DialogContent>
            <DialogTitle>Active form</DialogTitle>
            <Form />
          </DialogContent>
        </Dialog>
      </ConfirmationDialogProvider>
    ))
    const unrelated = api.requestConfirmation({
      title: "Waiting unrelated decision",
      content: "Queue behind the active form.",
    })
    await new Promise((resolve) => requestAnimationFrame(resolve))
    fireEvent.click(screen.getByRole("button", { name: "Review form discard" }))
    flush()
    await screen.findByRole("dialog", { name: "Discard form draft?" })
    expect(screen.getAllByRole("dialog")).toHaveLength(1)
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    flush()
    await screen.findByRole("dialog", { name: "Active form" })
    expect(
      screen.getByRole("textbox", { name: "Draft with waiting request" })
    ).toHaveValue("Unsaved")
    fireEvent.click(screen.getByRole("button", { name: "Finish form" }))
    flush()
    await screen.findByRole("dialog", { name: "Waiting unrelated decision" })
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    flush()
    await expect(unrelated).resolves.toBe(false)
  })

  it("opens a confirmation after an idle provider receives initial account scope", async () => {
    setNotificationScope("before-provider-mount")
    let api!: ReturnType<typeof useConfirmationDialog>
    const Capture = () => {
      api = useConfirmationDialog()
      return null
    }
    mount(() => (
      <ConfirmationDialogProvider>
        <Capture />
      </ConfirmationDialogProvider>
    ))
    setNotificationScope("initial-signed-in-account")
    const result = api.requestConfirmation({
      title: "First account decision",
      content: "The provider was mounted before the account was ready.",
    })
    await screen.findByRole("dialog", { name: "First account decision" })
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    flush()
    await expect(result).resolves.toBe(false)
  })

  it("keeps an unrelated confirmation behind an already open prompt", async () => {
    const [open, setOpen] = createSignal(true)
    let api!: ReturnType<typeof useConfirmationDialog>
    const Capture = () => {
      api = useConfirmationDialog()
      return null
    }
    mount(() => (
      <ConfirmationDialogProvider>
        <Capture />
        <Dialog open={open()} onOpenChange={setOpen}>
          <DialogContent>
            <DialogTitle>Existing prompt</DialogTitle>
            <button onClick={() => setOpen(false)}>Finish prompt</button>
          </DialogContent>
        </Dialog>
      </ConfirmationDialogProvider>
    ))
    await screen.findByRole("dialog", { name: "Existing prompt" })
    const result = api.requestConfirmation({
      title: "Unrelated decision",
      content: "Wait for the active prompt.",
    })
    await new Promise((resolve) => requestAnimationFrame(resolve))
    expect(
      screen.queryByRole("dialog", { name: "Unrelated decision" })
    ).toBeNull()
    expect(screen.getAllByRole("dialog")).toHaveLength(1)
    fireEvent.click(screen.getByRole("button", { name: "Finish prompt" }))
    flush()
    await screen.findByRole("dialog", { name: "Unrelated decision" })
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    flush()
    await expect(result).resolves.toBe(false)
  })

  it("lets an active drawer's confirmation resume its preserved form", async () => {
    const Form = () => {
      const { showConfirmationDialog } = useConfirmationDialog()
      return (
        <>
          <input aria-label="Nested draft" value="Draft" />
          <button
            onClick={() =>
              showConfirmationDialog({
                title: "Discard nested draft?",
                content: "Review first.",
              })
            }
          >
            Review discard
          </button>
        </>
      )
    }
    mount(() => (
      <ConfirmationDialogProvider>
        <Dialog open>
          <DialogContent>
            <DialogTitle>Nested form</DialogTitle>
            <Form />
          </DialogContent>
        </Dialog>
      </ConfirmationDialogProvider>
    ))
    const input = screen.getByRole("textbox", { name: "Nested draft" })
    fireEvent.input(input, { target: { value: "Unsaved nested value" } })
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Review discard" }))
    flush()
    await screen.findByRole("dialog", { name: "Discard nested draft?" })
    expect(screen.queryByRole("dialog", { name: "Nested form" })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    flush()
    await screen.findByRole("dialog", { name: "Nested form" })
    expect(screen.getByRole("textbox", { name: "Nested draft" })).toBe(input)
    expect(input).toHaveValue("Unsaved nested value")
  })

  it("cancels active and queued confirmations when the account changes", async () => {
    setNotificationScope("queue-account-a")
    let api!: ReturnType<typeof useConfirmationDialog>
    const Capture = () => {
      api = useConfirmationDialog()
      return null
    }
    mount(() => (
      <ConfirmationDialogProvider>
        <Capture />
      </ConfirmationDialogProvider>
    ))
    const first = api.requestConfirmation({
      title: "Delete old account file?",
      content: "Account A",
    })
    const second = api.requestConfirmation({
      title: "Transfer old account graph?",
      content: "Account A",
    })
    await screen.findByRole("dialog", { name: "Delete old account file?" })
    setNotificationScope("queue-account-b")
    await expect(first).resolves.toBe(false)
    await expect(second).resolves.toBe(false)
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    const third = api.requestConfirmation({
      title: "New account decision",
      content: "Account B",
    })
    await screen.findByRole("dialog", { name: "New account decision" })
    api.hideConfirmationDialog()
    await expect(third).resolves.toBe(false)
  })
  it("queues an unrelated prompt until the current decision closes", async () => {
    const [first, setFirst] = createSignal(true)
    const [second, setSecond] = createSignal(false)
    mount(() => (
      <>
        <Dialog open={first()} onOpenChange={setFirst}>
          <DialogContent>
            <DialogTitle>Current decision</DialogTitle>
            <button onClick={() => setFirst(false)}>Finish first</button>
          </DialogContent>
        </Dialog>
        <Dialog open={second()} onOpenChange={setSecond}>
          <DialogContent>
            <DialogTitle>Waiting prompt</DialogTitle>
          </DialogContent>
        </Dialog>
      </>
    ))
    await screen.findByRole("dialog", { name: "Current decision" })
    setSecond(true)
    expect(screen.queryByRole("dialog", { name: "Waiting prompt" })).toBeNull()
    expect(screen.getAllByRole("dialog")).toHaveLength(1)
    fireEvent.click(screen.getByRole("button", { name: "Finish first" }))
    flush()
    await screen.findByRole("dialog", { name: "Waiting prompt" })
    expect(screen.getAllByRole("dialog")).toHaveLength(1)
  })

  it("preserves a native form draft while its child decision is shown", async () => {
    const [child, setChild] = createSignal(false)
    mount(() => (
      <>
        <Dialog open>
          <DialogContent>
            <DialogTitle>Edit skills</DialogTitle>
            <input aria-label="Unsaved skill" value="Original" />
            <button onClick={() => setChild(true)}>Discard changes</button>
          </DialogContent>
        </Dialog>
        <Dialog open={child()} drawerPriority onOpenChange={setChild}>
          <DialogContent>
            <DialogTitle>Discard skill changes?</DialogTitle>
            <button onClick={() => setChild(false)}>Keep editing</button>
          </DialogContent>
        </Dialog>
      </>
    ))
    const input = await screen.findByRole("textbox", { name: "Unsaved skill" })
    fireEvent.input(input, { target: { value: "Unsubmitted work" } })
    flush()
    input.focus()
    fireEvent.click(screen.getByRole("button", { name: "Discard changes" }))
    flush()
    await screen.findByRole("dialog", { name: "Discard skill changes?" })
    expect(screen.queryByRole("dialog", { name: "Edit skills" })).toBeNull()
    expect(input.isConnected).toBe(true)
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }))
    flush()
    await screen.findByRole("dialog", { name: "Edit skills" })
    expect(screen.getByRole("textbox", { name: "Unsaved skill" })).toBe(input)
    expect(input).toHaveValue("Unsubmitted work")
    await waitFor(() => expect(input).toHaveFocus())
  })

  it("waits for async confirmation, keeps failed actions retryable, and cancels queued requests safely", async () => {
    let api!: ReturnType<typeof useConfirmationDialog>
    let fail!: (reason: Error) => void
    const action = vi.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          fail = reject
        })
    )
    const Capture = () => {
      api = useConfirmationDialog()
      return null
    }
    mount(() => (
      <ConfirmationDialogProvider>
        <Capture />
      </ConfirmationDialogProvider>
    ))
    api.showConfirmationDialog({
      title: "Delete file?",
      content: "Review this deletion.",
      onConfirm: action,
    })
    await screen.findByRole("dialog", { name: "Delete file?" })
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }))
    flush()
    const queued = api.requestConfirmation({
      title: "Next decision",
      content: "Still waiting.",
      drawerPriority: true,
    })
    expect(screen.getByRole("button", { name: "Processing…" })).toBeDisabled()
    expect(screen.queryByRole("dialog", { name: "Next decision" })).toBeNull()
    fail(new Error("Network unavailable"))
    await screen.findByRole("alert")
    expect(screen.getByRole("button", { name: "Confirm" })).toBeEnabled()
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    flush()
    await screen.findByRole("dialog", { name: "Next decision" })
    api.hideConfirmationDialog()
    await expect(queued).resolves.toBe(false)
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(action).toHaveBeenCalledTimes(1)
  })
})
