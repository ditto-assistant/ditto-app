import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, expect, it, vi } from "vitest"

// The title's live props, so the test can read them the way a late update does.
const titles = vi.hoisted(() => [] as object[])
vi.mock("@/components/ui/dialog", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/ui/dialog")>()
  return {
    ...actual,
    DialogTitle: (props: Parameters<typeof actual.DialogTitle>[0]) => {
      titles.push(props)
      return <actual.DialogTitle {...props} />
    },
  }
})

import {
  ConfirmationDialogProvider,
  useConfirmationDialog,
} from "./useConfirmationDialog"

afterEach(() => {
  cleanup()
  titles.length = 0
  document.body.innerHTML = ""
})

it("can still be read after its answer, when a pending page change updates it late", async () => {
  let api!: ReturnType<typeof useConfirmationDialog>
  const Capture = () => {
    api = useConfirmationDialog()
    return null
  }
  render(() => (
    <ConfirmationDialogProvider>
      <Capture />
    </ConfirmationDialogProvider>
  ))
  const ask = (title: string) =>
    api.requestConfirmation({
      title,
      content: "Your unsaved changes will be discarded.",
      confirmLabel: "Discard changes",
      variant: "destructive",
    })

  const answer = ask("Discard unsaved changes?")
  fireEvent.click(
    await screen.findByRole("button", { name: "Discard changes" })
  )
  await expect(answer).resolves.toBe(true)
  await vi.waitFor(() => expect(api.config()).toBeNull())

  expect(titles).not.toHaveLength(0)
  expect(titles.map((props) => Reflect.get(props, "children"))).toEqual(
    titles.map(() => "Discard unsaved changes?")
  )

  // The next question shows its own text, not the last one's.
  void ask("Delete this file?")
  await screen.findByRole("dialog", { name: "Delete this file?" })
})

it("says what a failed action's own message says, and can be retried (DITTO-5313)", async () => {
  let api!: ReturnType<typeof useConfirmationDialog>
  const Capture = () => {
    api = useConfirmationDialog()
    return null
  }
  render(() => (
    <ConfirmationDialogProvider>
      <Capture />
    </ConfirmationDialogProvider>
  ))
  const onConfirm = vi
    .fn<() => Promise<void>>()
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce(undefined)
  api.showConfirmationDialog({
    title: "Delete this agent?",
    content: "This can't be undone.",
    confirmLabel: "Delete forever",
    onConfirm,
    failureMessage: (error) => `Not deleted: ${(error as Error).message}`,
  })
  fireEvent.click(await screen.findByRole("button", { name: "Delete forever" }))
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Not deleted: offline"
  )
  fireEvent.click(screen.getByRole("button", { name: "Delete forever" }))
  await vi.waitFor(() => expect(api.config()).toBeNull())
  expect(onConfirm).toHaveBeenCalledTimes(2)
})
