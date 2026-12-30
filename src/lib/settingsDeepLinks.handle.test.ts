import { afterEach, expect, it, vi } from "vitest"
import { DITTO_HANDLE_FIELD_ID, openHandleField } from "./settingsDeepLinks"

const requestSettings = vi.hoisted(() => vi.fn())
vi.mock("@/hooks/useHomeScreen", () => ({ requestSettings }))

afterEach(() => {
  // The next press ends the focus hold.
  document.dispatchEvent(new Event("pointerdown"))
  document.body.replaceChildren()
})

function addField() {
  const field = document.createElement("input")
  field.id = DITTO_HANDLE_FIELD_ID
  document.body.append(field)
  return field
}

it("focuses the handle once it mounts, even if a closed dialog gave focus to its opener", async () => {
  const opener = document.createElement("button")
  document.body.append(opener)
  openHandleField()
  expect(requestSettings).toHaveBeenCalledWith("general")
  opener.focus()
  const field = addField()
  await vi.waitFor(() => expect(field).toHaveFocus())

  // The form can mount again when its queries settle.
  field.remove()
  const remounted = addField()
  await vi.waitFor(() => expect(remounted).toHaveFocus())
})

it("leaves focus alone after the person moves on", async () => {
  const other = document.createElement("button")
  document.body.append(other)
  const field = addField()
  openHandleField()
  await vi.waitFor(() => expect(field).toHaveFocus())
  document.dispatchEvent(new Event("pointerdown"))
  other.focus()
  await new Promise(requestAnimationFrame)
  await new Promise(requestAnimationFrame)
  expect(other).toHaveFocus()
})
