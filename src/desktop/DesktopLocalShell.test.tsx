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
    const t3ListThreads = vi.fn().mockResolvedValue({
      ok: true,
      value: { threads: [{ id: "thr-42", title: "Ship desktop T3", state: "idle" }] },
    })
    const t3StartThread = vi.fn().mockResolvedValue({
      ok: true,
      value: { id: "thr-43" },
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
        t3ListThreads,
        t3StartThread,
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
    const inlinePrompt = getByTestId("cloud-feature-inline-prompt")
    expect(inlinePrompt.textContent).toContain("Cloud Workflows")
    expect(inlinePrompt.textContent).toContain("Sign in with Ditto")

    // Native T3 Code CLI panel appears when t3Detected is true and dispatches tasks.
    await waitFor(() => {
      expect(getByTestId("desktop-t3-panel").textContent).toContain(
        "Ship desktop T3"
      )
    })
    const t3Input = getByTestId("t3-dispatch-input") as HTMLInputElement
    await fireEvent.input(t3Input, {
      target: { value: "Refactor local chat tests" },
    })
    await fireEvent.click(getByTestId("t3-dispatch-submit"))
    await waitFor(() => {
      expect(t3StartThread).toHaveBeenCalledWith("local", {
        message: "Refactor local chat tests",
      })
    })
  })

  it("concatenates delta-only chunks and cancels the original running session when switching sessions", async () => {
    const handlerRef: {
      current: ((event: Record<string, unknown>) => void) | null
    } = { current: null }
    let resolveSend!: (value: unknown) => void
    const localChatSend = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveSend = resolve
        })
    )
    const localChatCancel = vi.fn().mockResolvedValue({ ok: true, value: true })
    ;(window as { dittoDesktop?: unknown }).dittoDesktop = {
      platform: "electron",
      auth: {
        dittoSignIn: vi.fn(),
        cancelDittoSignIn: vi.fn(),
      },
      capabilities: {
        localChatEnv: vi.fn().mockResolvedValue({
          ok: true,
          value: {
            clis: { claude: true, codex: false, t3: false, btcli: false, cursor: false },
            envKeys: [],
            ollamaModels: [],
            engines: [
              {
                id: "cli:claude",
                kind: "cli",
                provider: "claude",
                label: "Claude Code",
                badge: "Claude Code",
                detail: "Local Claude Code CLI",
              },
            ],
            recommendedEngineId: "cli:claude",
            btcliDetected: false,
            t3Detected: false,
            harnessAvailable: true,
          },
        }),
        localChatHistory: vi.fn().mockResolvedValue({
          ok: true,
          value: {
            sessions: [
              {
                session_id: "session-a",
                title: "Session A",
                engine_id: "cli:claude",
                created_at: "2026-11-24T00:00:00Z",
                updated_at: "2026-11-24T00:00:00Z",
              },
              {
                session_id: "session-b",
                title: "Session B",
                engine_id: "cli:claude",
                created_at: "2026-11-24T00:00:00Z",
                updated_at: "2026-11-24T00:00:00Z",
              },
            ],
            activeSession: "session-a",
            messages: [],
          },
        }),
        localChatSend,
        localChatCancel,
        memoryStatus: vi.fn().mockResolvedValue({
          ok: true,
          value: { stats: {}, roots: [], scanning: false, memoryEngine: true },
        }),
        onEvent: (cb: (event: Record<string, unknown>) => void) => {
          handlerRef.current = cb
          return () => {
            handlerRef.current = null
          }
        },
      },
    }

    const { getByLabelText, getByPlaceholderText, getByText } = render(() => (
      <AppTranslationProvider>
        <DesktopLocalShell />
      </AppTranslationProvider>
    ))

    await waitFor(() => {
      expect(getByText("Session A")).toBeTruthy()
      expect(getByText("Session B")).toBeTruthy()
    })

    const textarea = getByPlaceholderText("Ask Ditto anything locally…")
    await fireEvent.input(textarea, { target: { value: "Hello" } })
    await fireEvent.click(getByLabelText("Send message"))

    await waitFor(() => {
      expect(localChatSend).toHaveBeenCalledTimes(1)
    })

    handlerRef.current?.({
      scope: "local-chat",
      type: "delta",
      runId: "run-1",
      sessionId: "session-a",
      delta: "Hello ",
    })
    handlerRef.current?.({
      scope: "local-chat",
      type: "delta",
      runId: "run-1",
      sessionId: "session-a",
      delta: "world!",
    })

    await waitFor(() => {
      expect(getByText("Hello world!")).toBeTruthy()
    })

    // Switch sidebar to Session B while Session A is still streaming, then Stop.
    await fireEvent.click(getByText("Session B"))
    await fireEvent.click(getByLabelText("Stop generating"))

    expect(localChatCancel).toHaveBeenCalledWith("local", "session-a")
    resolveSend({
      ok: true,
      value: {
        runId: "run-1",
        sessionId: "session-a",
        userMessage: {
          id: "u1",
          session_id: "session-a",
          role: "user",
          content: "Hello",
          engine_id: "cli:claude",
          created_at: "2026-11-24T00:00:00Z",
        },
        assistantMessage: null,
        recalledCount: 0,
        cancelled: true,
      },
    })
  })
})
