import { cleanup, render } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  GITHUB_CALLBACK_CHANNEL_NAME,
  GITHUB_CALLBACK_READY_MESSAGE_TYPE,
  GITHUB_CALLBACK_TARGET_MESSAGE_TYPE,
} from "@/lib/githubOAuth"
import GitHubOAuthCallback from "./GitHubOAuthCallback"

const mocks = vi.hoisted(() => {
  const openerPostMessage = vi.fn()
  return {
    broadcastMessages: [] as unknown[],
    openerPostMessage,
    opener: { postMessage: openerPostMessage } as unknown as Window,
    closeWindow: vi.fn(),
  }
})

class MockBroadcastChannel {
  constructor(public readonly name: string) {}

  postMessage(message: unknown) {
    mocks.broadcastMessages.push({ name: this.name, message })
  }

  close() {}
}

describe("GitHubOAuthCallback", () => {
  beforeEach(() => {
    mocks.broadcastMessages.length = 0
    mocks.openerPostMessage.mockClear()
    mocks.closeWindow.mockClear()
    vi.stubGlobal("BroadcastChannel", MockBroadcastChannel)
    vi.spyOn(window, "close").mockImplementation(mocks.closeWindow)
    Object.defineProperty(window, "opener", {
      configurable: true,
      value: mocks.opener,
    })
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    Object.defineProperty(window, "opener", {
      configurable: true,
      value: null,
    })
    window.history.pushState({}, "", "/")
  })

  it("broadcasts an OAuth result alongside the opener message", () => {
    window.history.pushState(
      {},
      "",
      "/github/callback?code=code-1&state=state-1"
    )

    render(() => <GitHubOAuthCallback />)

    expect(mocks.broadcastMessages).toEqual([
      {
        name: GITHUB_CALLBACK_CHANNEL_NAME,
        message: {
          type: "github-oauth-callback",
          code: "code-1",
          state: "state-1",
          error: null,
          installationId: null,
          setupAction: null,
        },
      },
    ])
  })

  it("includes GitHub App installation details in the return message", () => {
    window.history.pushState(
      {},
      "",
      "/github/callback?installation_id=123&setup_action=install"
    )

    render(() => <GitHubOAuthCallback />)

    expect(mocks.openerPostMessage).toHaveBeenCalledWith(
      {
        type: "github-oauth-callback",
        code: null,
        state: null,
        error: null,
        installationId: "123",
        setupAction: "install",
      },
      window.location.origin
    )
    expect(mocks.openerPostMessage).toHaveBeenCalledWith(
      { type: GITHUB_CALLBACK_READY_MESSAGE_TYPE },
      "*"
    )
    window.dispatchEvent(
      new MessageEvent("message", {
        origin: window.location.origin,
        source: mocks.opener,
        data: { type: GITHUB_CALLBACK_TARGET_MESSAGE_TYPE },
      })
    )

    expect(mocks.openerPostMessage).toHaveBeenCalledWith(
      {
        type: "github-oauth-callback",
        code: null,
        state: null,
        error: null,
        installationId: "123",
        setupAction: "install",
      },
      window.location.origin
    )
  })

  it.each([
    "https://v2.heyditto.ai",
    "https://ditto-app-dev--pr2097-nallen-github-connec-jwu0zev7.web.app",
    "https://staging-app.heyditto.ai",
    "https://pr-3856-app.heyditto.ai",
  ])("returns hosted OAuth results to %s", (returnOrigin) => {
    window.history.pushState(
      {},
      "",
      "/github/callback?code=code-1&state=state-1"
    )

    render(() => <GitHubOAuthCallback />)
    window.dispatchEvent(
      new MessageEvent("message", {
        origin: returnOrigin,
        source: mocks.opener,
        data: { type: GITHUB_CALLBACK_TARGET_MESSAGE_TYPE },
      })
    )

    expect(mocks.openerPostMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "github-oauth-callback",
        code: "code-1",
        state: "state-1",
      }),
      returnOrigin
    )
  })

  it("removes the opener handshake listener when the callback unmounts", () => {
    window.history.pushState(
      {},
      "",
      "/github/callback?code=code-1&state=state-1"
    )
    const view = render(() => <GitHubOAuthCallback />)
    view.unmount()
    mocks.openerPostMessage.mockClear()

    window.dispatchEvent(
      new MessageEvent("message", {
        origin: window.location.origin,
        source: mocks.opener,
        data: { type: GITHUB_CALLBACK_TARGET_MESSAGE_TYPE },
      })
    )

    expect(mocks.openerPostMessage).not.toHaveBeenCalled()
    expect(mocks.closeWindow).not.toHaveBeenCalled()
  })

  it.each([
    "https://attacker.example",
    "https://pr-3856-app.heyditto.ai.attacker.example",
    "https://pr-3856-app.heyditto.ai:444",
  ])("does not return OAuth results to untrusted opener %s", (origin) => {
    window.history.pushState(
      {},
      "",
      "/github/callback?code=code-1&state=state-1"
    )

    render(() => <GitHubOAuthCallback />)
    window.dispatchEvent(
      new MessageEvent("message", {
        origin,
        source: mocks.opener,
        data: { type: GITHUB_CALLBACK_TARGET_MESSAGE_TYPE },
      })
    )

    expect(mocks.openerPostMessage).toHaveBeenCalledTimes(2)
    expect(mocks.closeWindow).not.toHaveBeenCalled()
  })
})
