import { afterEach, expect, it } from "vitest"
import { forgetAccountDrafts } from "@/lib/draftSessionRetention"
import {
  rememberActionDraftRecovery,
  takeActionDraftRecoveries,
  type ActionDraftRecovery,
} from "./actionDraftRecovery"

const snapshot = (): ActionDraftRecovery => ({
  identity: JSON.stringify(["account-a", "main", "thread-one", "chat"]),
  uid: "account-a",
  draft: "private draft",
  placed: "card response",
  images: ["image-a"],
  documents: [new File(["data"], "notes.pdf", { type: "application/pdf" })],
  audios: [],
  mentions: [],
})

afterEach(() => forgetAccountDrafts("account-a"))

it("keeps an orphaned draft and attachments only for its matching surface", () => {
  const saved = snapshot()
  rememberActionDraftRecovery(saved)
  expect(takeActionDraftRecoveries("different account or thread")).toEqual([])
  const event = new Event("beforeunload", { cancelable: true })
  window.dispatchEvent(event)
  expect(event.defaultPrevented).toBe(true)
  expect(takeActionDraftRecoveries(saved.identity)).toEqual([saved])
  expect(takeActionDraftRecoveries(saved.identity)).toEqual([])
  const after = new Event("beforeunload", { cancelable: true })
  window.dispatchEvent(after)
  expect(after.defaultPrevented).toBe(false)
})

it("forgets an orphaned snapshot on removal of its owner", () => {
  const saved = snapshot()
  rememberActionDraftRecovery(saved)
  forgetAccountDrafts("account-b")
  forgetAccountDrafts("account-a")
  expect(takeActionDraftRecoveries(saved.identity)).toEqual([])
})
