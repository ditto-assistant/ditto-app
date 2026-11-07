import type { User } from "firebase/auth"
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  getRemoteSessionControl,
  grantRemoteSessionControl,
  noRemoteSessionCapabilities,
  normalizeTrustedSessionText,
  RemoteSessionCapabilitiesSchema,
  RemoteSessionControlSchema,
  remoteSessionPath,
  revokeRemoteSessionControl,
  submitRemoteSessionTurn,
  validTrustedSessionText,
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
    await grantRemoteSessionControl(target, "selected/uid", user)
    await revokeRemoteSessionControl(target, "selected/uid", user)
    expect(
      mocks.fetch.mock.calls.map(([url, , options]) => [url, options])
    ).toEqual([
      [
        remoteSessionPath(target, "/access/selected%2Fuid"),
        { method: "PUT", body: { action: "remote_session.control" }, user },
      ],
      [
        remoteSessionPath(target, "/access/selected%2Fuid"),
        { method: "DELETE", user },
      ],
    ])
  })
})

describe("server capabilities", () => {
  it("retains the session lifecycle status in the scoped response", () => {
    const result = RemoteSessionControlSchema.parse({
      ...target,
      placement: { kind: "local" },
      capabilities: noRemoteSessionCapabilities,
      permissionReason: "owner",
      status: "closed",
    })
    expect(result.status).toBe("closed")
  })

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

describe("trusted terminal text syntax", () => {
  it.each([
    "  /compact",
    "\t!whoami",
    "\n$command",
    "text\u001b[A",
    "text\rmore",
    "text\u007f",
    "text\u0085more",
  ])("rejects terminal syntax or control bytes: %j", (value) => {
    expect(validTrustedSessionText(value)).toBe(false)
  })
  it.each([
    "1",
    "yes",
    "Please fix this",
    "first\nsecond\tcolumn",
    "first\r\nsecond",
    "See /tmp/example",
  ])(
    "allows ordinary trusted text without claiming native-dialog isolation: %j",
    (value) => {
      expect(validTrustedSessionText(value)).toBe(true)
    }
  )
  it("normalizes CRLF without silently accepting a bare carriage return", () => {
    expect(normalizeTrustedSessionText("one\r\ntwo\rthree")).toBe(
      "one\ntwo\rthree"
    )
  })
})

describe("exact-session prompt delivery capabilities", () => {
  const owner = {
    ...noRemoteSessionCapabilities,
    canPrompt: true,
    canInterrupt: true,
  }
  it("retains legacy Stop while new actions remain unadvertised", () => {
    const parsed = RemoteSessionCapabilitiesSchema.parse(owner)
    expect(parsed.canInterrupt).toBe(true)
    expect(parsed.promptDelivery).toBeUndefined()
  })
  it("preserves independent queue/steer/interrupt declarations and defaults absent native scheduling", () => {
    const parsed = RemoteSessionCapabilitiesSchema.parse({
      ...owner,
      promptDelivery: { queue: true, steer: true, interrupt: true },
    })
    expect(parsed.promptDelivery).toEqual({
      queue: true,
      steer: true,
      interrupt: true,
      nativeScheduling: false,
    })
  })
  it("honestly represents Channels native scheduling without guaranteed queue or steering", () => {
    const parsed = RemoteSessionCapabilitiesSchema.parse({
      ...owner,
      canInterrupt: false,
      promptDelivery: {
        queue: false,
        steer: false,
        interrupt: false,
        nativeScheduling: true,
      },
    })
    expect(parsed.promptDelivery).toEqual({
      queue: false,
      steer: false,
      interrupt: false,
      nativeScheduling: true,
    })
    expect(parsed.canInterrupt).toBe(false)
  })
  it.each([
    null,
    true,
    { queue: "true", steer: true, interrupt: true },
    { steer: true },
  ])(
    "fails closed for malformed new actions without losing valid legacy controls: %j",
    (promptDelivery) => {
      const parsed = RemoteSessionCapabilitiesSchema.parse({
        ...owner,
        promptDelivery,
      })
      expect(parsed.promptDelivery).toBeUndefined()
      expect(parsed.canPrompt).toBe(true)
      expect(parsed.canInterrupt).toBe(true)
    }
  )
  it("forwards a typed scheduling request with the existing exact target and captured user", async () => {
    mocks.fetch.mockResolvedValue({ turnId: "steered", status: "delivered" })
    const params = {
      text: "Change direction",
      attachmentIds: [],
      kind: "prompt" as const,
      deliveryMode: "steer" as const,
    }
    await submitRemoteSessionTurn(target, params, user)
    expect(mocks.fetch).toHaveBeenCalledWith(
      remoteSessionPath(target, "/turns"),
      expect.anything(),
      { method: "POST", body: params, user }
    )
  })
})
