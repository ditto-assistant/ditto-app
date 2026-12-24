/// <reference lib="dom" />
import { cleanup, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { JSX } from "@solidjs/web"
import OnboardingApp from "./OnboardingApp"

// The gate itself is covered by ConsentGate.test.tsx. Here it is a marker, so
// the test reads which routes of the slim /mcp and /connect shell sit behind it
// (DITTO-2772).
vi.mock("@/components/onboarding/ConsentGate", () => ({
  default: (props: { children: JSX.Element }) => (
    <div data-testid="consent-gate">{props.children}</div>
  ),
}))
vi.mock("@/hooks/useAIDataConsent", () => ({
  AIDataConsentProvider: (props: { children: JSX.Element }) => (
    <>{props.children}</>
  ),
}))
vi.mock("@/hooks/useProfileNameSync", () => ({
  ProfileNameSync: () => null,
}))
vi.mock("@/hooks/AuthenticatedRoute", () => ({
  default: (props: { children: JSX.Element }) => <>{props.children}</>,
}))
vi.mock("@/components/ui/Layout", () => ({
  default: (props: { children: JSX.Element }) => <>{props.children}</>,
}))
vi.mock("@/components/ui/loading/PageLoader", () => ({ default: () => null }))
vi.mock("@/lib/updateService", () => ({ markAppBooted: vi.fn() }))
vi.mock("@/components/Login", () => ({ default: () => <p>screen:login</p> }))
vi.mock("@/screens/MCPSettings", () => ({
  default: (props: { autoOpenCreate?: boolean }) => (
    <p>{props.autoOpenCreate ? "screen:mcp-newkey" : "screen:mcp"}</p>
  ),
}))
vi.mock("@/screens/OpenClawConnect", () => ({
  default: () => <p>screen:openclaw</p>,
}))
vi.mock("@/screens/HermesConnect", () => ({
  default: () => <p>screen:hermes</p>,
}))
vi.mock("@/screens/ClaudeConnect", () => ({
  default: () => <p>screen:claude</p>,
}))
vi.mock("@/screens/SlackLinkScreen", () => ({
  default: () => <p>screen:slack-link</p>,
}))
vi.mock("@/screens/DiscordLinkScreen", () => ({
  default: () => <p>screen:discord-link</p>,
}))
vi.mock("@/screens/ConnectorOAuthCallback", () => ({
  default: () => <p>screen:connector-oauth</p>,
}))
vi.mock("@/screens/DesktopSignInHandoff", () => ({
  default: () => <p>screen:desktop-sign-in</p>,
}))

async function renderAt(path: string, marker: string) {
  window.history.replaceState({}, "", path)
  render(() => <OnboardingApp />)
  return screen.findByText(marker)
}

describe("OnboardingApp consent wiring", () => {
  afterEach(() => cleanup())

  it.each([
    ["/mcp", "screen:mcp"],
    ["/mcp/newkey", "screen:mcp-newkey"],
    ["/connect/openclaw", "screen:openclaw"],
    ["/connect/hermes", "screen:hermes"],
    ["/connect/claude", "screen:claude"],
    ["/connect/slack-link?token=t", "screen:slack-link"],
    ["/connect/discord-link?token=t", "screen:discord-link"],
    ["/connect/oauth/slack?code=c&state=s", "screen:connector-oauth"],
  ])("puts %s behind the consent step", async (path, marker) => {
    const page = await renderAt(path, marker)
    expect(page.closest('[data-testid="consent-gate"]')).not.toBeNull()
  })

  it("leaves the desktop sign-in handoff and sign-in itself ungated", async () => {
    // The handoff never signs this browser in; the desktop app it hands the
    // credential to runs the full app and its own consent gate.
    const handoff = await renderAt(
      "/oauth/desktop-sign-in?provider=google",
      "screen:desktop-sign-in"
    )
    expect(handoff.closest('[data-testid="consent-gate"]')).toBeNull()
    cleanup()
    const login = await renderAt("/login", "screen:login")
    expect(login.closest('[data-testid="consent-gate"]')).toBeNull()
  })
})
