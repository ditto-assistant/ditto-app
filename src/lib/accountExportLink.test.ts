import { describe, expect, it } from "vitest"
import {
  accountExportLinkToken,
  captureAccountExportLinkToken,
  forgetAccountExportLinkToken,
  linkTokenFromHash,
} from "./accountExportLink"

function fakeWindow(hash: string, storage?: Partial<Storage>) {
  const items = new Map<string, string>()
  const sessionStorage = {
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => void items.set(k, v),
    removeItem: (k: string) => void items.delete(k),
    ...storage,
  } as Storage
  const replaced: string[] = []
  const win = {
    location: { hash, pathname: "/account-export/abc", search: "" } as Location,
    history: {
      state: null,
      replaceState: (_s: unknown, _t: string, url: string) =>
        void replaced.push(url),
    } as unknown as History,
    sessionStorage,
  }
  return { win, items, replaced, sessionStorage }
}

describe("account export link secret", () => {
  it("reads the secret from the fragment only", () => {
    expect(linkTokenFromHash("#t=secret-1")).toBe("secret-1")
    expect(linkTokenFromHash("t=secret-2")).toBe("secret-2")
    expect(linkTokenFromHash("#other=x")).toBe("")
    expect(linkTokenFromHash("")).toBe("")
  })

  it("keeps it for that export and takes it out of the address bar", () => {
    const { win, replaced, sessionStorage } = fakeWindow("#t=abc-secret")
    captureAccountExportLinkToken("abc", win)
    expect(replaced).toEqual(["/account-export/abc"])
    expect(accountExportLinkToken("abc", sessionStorage)).toBe("abc-secret")
    expect(accountExportLinkToken("other-export", sessionStorage)).toBe("")
  })

  it("leaves a saved secret alone when the URL has none (reload after sign-in)", () => {
    const first = fakeWindow("#t=kept")
    captureAccountExportLinkToken("keep", first.win)
    const reload = fakeWindow("", first.sessionStorage)
    captureAccountExportLinkToken("keep", reload.win)
    expect(reload.replaced).toEqual([])
    expect(accountExportLinkToken("keep", first.sessionStorage)).toBe("kept")
  })

  it("still works in this tab when storage is blocked", () => {
    const blocked = {
      getItem: () => {
        throw new Error("blocked")
      },
      setItem: () => {
        throw new Error("blocked")
      },
      removeItem: () => {
        throw new Error("blocked")
      },
    }
    const { win, sessionStorage } = fakeWindow("#t=in-memory", blocked)
    captureAccountExportLinkToken("mem", win)
    expect(accountExportLinkToken("mem", sessionStorage)).toBe("in-memory")
    forgetAccountExportLinkToken("mem", sessionStorage)
    expect(accountExportLinkToken("mem", sessionStorage)).toBe("")
  })
})
