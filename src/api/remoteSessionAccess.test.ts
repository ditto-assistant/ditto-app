import type { User } from "firebase/auth"
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  getRemoteSessionControl,
  grantRemoteSessionPrompt,
  noRemoteSessionCapabilities,
  RemoteSessionCapabilitiesSchema,
  RemoteSessionControlSchema,
  remoteSessionPath,
  revokeRemoteSessionPrompt,
  submitRemoteSessionTurn,
} from "./remoteSessionAccess"

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: (...args: unknown[]) => mocks.fetch(...args),
}))

const user = { uid: "owner" } as User
const target = {
  threadId: "external:inference-visible",
  graphKgId: "app_graph_owner",
  controlId: "native-launcher-alias",
}

beforeEach(() => mocks.fetch.mockReset())

describe("explicit remote session scope", () => {
  it("binds the visible thread, graph and launcher alias on every request", async () => {
    expect(remoteSessionPath(target)).toBe(
      "/api/v5/sessions/external%3Ainference-visible?graphKgId=app_graph_owner&controlId=native-launcher-alias"
    )
    mocks.fetch.mockResolvedValue({ status: "delivered", turnId: "turn" })
    const params = { text: "One prompt", attachmentIds: [] }
    await submitRemoteSessionTurn(target, params, user)
    expect(mocks.fetch).toHaveBeenCalledWith(
      remoteSessionPath(target, "/turns"),
      expect.anything(),
      { method: "POST", body: params, user }
    )
  })

  it("sends an explicit empty graph for Main rather than dropping scope", () => {
    const url = new URL(
      remoteSessionPath({ ...target, graphKgId: "" }),
      "https://example.test"
    )
    expect(url.searchParams.has("graphKgId")).toBe(true)
    expect(url.searchParams.get("graphKgId")).toBe("")
    expect(url.searchParams.get("controlId")).toBe(target.controlId)
  })

  it.each(["threadId", "graphKgId", "controlId"] as const)(
    "rejects a returned %s mismatch without an unscoped retry",
    async (field) => {
      mocks.fetch.mockResolvedValue({ ...target, [field]: "foreign" })
      await expect(getRemoteSessionControl(target, user)).rejects.toThrow(
        "Remote session is unavailable"
      )
      expect(mocks.fetch).toHaveBeenCalledTimes(1)
    }
  )

  it("retains the captured authentication principal and cancellation signal", async () => {
    const controller = new AbortController()
    mocks.fetch.mockResolvedValue(target)
    await getRemoteSessionControl(target, user, controller.signal)
    expect(mocks.fetch).toHaveBeenCalledWith(
      remoteSessionPath(target),
      expect.anything(),
      { user, signal: controller.signal }
    )
  })

  it("grants and revokes only an immutable selected UID on the exact session", async () => {
    mocks.fetch.mockResolvedValue(undefined)
    await grantRemoteSessionPrompt(target, "selected/uid", user)
    await revokeRemoteSessionPrompt(target, "selected/uid", user)
    expect(
      mocks.fetch.mock.calls.map(([url, , options]) => [url, options])
    ).toEqual([
      [
        remoteSessionPath(target, "/access/selected%2Fuid"),
        { method: "PUT", body: {}, user },
      ],
      [
        remoteSessionPath(target, "/access/selected%2Fuid"),
        { method: "DELETE", user },
      ],
    ])
  })
})

describe("server capabilities", () => {
  it("keeps an explicitly denied shell parseable without device details", () => {
    const result = RemoteSessionControlSchema.parse({
      ...target,
      placement: null,
      capabilities: noRemoteSessionCapabilities,
      permissionReason: "not_shared",
    })
    expect(result.placement).toEqual({ kind: "none" })
    expect(result.host).toBeUndefined()
    expect(result.pendingPrompt).toBeUndefined()
    expect(result.capabilities.canPrompt).toBe(false)
  })

  it.each([undefined, {}, { canPrompt: true }, { canPrompt: "true" }])(
    "denies missing or malformed capability objects",
    (value) => {
      expect(RemoteSessionCapabilitiesSchema.parse(value)).toEqual(
        noRemoteSessionCapabilities
      )
    }
  )

  it("keeps a prompt-only grant separate from all owner operations", () => {
    expect(
      RemoteSessionCapabilitiesSchema.parse({
        ...noRemoteSessionCapabilities,
        canPrompt: true,
      })
    ).toEqual({ ...noRemoteSessionCapabilities, canPrompt: true })
  })
})
