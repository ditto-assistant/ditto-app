import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  beginChatGPTSignIn,
  forgetChatGPTLink,
  readChatGPTLink,
  rememberChatGPTLink,
  takeChatGPTReturn,
} from "@/lib/chatgptSignIn"

const mocks = vi.hoisted(() => ({ start: vi.fn() }))
vi.mock("@/api/chatgptAuth", () => ({ startChatGPTAuth: mocks.start }))

const callback = (query: string) =>
  new URL(`https://app.heyditto.ai/auth/openai/callback?${query}`)
const assign = vi.fn()

beforeEach(() => {
  sessionStorage.clear()
  localStorage.clear()
  mocks.start.mockResolvedValue({
    authorizationUrl: "https://auth.openai.com/authorize",
    browserToken: "browser-token",
  })
  vi.stubGlobal("location", { origin: "https://app.heyditto.ai", assign })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  vi.clearAllMocks()
})

describe("Sign in with ChatGPT round trip", () => {
  it("keeps the browser token for the return and hands it out once", async () => {
    await beginChatGPTSignIn("/device?code=1")
    expect(mocks.start).toHaveBeenCalledWith(
      "https://app.heyditto.ai/auth/openai/callback"
    )
    expect(assign).toHaveBeenCalledWith("https://auth.openai.com/authorize")

    const url = callback("code=c&state=s")
    expect(takeChatGPTReturn(url)).toEqual({
      kind: "approved",
      code: "c",
      state: "s",
      browserToken: "browser-token",
    })
    expect(takeChatGPTReturn(url)).toEqual({ kind: "invalid" })
  })

  it("refuses a callback link this browser did not start, even one carrying a token", () => {
    expect(
      takeChatGPTReturn(callback("code=c&state=s&browserToken=attacker"))
    ).toEqual({ kind: "invalid" })
  })

  it("refuses a sign-in the backend has already forgotten", async () => {
    vi.useFakeTimers()
    await beginChatGPTSignIn("/")
    vi.advanceTimersByTime(10 * 60_000)
    expect(takeChatGPTReturn(callback("code=c&state=s"))).toEqual({
      kind: "invalid",
    })
  })

  it("tells a cancelled approval from a broken one", async () => {
    await beginChatGPTSignIn("/")
    expect(takeChatGPTReturn(callback("error=access_denied"))).toEqual({
      kind: "cancelled",
    })
    await beginChatGPTSignIn("/")
    expect(takeChatGPTReturn(callback("error=server_error"))).toEqual({
      kind: "invalid",
    })
  })

  it("leaves other pages alone", async () => {
    await beginChatGPTSignIn("/")
    expect(
      takeChatGPTReturn(new URL("https://app.heyditto.ai/login?code=c&state=s"))
    ).toBeNull()
  })

  it("never leaves for OpenAI when the token cannot be kept", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("storage disabled")
    })
    await expect(beginChatGPTSignIn("/")).rejects.toThrow("storage disabled")
    expect(assign).not.toHaveBeenCalled()
    vi.restoreAllMocks()
  })

  it("remembers a pending link until it is forgotten", () => {
    const link = { mergeToken: "merge", maskedEmail: "p***@example.com" }
    rememberChatGPTLink(link)
    expect(readChatGPTLink()).toEqual(link)
    forgetChatGPTLink()
    expect(readChatGPTLink()).toBeNull()
  })
})
