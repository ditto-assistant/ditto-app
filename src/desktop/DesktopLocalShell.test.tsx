import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { flush } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import { AppTranslationProvider } from "@/i18n"
import DesktopLocalShell from "./DesktopLocalShell"

describe("DesktopLocalShell", () => {
  afterEach(() => {
    delete (window as { dittoDesktop?: unknown }).dittoDesktop
    window.localStorage.removeItem("ditto.desktop.localSidebarCollapsed")
    document.getElementById("toast-root")?.remove()
    vi.restoreAllMocks()
  })

  it("boots directly into local chat with detected engine badge and inline Ditto Cloud sign-in prompts", async () => {
    const dittoSignIn = vi.fn().mockResolvedValue({
      ok: false,
      code: "cancelled",
    })
    const t3ListThreads = vi.fn().mockResolvedValue({
      ok: true,
      value: {
        threads: [{ id: "thr-42", title: "Ship desktop T3", state: "idle" }],
      },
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
            clis: {
              claude: true,
              codex: false,
              t3: true,
              btcli: true,
              cursor: false,
            },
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
            clis: {
              claude: true,
              codex: false,
              t3: false,
              btcli: false,
              cursor: false,
            },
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

    const {
      getByLabelText,
      getByPlaceholderText,
      getByRole,
      getByText,
      queryByLabelText,
    } = render(() => (
      <AppTranslationProvider>
        <DesktopLocalShell />
      </AppTranslationProvider>
    ))

    await waitFor(() => {
      expect(getByRole("button", { name: "Session A" })).toBeTruthy()
      expect(getByRole("button", { name: "Session B" })).toBeTruthy()
    })

    const textarea = getByPlaceholderText("Ask Ditto anything locally…")
    await fireEvent.input(textarea, { target: { value: "Hello" } })
    await fireEvent.click(getByLabelText("Send message"))

    await waitFor(() => {
      expect(localChatSend).toHaveBeenCalledTimes(1)
    })

    // Thinking indicator shows for the sending session before the first delta.
    expect(queryByLabelText("Ditto is thinking")).toBeTruthy()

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

    // Switch sidebar to Session B while Session A is still streaming: Session B must not show a thinking bubble.
    await fireEvent.click(getByText("Session B"))
    expect(queryByLabelText("Ditto is thinking")).toBeNull()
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

  it("uses universal Studio shell, ComposerFrame, collapsible rail, and renders assistant markdown", async () => {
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
            clis: {
              claude: true,
              codex: false,
              t3: true,
              btcli: false,
              cursor: false,
            },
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
            btcliDetected: false,
            t3Detected: true,
            harnessAvailable: true,
          },
        }),
        localChatHistory: vi.fn().mockResolvedValue({
          ok: true,
          value: {
            sessions: [
              {
                session_id: "session-md",
                title: "First desktop chat",
                engine_id: "cli:claude",
                created_at: "2026-11-25T10:00:00Z",
                updated_at: "2026-11-25T10:00:00Z",
              },
            ],
            activeSession: "session-md",
            messages: [
              {
                id: "m-user",
                session_id: "session-md",
                role: "user",
                content:
                  "Hey this is my first time using Ditto on the desktop.",
                engine_id: "cli:claude",
                created_at: "2026-11-25T10:00:00Z",
              },
              {
                id: "m-assistant",
                session_id: "session-md",
                role: "assistant",
                content:
                  "Welcome to Ditto!\n\n- **Remembering things across chats.** Kept privately.\n- **Code:** writing features.",
                engine_id: "cli:claude",
                created_at: "2026-11-25T10:00:01Z",
              },
            ],
          },
        }),
        memoryStatus: vi.fn().mockResolvedValue({
          ok: true,
          value: { stats: {}, roots: [], scanning: false, memoryEngine: true },
        }),
        t3ListThreads: vi.fn().mockResolvedValue({
          ok: true,
          value: { threads: [] },
        }),
        onEvent: () => () => {},
      },
    }

    const { container, getByLabelText, getByTestId } = render(() => (
      <AppTranslationProvider>
        <DesktopLocalShell />
      </AppTranslationProvider>
    ))

    const shell = getByTestId("desktop-local-shell")
    expect(shell.classList.contains("product-shell")).toBe(true)
    expect(shell.classList.contains("studio-shell")).toBe(true)
    expect(shell.getAttribute("data-app-shell")).toBe("v2")

    // Uses universal ComposerFrame and desktop Studio header.
    expect(
      container.querySelector(".composer-frame.composer-form-body")
    ).toBeTruthy()
    expect(
      container.querySelector(".shell-header[data-device='desktop']")
    ).toBeTruthy()

    // Assistant message renders rich Markdown inside .chat-answer-bubble instead of raw "**" tokens.
    await waitFor(() => {
      const bubble = container.querySelector(".chat-answer-bubble")
      expect(bubble).toBeTruthy()
      const strongs = Array.from(bubble!.querySelectorAll("strong")).map(
        (el) => el.textContent
      )
      expect(strongs).toContain("Remembering things across chats.")
      expect(strongs).toContain("Code:")
      expect(bubble!.textContent).not.toContain("**")
    })

    // Sidebar toggle collapses the paned sidebar into the universal Studio icon rail.
    const toggle = getByLabelText("Collapse sidebar")
    await fireEvent.click(toggle)
    expect(shell.classList.contains("is-desktop-icon-rail")).toBe(true)
    expect(container.querySelector(".studio-rail")).toBeTruthy()

    // Engine badge opens the universal DropdownMenu picker and switches engines.
    const badge = getByTestId("local-engine-badge")
    expect(badge.textContent).toContain("Using Claude Code · Switch")
    fireEvent.pointerDown(badge, { button: 0, pointerType: "mouse" })
    flush()
    fireEvent.pointerUp(badge, { button: 0, pointerType: "mouse" })
    flush()
    fireEvent.click(badge)
    flush()
    await waitFor(() => {
      expect(screen.getByTestId("local-engine-picker")).toBeTruthy()
    })
    const freeTrialOption = screen.getByTestId("local-engine-option-free-trial")
    fireEvent.pointerDown(freeTrialOption, { button: 0, pointerType: "mouse" })
    flush()
    fireEvent.pointerUp(freeTrialOption, { button: 0, pointerType: "mouse" })
    flush()
    fireEvent.click(freeTrialOption)
    flush()
    await waitFor(() => {
      expect(getByTestId("local-engine-badge").textContent).toContain(
        "Using $1 Free Trial · Switch"
      )
    })
  })
})
