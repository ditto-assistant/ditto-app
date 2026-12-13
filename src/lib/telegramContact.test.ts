import { expect, it } from "vitest"
import { ConnectionSchema } from "@/api/connectors"
import type { Session } from "@/api/sessions"
import { telegramContact } from "./telegramContact"

const login = ConnectionSchema.parse({
  provider: "telegram",
  id: "login",
  accountBinding: "personal",
  status: "active",
  displayName: "Work",
  capabilities: { canSend: true, sendMode: "user" },
})
const dm = {
  id: "thread",
  type: "external",
  title: "Helper",
  status: "active",
  metadata: { provider: "telegram", threadId: "user:123", threadKind: "dm" },
} as Session

it("keeps an explicit label across renames only for the same owner, login, and DM", () => {
  const contact = telegramContact("owner", dm, [login])!
  expect(contact.digest).toMatch(/^[0-9a-f]{64}$/)
  expect(
    telegramContact("owner", { ...dm, title: "New" }, [login])?.digest
  ).toBe(contact.digest)
  for (const other of [
    telegramContact("other", dm, [login]),
    telegramContact("owner", { ...dm, kgID: "other" }, [login]),
    telegramContact("owner", dm, [{ ...login, accountBinding: "another" }]),
    telegramContact(
      "owner",
      { ...dm, metadata: { ...dm.metadata, threadId: "user:456" } },
      [login]
    ),
  ])
    expect(other?.digest).not.toBe(contact.digest)
  localStorage.setItem(contact.legacyKey, "1")
  expect(contact.localOnly()).toBe(true)
  contact.forgetLocal()
  expect(contact.localOnly()).toBe(false)
})

it("never guesses between accounts or treats a group, stale login or webhook as personal", () => {
  expect(
    telegramContact("owner", dm, [login, { ...login, id: "other" }])
  ).toBeUndefined()
  for (const metadata of [
    { threadId: "chat:123" },
    { threadKind: "group" },
    { connectionID: "other" },
    { accountBinding: "stale" },
  ]) {
    expect(
      telegramContact(
        "owner",
        { ...dm, metadata: { ...dm.metadata, ...metadata } },
        [login]
      )
    ).toBeUndefined()
  }
  for (const account of [
    { ...login, accountBinding: "" },
    { ...login, needsReconnect: true },
    {
      ...login,
      capabilities: { ...login.capabilities!, sendMode: "webhook" as const },
    },
  ]) {
    expect(telegramContact("owner", dm, [account])).toBeUndefined()
  }
})
