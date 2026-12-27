import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { flush } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import { ConfirmationDialogProvider } from "@/hooks/useConfirmationDialog"
import { AppTranslationProvider } from "@/i18n"
import DesktopLocalShell from "./DesktopLocalShell"

describe("DesktopLocalShell", () => {
  afterEach(() => {
    delete (window as { dittoDesktop?: unknown }).dittoDesktop
    window.localStorage.removeItem("ditto.desktop.localSidebarCollapsed")
    window.localStorage.removeItem("ditto.desktop.localExcerptEngines")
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
        <ConfirmationDialogProvider>
          <DesktopLocalShell />
        </ConfirmationDialogProvider>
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

  it("sends local excerpts to a cloud engine only after the person agrees, for that engine", async () => {
    const localChatSend = vi.fn().mockResolvedValue({ ok: false })
    const engine = (id: string, label: string, onDevice?: boolean) => ({
      id,
      kind: "cli",
      provider: id,
      label,
      badge: label,
      detail: "",
      onDevice,
    })
    ;(window as { dittoDesktop?: unknown }).dittoDesktop = {
      platform: "electron",
      capabilities: {
        localChatEnv: vi.fn().mockResolvedValue({
          ok: true,
          value: {
            clis: {},
            envKeys: [],
            ollamaModels: [],
            engines: [
              engine("cli:claude", "Claude Code"),
              engine("cli:codex", "Codex"),
              engine("ollama:llama3", "Ollama (llama3)", true),
            ],
            recommendedEngineId: "cli:claude",
          },
        }),
        localChatHistory: vi.fn().mockResolvedValue({
          ok: true,
          value: { sessions: [], activeSession: null, messages: [] },
        }),
        localChatSend,
        onEvent: () => () => {},
      },
    }
    const view = render(() => (
      <AppTranslationProvider>
        <ConfirmationDialogProvider>
          <DesktopLocalShell />
        </ConfirmationDialogProvider>
      </AppTranslationProvider>
    ))
    const send = async (count: number) => {
      const field = view.getByTestId("chat-composer-textarea")
      await waitFor(() => expect(field).not.toBeDisabled())
      await fireEvent.input(field, { target: { value: "What did I write?" } })
      await fireEvent.click(view.getByLabelText("Send message"))
      await waitFor(() => expect(localChatSend).toHaveBeenCalledTimes(count))
      return localChatSend.mock.calls.at(-1)![1]
    }
    const pick = async (id: string) => {
      fireEvent.keyDown(view.getByTestId("local-engine-badge"), {
        key: "ArrowDown",
      })
      const option = await screen.findByTestId(`local-engine-option-${id}`)
      fireEvent.pointerDown(option, { button: 0, pointerType: "mouse" })
      flush()
      fireEvent.pointerUp(option, { button: 0, pointerType: "mouse" })
      flush()
    }
    const toggle = () => screen.getByRole("switch", { name: "Local excerpts" })

    // Off until asked for.
    await waitFor(() =>
      expect(toggle()).toHaveAttribute("aria-checked", "false")
    )
    expect(await send(1)).not.toHaveProperty("shareLocalExcerpts")

    // Declining the notice changes nothing.
    await fireEvent.click(toggle())
    expect(
      await screen.findByText("Send local excerpts to Claude Code?")
    ).toBeInTheDocument()
    await fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    await waitFor(() =>
      expect(
        screen.queryByText("Send local excerpts to Claude Code?")
      ).toBeNull()
    )
    expect(await send(2)).not.toHaveProperty("shareLocalExcerpts")

    await fireEvent.click(toggle())
    await fireEvent.click(
      await screen.findByRole("button", { name: "Send excerpts" })
    )
    await waitFor(() =>
      expect(toggle()).toHaveAttribute("aria-checked", "true")
    )
    expect(await send(3)).toHaveProperty("shareLocalExcerpts", true)

    // The choice covers Claude Code alone.
    await pick("cli:codex")
    await waitFor(() =>
      expect(toggle()).toHaveAttribute("aria-checked", "false")
    )
    expect(await send(4)).not.toHaveProperty("shareLocalExcerpts")

    // Nothing leaves this computer with a local engine, so nothing is asked.
    await pick("ollama:llama3")
    await waitFor(() => expect(screen.queryByRole("switch")).toBeNull())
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
        <ConfirmationDialogProvider>
          <DesktopLocalShell />
        </ConfirmationDialogProvider>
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
        <ConfirmationDialogProvider>
          <DesktopLocalShell />
        </ConfirmationDialogProvider>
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

  it("uses a funded gamma hotkey with no sign-in and shows how to fund it after a 402", async () => {
    const ADDRESS = "5FA9nQDVg267DEd8m1ZypXLBnvN7SFxYwV7ndqSYGiN9TTpu"
    const PUBLISHER = "5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty"
    const handlerRef: {
      current: ((event: Record<string, unknown>) => void) | null
    } = { current: null }
    const balance = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        value: {
          hotkey: ADDRESS,
          credited_usd: "1.00",
          used_usd: "0.50",
          remaining_usd: "0.50",
        },
      })
      .mockResolvedValue({
        ok: true,
        value: {
          hotkey: ADDRESS,
          credited_usd: "1.00",
          used_usd: "1.00",
          remaining_usd: "0.00",
        },
      })
    const localChatSend = vi.fn(
      async (_uid: string, request: { sessionId: string }) => {
        // The runtime emits after the IPC call has started, never inside it.
        await new Promise((resolve) => setTimeout(resolve, 0))
        handlerRef.current?.({
          scope: "local-chat",
          type: "error",
          runId: "run-g",
          sessionId: request.sessionId,
          code: "insufficient_balance",
          message:
            "This hotkey has no Ditto Router balance (HTTP 402). Spend gamma at Ditto's service hotkey, then try again.",
        })
        return { ok: false, code: "local-operation-failed" }
      }
    )
    const dittoSignIn = vi.fn()
    const signChallenge = vi.fn()
    ;(window as { dittoDesktop?: unknown }).dittoDesktop = {
      platform: "electron",
      auth: { dittoSignIn, cancelDittoSignIn: vi.fn() },
      bittensor: {
        btcliAvailable: vi.fn().mockResolvedValue(true),
        localWallet: {
          status: vi.fn(),
          address: vi.fn(),
          signChallenge,
        },
        gammaWallet: {
          status: vi.fn().mockResolvedValue({
            ok: true,
            value: {
              available: true,
              hasKey: true,
              address: ADDRESS,
              cryptoType: "ed25519",
              source: "desktop",
              btcli: null,
            },
          }),
          address: vi.fn().mockResolvedValue({ ok: true, value: ADDRESS }),
          services: vi.fn().mockResolvedValue({
            ok: true,
            value: {
              netuid: 118,
              publisher: PUBLISHER,
              inferenceBase: "https://router.heyditto.ai",
              balanceUrl: "https://api.heyditto.ai/b",
              defaultModel: null,
            },
          }),
          balance,
          importBtcliHotkey: vi.fn(),
          request: vi.fn(),
        },
      },
      capabilities: {
        localChatEnv: vi.fn().mockResolvedValue({
          ok: true,
          value: {
            clis: {
              claude: false,
              codex: false,
              t3: false,
              btcli: true,
              cursor: false,
            },
            envKeys: [],
            ollamaModels: [],
            engines: [
              {
                id: "free-trial",
                kind: "free-trial",
                provider: "ditto-router",
                label: "$1 Free Trial (Ditto Router)",
                badge: "$1 Free Trial",
                detail: "Bittensor-first ladder",
              },
            ],
            recommendedEngineId: "free-trial",
            btcliDetected: true,
            t3Detected: false,
            harnessAvailable: false,
          },
        }),
        localChatHistory: vi.fn().mockResolvedValue({
          ok: true,
          value: { sessions: [], activeSession: null, messages: [] },
        }),
        localChatSend,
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

    const { getByTestId, getByPlaceholderText, getByLabelText } = render(() => (
      <AppTranslationProvider>
        <ConfirmationDialogProvider>
          <DesktopLocalShell />
        </ConfirmationDialogProvider>
      </AppTranslationProvider>
    ))

    // A funded hotkey replaces the $1 trial as the default engine.
    await waitFor(() => {
      expect(getByTestId("local-engine-badge").textContent).toContain(
        "Using Ditto Router (gamma) · Switch"
      )
    })
    expect(getByTestId("desktop-gamma-balance").textContent).toContain("$0.50")

    const textarea = getByPlaceholderText("Ask Ditto anything locally…")
    await fireEvent.input(textarea, { target: { value: "Hello" } })
    await fireEvent.click(getByLabelText("Send message"))

    await waitFor(() => {
      expect(localChatSend).toHaveBeenCalledTimes(1)
    })
    expect(localChatSend.mock.calls[0][1]).toMatchObject({ engineId: "gamma" })
    expect("trialSession" in localChatSend.mock.calls[0][1]).toBe(false)

    await waitFor(() => {
      expect(getByTestId("desktop-gamma-funding-card")).toBeTruthy()
    })
    const card = getByTestId("desktop-gamma-funding-card")
    expect(card.textContent).toContain(ADDRESS)
    expect(card.textContent).toContain(
      `btcli gamma mint --netuid 118 --hotkey ${ADDRESS} --amount-tao TAO_AMOUNT`
    )
    expect(card.textContent).toContain(
      `btcli gamma spend --netuid 118 --service-hotkey ${PUBLISHER} --amount-gamma GAMMA_AMOUNT -H ${ADDRESS}`
    )
    expect(
      card.querySelector('[data-testid="desktop-gamma-copy-address"]')
    ).toBeTruthy()
    // No account, sign-in or instant-start key was touched.
    expect(dittoSignIn).not.toHaveBeenCalled()
    expect(signChallenge).not.toHaveBeenCalled()
    flush()
  })
})

const GAMMA_ADDRESS = "5FA9nQDVg267DEd8m1ZypXLBnvN7SFxYwV7ndqSYGiN9TTpu"
const GAMMA_PUBLISHER = "5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty"

/** A desktop bridge with only the $1 trial engine and a gamma wallet. */
function installGammaDesktop(gamma: {
  hasKey: boolean
  address: ReturnType<typeof vi.fn>
  balance: ReturnType<typeof vi.fn>
  localChatSend: ReturnType<typeof vi.fn>
}) {
  ;(window as { dittoDesktop?: unknown }).dittoDesktop = {
    platform: "electron",
    auth: { dittoSignIn: vi.fn(), cancelDittoSignIn: vi.fn() },
    bittensor: {
      btcliAvailable: vi.fn().mockResolvedValue(false),
      gammaWallet: {
        status: vi.fn().mockResolvedValue({
          ok: true,
          value: {
            available: true,
            hasKey: gamma.hasKey,
            address: gamma.hasKey ? GAMMA_ADDRESS : null,
            cryptoType: gamma.hasKey ? "ed25519" : null,
            source: gamma.hasKey ? "desktop" : null,
            btcli: null,
          },
        }),
        address: gamma.address,
        services: vi.fn().mockResolvedValue({
          ok: true,
          value: {
            netuid: 118,
            publisher: GAMMA_PUBLISHER,
            inferenceBase: "https://router.heyditto.ai",
            balanceUrl: "https://api.heyditto.ai/b",
            defaultModel: "ditto-auto",
          },
        }),
        balance: gamma.balance,
        importBtcliHotkey: vi.fn(),
        request: vi.fn(),
      },
    },
    capabilities: {
      localChatEnv: vi.fn().mockResolvedValue({
        ok: true,
        value: {
          clis: {
            claude: false,
            codex: false,
            t3: false,
            btcli: false,
            cursor: false,
          },
          envKeys: [],
          ollamaModels: [],
          engines: [
            {
              id: "free-trial",
              kind: "free-trial",
              provider: "ditto-router",
              label: "$1 Free Trial (Ditto Router)",
              badge: "$1 Free Trial",
              detail: "Bittensor-first ladder",
            },
          ],
          recommendedEngineId: "free-trial",
          btcliDetected: false,
          t3Detected: false,
          harnessAvailable: false,
        },
      }),
      localChatHistory: vi.fn().mockResolvedValue({
        ok: true,
        value: { sessions: [], activeSession: null, messages: [] },
      }),
      localChatSend: gamma.localChatSend,
      memoryStatus: vi.fn().mockResolvedValue({
        ok: true,
        value: { stats: {}, roots: [], scanning: false, memoryEngine: true },
      }),
      onEvent: () => () => {},
    },
  }
}

describe("DesktopLocalShell gamma review fixes", () => {
  afterEach(() => {
    delete (window as { dittoDesktop?: unknown }).dittoDesktop
    document.getElementById("toast-root")?.remove()
    vi.restoreAllMocks()
  })

  it("does not send a gamma turn when the payment hotkey cannot be created", async () => {
    const address = vi.fn().mockResolvedValue({ ok: false, code: "failed" })
    const localChatSend = vi.fn()
    installGammaDesktop({
      hasKey: false,
      address,
      balance: vi.fn(),
      localChatSend,
    })
    const { getByTestId, getByPlaceholderText, getByLabelText } = render(() => (
      <AppTranslationProvider>
        <ConfirmationDialogProvider>
          <DesktopLocalShell />
        </ConfirmationDialogProvider>
      </AppTranslationProvider>
    ))
    await waitFor(() => {
      expect(getByTestId("local-engine-badge").textContent).toContain(
        "Using $1 Free Trial · Switch"
      )
    })
    const badge = getByTestId("local-engine-badge")
    fireEvent.pointerDown(badge, { button: 0, pointerType: "mouse" })
    flush()
    fireEvent.pointerUp(badge, { button: 0, pointerType: "mouse" })
    flush()
    fireEvent.click(badge)
    flush()
    await waitFor(() => {
      expect(screen.getByTestId("local-engine-option-gamma")).toBeTruthy()
    })
    const option = screen.getByTestId("local-engine-option-gamma")
    fireEvent.pointerDown(option, { button: 0, pointerType: "mouse" })
    flush()
    fireEvent.pointerUp(option, { button: 0, pointerType: "mouse" })
    flush()
    fireEvent.click(option)
    flush()
    await waitFor(() => {
      expect(getByTestId("local-engine-badge").textContent).toContain(
        "Using Ditto Router (gamma) · Switch"
      )
    })

    const textarea = getByPlaceholderText(
      "Ask Ditto anything locally…"
    ) as HTMLTextAreaElement
    await fireEvent.input(textarea, { target: { value: "Hello" } })
    await fireEvent.click(getByLabelText("Send message"))

    await waitFor(() => {
      expect(address.mock.calls.length).toBeGreaterThanOrEqual(2)
    })
    await waitFor(() => {
      expect(textarea.value).toBe("Hello")
    })
    expect(localChatSend).not.toHaveBeenCalled()
  })

  it("stops showing an old balance as current when a refresh fails", async () => {
    const balance = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        value: {
          hotkey: GAMMA_ADDRESS,
          credited_usd: "1.00",
          used_usd: "0.50",
          remaining_usd: "0.50",
        },
      })
      .mockResolvedValue({ ok: false, code: "offline" })
    installGammaDesktop({
      hasKey: true,
      address: vi.fn(),
      balance,
      localChatSend: vi.fn(),
    })
    const { getByTestId } = render(() => (
      <AppTranslationProvider>
        <ConfirmationDialogProvider>
          <DesktopLocalShell />
        </ConfirmationDialogProvider>
      </AppTranslationProvider>
    ))
    await waitFor(() => {
      expect(getByTestId("desktop-gamma-balance").textContent).toContain(
        "$0.50"
      )
    })
    await fireEvent.click(getByTestId("desktop-gamma-refresh"))
    await waitFor(() => {
      expect(getByTestId("desktop-gamma-balance").textContent).toContain(
        "Balance unavailable"
      )
    })
    expect(getByTestId("desktop-gamma-balance").textContent).not.toContain(
      "$0.50"
    )
  })
})

describe("DesktopLocalShell local Slack access (no Ditto sign-in)", () => {
  afterEach(() => {
    delete (window as { dittoDesktop?: unknown }).dittoDesktop
    document.getElementById("toast-root")?.remove()
    vi.restoreAllMocks()
  })

  it("browses and searches local macOS Slack cache without Ditto sign-in", async () => {
    const channelStatus = vi.fn().mockResolvedValue({
      connected: true,
      readOnly: true,
      reason: "connected",
      detail:
        "Reading local Slack cache (1 workspace, 1 channel, 1 cached message).",
      accounts: [
        {
          accountId: "T0DEMO0001",
          connected: true,
          user: { id: "T0DEMO0001", displayName: "Acme Synthetic" },
        },
      ],
    })
    const channelConversations = vi.fn().mockResolvedValue([
      {
        id: "C0ENG00001",
        accountId: "T0DEMO0001",
        title: "engineering",
        kind: "channel",
        guildId: "T0DEMO0001",
        guildName: "Acme Synthetic",
        cachedMessageCount: 2,
      },
    ])
    const channelMessages = vi.fn().mockResolvedValue([
      {
        id: "1760000100.000100",
        channelId: "C0ENG00001",
        content: "Ship local Slack reader without cloud login",
        timestamp: "2026-10-10T10:00:00.000Z",
        author: { id: "U0ALICE001", displayName: "Alice" },
        attachments: [
          { id: "F1", filename: "plan.pdf", downloadedOnDisk: true },
        ],
      },
    ])
    const channelSearch = vi.fn().mockResolvedValue([
      {
        id: "1760000100.000100",
        channelId: "C0ENG00001",
        channelTitle: "engineering",
        channelKind: "channel",
        content: "Ship local Slack reader without cloud login",
        timestamp: "2026-10-10T10:00:00.000Z",
        author: { id: "U0ALICE001", displayName: "Alice" },
      },
    ])

    ;(window as { dittoDesktop?: unknown }).dittoDesktop = {
      platform: "electron",
      auth: { dittoSignIn: vi.fn(), cancelDittoSignIn: vi.fn() },
      channels: {
        channelStatus,
        channelConversations,
        channelMessages,
        channelSearch,
        slackSettings: vi.fn(),
        messagesSettings: vi.fn(),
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
          value: { sessions: [], activeSession: null, messages: [] },
        }),
        memoryStatus: vi.fn().mockResolvedValue({
          ok: true,
          value: { stats: {}, roots: [], scanning: false, memoryEngine: true },
        }),
        onEvent: () => () => {},
      },
    }

    const { getByTestId } = render(() => (
      <AppTranslationProvider>
        <ConfirmationDialogProvider>
          <DesktopLocalShell />
        </ConfirmationDialogProvider>
      </AppTranslationProvider>
    ))

    await waitFor(() => {
      expect(getByTestId("desktop-local-slack-panel")).toBeTruthy()
      expect(getByTestId("local-slack-channel-C0ENG00001")).toBeTruthy()
    })

    await fireEvent.input(getByTestId("local-slack-search-input"), {
      target: { value: "local Slack" },
    })
    await waitFor(() => {
      expect(getByTestId("local-slack-search-results").textContent).toContain(
        "Ship local Slack reader without cloud login"
      )
    })

    await fireEvent.click(getByTestId("local-slack-channel-C0ENG00001"))
    await waitFor(() => {
      const viewer = getByTestId("desktop-local-slack-viewer")
      expect(viewer.textContent).toContain(
        "Ship local Slack reader without cloud login"
      )
      expect(viewer.textContent).toContain("plan.pdf (on disk)")
      expect(viewer.textContent).toContain("no Ditto sign-in required")
    })
  })

  it("shows macOS Privacy Settings action when local Slack access is denied", async () => {
    const slackSettings = vi.fn().mockResolvedValue({ ok: true })
    ;(window as { dittoDesktop?: unknown }).dittoDesktop = {
      platform: "electron",
      auth: { dittoSignIn: vi.fn(), cancelDittoSignIn: vi.fn() },
      channels: {
        channelStatus: vi.fn().mockResolvedValue({
          connected: false,
          readOnly: true,
          permissionDenied: true,
          reason: "permission_denied",
          detail:
            "Allow Ditto in System Settings → Privacy & Security → Full Disk Access to read local Slack Desktop data.",
        }),
        channelConversations: vi.fn(),
        channelMessages: vi.fn(),
        slackSettings,
        messagesSettings: vi.fn(),
      },
      capabilities: {
        localChatEnv: vi.fn().mockResolvedValue({
          ok: true,
          value: {
            clis: {
              claude: false,
              codex: false,
              t3: false,
              btcli: false,
              cursor: false,
            },
            envKeys: [],
            ollamaModels: [],
            engines: [],
            recommendedEngineId: "",
            btcliDetected: false,
            t3Detected: false,
            harnessAvailable: false,
          },
        }),
        localChatHistory: vi.fn().mockResolvedValue({
          ok: true,
          value: { sessions: [], activeSession: null, messages: [] },
        }),
        memoryStatus: vi.fn().mockResolvedValue({
          ok: true,
          value: { stats: {}, roots: [], scanning: false, memoryEngine: false },
        }),
        onEvent: () => () => {},
      },
    }

    const { getByTestId } = render(() => (
      <AppTranslationProvider>
        <ConfirmationDialogProvider>
          <DesktopLocalShell />
        </ConfirmationDialogProvider>
      </AppTranslationProvider>
    ))

    await waitFor(() => {
      expect(getByTestId("local-slack-permission-prompt")).toBeTruthy()
    })
    await fireEvent.click(getByTestId("local-slack-open-privacy"))
    expect(slackSettings).toHaveBeenCalledTimes(1)
  })

  it("shows a retry action when initial local Slack status fails and clears viewer on disconnect", async () => {
    const channelStatus = vi
      .fn()
      .mockRejectedValueOnce(new Error("Temporary Slack cache read error"))
      .mockResolvedValueOnce({
        connected: true,
        readOnly: true,
        permissionDenied: false,
        reason: "connected",
        accounts: [
          {
            accountId: "T0TEST0001",
            connected: true,
            user: { id: "T0TEST0001", displayName: "Synthetic HQ" },
          },
        ],
      })
      .mockResolvedValueOnce({
        connected: false,
        readOnly: true,
        permissionDenied: true,
        reason: "permission_denied",
        detail: "Full Disk Access revoked.",
      })
    const channelConversations = vi.fn().mockResolvedValue([
      {
        id: "C0ENG00001",
        accountId: "T0TEST0001",
        title: "engineering",
        kind: "channel",
        cachedMessageCount: 1,
      },
    ])
    const channelMessages = vi.fn().mockResolvedValue([
      {
        id: "1760000100.000100",
        channelId: "C0ENG00001",
        content: "Cached engineering update",
        timestamp: "2026-10-09T12:00:00.000Z",
        author: { displayName: "Alice", isSelf: false },
        attachments: [],
      },
    ])

    ;(window as { dittoDesktop?: unknown }).dittoDesktop = {
      platform: "electron",
      auth: { dittoSignIn: vi.fn(), cancelDittoSignIn: vi.fn() },
      channels: {
        channelStatus,
        channelConversations,
        channelMessages,
        slackSettings: vi.fn().mockResolvedValue({ ok: true }),
      },
      capabilities: {
        localChatEnv: vi.fn().mockResolvedValue({
          ok: true,
          value: {
            clis: {
              claude: false,
              codex: false,
              t3: false,
              btcli: false,
              cursor: false,
            },
            envKeys: [],
            ollamaModels: [],
            engines: [],
            recommendedEngineId: "",
            btcliDetected: false,
            t3Detected: false,
            harnessAvailable: false,
          },
        }),
        localChatHistory: vi.fn().mockResolvedValue({
          ok: true,
          value: { sessions: [], activeSession: null, messages: [] },
        }),
        memoryStatus: vi.fn().mockResolvedValue({
          ok: true,
          value: { stats: {}, roots: [], scanning: false, memoryEngine: false },
        }),
        onEvent: () => () => {},
      },
    }

    const { getByTestId, queryByTestId, getByLabelText } = render(() => (
      <AppTranslationProvider>
        <ConfirmationDialogProvider>
          <DesktopLocalShell />
        </ConfirmationDialogProvider>
      </AppTranslationProvider>
    ))

    // Initial error keeps panel reachable with a Retry button.
    await waitFor(() => {
      expect(getByTestId("local-slack-retry")).toBeTruthy()
    })

    // Retrying succeeds and lets the user open a channel.
    await fireEvent.click(getByTestId("local-slack-retry"))
    await waitFor(() => {
      expect(getByTestId("local-slack-channel-C0ENG00001")).toBeTruthy()
    })
    await fireEvent.click(getByTestId("local-slack-channel-C0ENG00001"))
    await waitFor(() => {
      expect(getByTestId("desktop-local-slack-viewer").textContent).toContain(
        "Cached engineering update"
      )
    })

    // Refreshing after access is revoked clears the open Slack viewer.
    await fireEvent.click(getByLabelText("Refresh local Slack cache"))
    await waitFor(() => {
      expect(getByTestId("local-slack-permission-prompt")).toBeTruthy()
      expect(queryByTestId("desktop-local-slack-viewer")).toBeNull()
    })
  })
})
