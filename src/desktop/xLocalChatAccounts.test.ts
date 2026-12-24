import { afterEach, describe, expect, it } from "vitest"
import { composerMentionDisplayToken } from "@/lib/contextMentions"
import { xLocalConnectedAccountHints } from "@/lib/xLocalAuth"
import { resolveContextMentionDisplay } from "@/lib/contextMentionPresentation"
import {
  LOCAL_X_MENTION_ID,
  localXMentionOptions,
} from "@/lib/localXMentionOption"
import {
  clearXLocalChatAccounts,
  publishXLocalChatAccounts,
  withXLocalChatAccountsMetadata,
  xLocalChatAccounts,
} from "./xLocalChatAccounts"

const identityT = ((key: string, vars?: Record<string, string>) =>
  key.replace(
    /\{\{(\w+)\}\}/g,
    (_, name: string) => vars?.[name] ?? ""
  )) as never

const account = (id: string, username: string, name = "") => ({
  id,
  username,
  name,
})

describe("xLocalConnectedAccountHints", () => {
  it("reports nothing for a disconnected Desktop", () => {
    expect(
      xLocalConnectedAccountHints({
        connected: false,
        account: account("1", "a"),
      })
    ).toEqual([])
    expect(xLocalConnectedAccountHints(null)).toEqual([])
  })

  it("reports every connected account once, without non-public fields", () => {
    expect(
      xLocalConnectedAccountHints({
        connected: true,
        account: null,
        accounts: [
          {
            ...account("11", "peyton", "Peyton"),
            profileImageUrl: "https://x",
          },
          account("42", "id:42"),
          account("11", "peyton"),
          account("not-a-number", "bad"),
        ],
      })
    ).toEqual([
      { app: "x", id: "11", username: "peyton", name: "Peyton" },
      { app: "x", id: "42" },
    ])
  })
})

describe("Desktop X accounts in chat", () => {
  afterEach(() => clearXLocalChatAccounts())

  it("names every connected account on the composer's X entry", () => {
    publishXLocalChatAccounts("uid-1", [
      { app: "x", id: "11", username: "peyton" },
      { app: "x", id: "42", username: "id:42" },
    ])
    const [entry] = localXMentionOptions(xLocalChatAccounts("uid-1"), identityT)
    expect(entry.detail).toBe(
      "@peyton, X account ID 42 · connected on this computer"
    )
    // Picked, it reads apart from a cloud X app's "@X" in the composer.
    expect(entry.label).toBe("X")
    expect(composerMentionDisplayToken(entry.displayLabel)).toBe(
      "@X on this computer"
    )
    expect(localXMentionOptions([], identityT)).toEqual([])
  })

  it("reads nothing without a signed-in uid", () => {
    publishXLocalChatAccounts("uid-1", [{ app: "x", id: "11" }])
    expect(xLocalChatAccounts(undefined)).toEqual([])
    expect(xLocalChatAccounts("")).toEqual([])
    expect(xLocalChatAccounts("uid-2")).toEqual([])
    expect(
      withXLocalChatAccountsMetadata(
        { custom: "keep", localConnectedAccounts: [{ app: "x", id: "11" }] },
        undefined
      )
    ).toEqual({ custom: "keep" })
    expect(xLocalChatAccounts("uid-1")).toHaveLength(1)
  })

  it("replaces a stale account list carried in queued metadata", () => {
    publishXLocalChatAccounts("uid-1", [{ app: "x", id: "11" }])
    expect(
      withXLocalChatAccountsMetadata(
        { custom: "keep", localConnectedAccounts: [{ app: "x", id: "99" }] },
        "uid-1"
      )
    ).toEqual({
      custom: "keep",
      localConnectedAccounts: [{ app: "x", id: "11" }],
    })
    // After disconnect, a queued turn never re-sends the old account.
    clearXLocalChatAccounts("uid-1")
    expect(
      withXLocalChatAccountsMetadata(
        { custom: "keep", localConnectedAccounts: [{ app: "x", id: "11" }] },
        "uid-1"
      )
    ).toEqual({ custom: "keep" })
    expect(
      withXLocalChatAccountsMetadata(
        { localConnectedAccounts: [{ app: "x", id: "11" }] },
        "uid-1"
      )
    ).toBeUndefined()
  })
})

describe("a sent @X mention", () => {
  it("keeps the picker's X label and icon", () => {
    const display = resolveContextMentionDisplay("app", LOCAL_X_MENTION_ID)
    const generic = resolveContextMentionDisplay("app", "not-a-known-app")
    expect(display.label).toBe("X")
    expect(display.iconMarkup).not.toBe(generic.iconMarkup)
  })
})
