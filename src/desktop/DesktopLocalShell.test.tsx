import { render, fireEvent, waitFor } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import { AppTranslationProvider } from "@/i18n"
import DesktopLocalShell from "./DesktopLocalShell"

describe("DesktopLocalShell", () => {
  afterEach(() => {
    delete (window as { dittoDesktop?: unknown }).dittoDesktop
    vi.restoreAllMocks()
  })

  it("boots directly into local chat with detected engine badge and inline Ditto Cloud sign-in prompts", async () => {
    const dittoSignIn = vi.fn().mockResolvedValue({
      ok: false,
      code: "cancelled",
    })
    ;(window as { dittoDesktop?: unknown }).dittoDesktop = {
      platform: "electron",
      auth: {
        dittoSignIn,
        cancelDittoSignIn: vi.fn(),
      },
      capabilities: {
        localChatEnv: vi.fn().mockResolvedValue({
          ok: true,
          value: {
            clis: { claude: true, codex: false, t3: true, btcli: true, cursor: false },
            envKeys: [],
            ollamaModels: [],
            engines: [
              {
                id: "cli:claude",
                kind: "cli",
                provider: "claude",
                label: "Claude Code",
                badge: "Claude Code",
                detail: "Local Claude Code CLI + local Turso memories",
              },
              {
                id: "free-trial",
                kind: "free-trial",
                provider: "ditto-router",
                label: "$1 Free Trial (Ditto Router)",
                badge: "$1 Free Trial",
                detail: "Bittensor-first ladder",
              },
            ],
            recommendedEngineId: "cli:claude",
            btcliDetected: true,
            t3Detected: true,
            harnessAvailable: true,
          },
        }),
        localChatHistory: vi.fn().mockResolvedValue({
          ok: true,
          value: { sessions: [], activeSession: null, messages: [] },
        }),
        memoryStatus: vi.fn().mockResolvedValue({
          ok: true,
          value: { stats: {}, roots: [], scanning: false, memoryEngine: true },
        }),
        onEvent: () => () => {},
      },
    }

    const { getByTestId, queryByText } = render(() => (
      <AppTranslationProvider>
        <DesktopLocalShell />
      </AppTranslationProvider>
    ))

    await waitFor(() => {
      expect(getByTestId("local-engine-badge").textContent).toContain(
        "Using Claude Code · Switch"
      )
    })

    // No duplicated OAuth buttons anywhere on the local shell.
    expect(queryByText(/Continue with Google/i)).toBeNull()
    expect(queryByText(/Continue with GitHub/i)).toBeNull()

    // Clicking a Ditto Cloud feature shows the inline prompt with single Sign in with Ditto button.
    await fireEvent.click(getByTestId("cloud-gate-workflows"))
    expect(getByTestId("cloud-feature-inline-prompt").textContent).toContain(
      "Cloud Workflows"
    )
    expect(getByTestId("desktop-sign-in-with-ditto").textContent).toContain(
      "Sign in with Ditto"
    )
  })
})
