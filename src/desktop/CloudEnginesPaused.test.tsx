import { fireEvent, render, waitFor } from "@solidjs/testing-library"
import { afterEach, expect, it, vi } from "vitest"
import { AppTranslationProvider } from "@/i18n"
import DesktopLocalShell from "./DesktopLocalShell"

const engine = (id: string, onDevice?: boolean) => ({
  id,
  kind: onDevice === undefined ? "env" : "ollama",
  provider: "test",
  label: id,
  badge: id,
  detail: id,
  onDevice,
})
const cloud = engine("env:OPENAI_API_KEY")
const local = engine("ollama:small", true)

function open(
  first: ReturnType<typeof engine>,
  pausedOverTime: string[][],
  others: ReturnType<typeof engine>[] = [],
  gammaWallet?: Record<string, unknown>
) {
  const localChatSend = vi
    .fn()
    .mockResolvedValue({ ok: false, code: "feature-paused" })
  let asked = 0
  let hold: Promise<void> | undefined
  const answer = () => ({
    ok: true,
    value: {
      clis: { claude: false, codex: false, t3: false, btcli: false },
      envKeys: [],
      ollamaModels: ["small"],
      engines: [first, ...others],
      recommendedEngineId: first.id,
      btcliDetected: false,
      t3Detected: false,
      harnessAvailable: false,
      pausedFeatures:
        pausedOverTime[Math.min(asked++, pausedOverTime.length - 1)],
    },
  })
  const localChatEnv = vi.fn(async () => {
    await hold
    return answer()
  })
  /** Keeps the next answer back until the returned function is called. */
  const holdEnv = () => {
    let release = () => {}
    hold = new Promise((resolve) => {
      release = resolve
    })
    return release
  }
  ;(window as { dittoDesktop?: unknown }).dittoDesktop = {
    platform: "electron",
    ...(gammaWallet ? { bittensor: { gammaWallet } } : {}),
    capabilities: {
      localChatEnv,
      localChatSend,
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
  const view = render(() => (
    <AppTranslationProvider>
      <DesktopLocalShell />
    </AppTranslationProvider>
  ))
  const type = async (badge = first.badge) => {
    await waitFor(() =>
      expect(view.getByTestId("local-engine-badge").textContent).toContain(
        badge
      )
    )
    const box = view.getByPlaceholderText(
      "Ask Ditto anything locally…"
    ) as HTMLTextAreaElement
    await fireEvent.input(box, { target: { value: "Hello" } })
    await fireEvent.click(view.getByLabelText("Send message"))
    return box
  }
  const choose = async (id: string) => {
    const badge = view.getByTestId("local-engine-badge")
    await fireEvent.pointerDown(badge, { button: 0, pointerType: "mouse" })
    await fireEvent.click(badge)
    const option = await waitFor(() => {
      const found = document.querySelector<HTMLElement>(
        `[data-testid="local-engine-option-${id}"]`
      )
      expect(found).toBeTruthy()
      return found!
    })
    await fireEvent.pointerUp(option, { button: 0, pointerType: "mouse" })
    await fireEvent.click(option)
  }
  return { ...view, localChatEnv, localChatSend, holdEnv, choose, type }
}

afterEach(() => {
  delete (window as { dittoDesktop?: unknown }).dittoDesktop
})

it("says why a cloud engine is paused and keeps the message", async () => {
  const view = open(cloud, [["local-chat-cloud-engines"]])
  const box = await view.type()
  expect(view.getByTestId("cloud-engines-paused").textContent).toContain(
    "paused until you update Ditto"
  )
  expect(view.queryByTestId("local-chat-data-notice")).toBeNull()
  expect(view.localChatSend).not.toHaveBeenCalled()
  expect(box.value).toBe("Hello")
})

it("still sends to a model on this computer", async () => {
  const view = open(local, [["local-chat-cloud-engines"]])
  await view.type()
  await waitFor(() => expect(view.localChatSend).toHaveBeenCalledTimes(1))
})

it("shows a pause that arrives while the app is open", async () => {
  const view = open(cloud, [[], ["local-chat-cloud-engines"]])
  const box = await view.type()
  await waitFor(() =>
    expect(view.getByTestId("cloud-engines-paused")).toBeTruthy()
  )
  await waitFor(() => expect(box.value).toBe("Hello"))
})

it("sends once after the pause has ended, without a restart", async () => {
  const view = open(cloud, [["local-chat-cloud-engines"], []])
  await view.type()
  await fireEvent.click(view.getByLabelText("Send message"))
  await waitFor(() => expect(view.localChatSend).toHaveBeenCalledTimes(1))
})

it("does not send text that was changed while the pause was checked", async () => {
  const view = open(cloud, [["local-chat-cloud-engines"], []])
  await waitFor(() => view.getByTestId("cloud-engines-paused"))
  const release = view.holdEnv()
  const box = await view.type()
  await fireEvent.input(box, { target: { value: "Something else" } })
  release()
  await waitFor(() =>
    expect(view.queryByTestId("cloud-engines-paused")).toBeNull()
  )
  expect(view.localChatSend).not.toHaveBeenCalled()
  expect(box.value).toBe("Something else")
})

it("sends once when the engine is switched while the pause is checked", async () => {
  const view = open(cloud, [["local-chat-cloud-engines"], []], [local])
  view.localChatSend.mockImplementation(async (_uid, { sessionId }) => ({
    ok: true,
    value: { sessionId, memorySaved: true },
  }))
  await waitFor(() => view.getByTestId("cloud-engines-paused"))
  const release = view.holdEnv()
  await view.type()
  await view.choose("ollama:small")
  await waitFor(() =>
    expect(view.getByTestId("local-engine-badge").textContent).toContain(
      "ollama:small"
    )
  )
  await fireEvent.click(view.getByLabelText("Send message"))
  await waitFor(() => expect(view.localChatSend).toHaveBeenCalledTimes(1))
  release()
  // The notice goes once the answer that was held back has been handled.
  await waitFor(() =>
    expect(view.queryByTestId("cloud-engines-paused")).toBeNull()
  )
  expect(view.localChatSend).toHaveBeenCalledTimes(1)
  expect(view.localChatSend.mock.calls[0][1]).toMatchObject({
    engineId: "ollama:small",
  })
})

it("lets the main process decide when the pause cannot be checked", async () => {
  const view = open(cloud, [["local-chat-cloud-engines"]])
  await waitFor(() => view.getByTestId("cloud-engines-paused"))
  view.localChatEnv.mockRejectedValueOnce(new Error("busy"))
  const box = await view.type()
  await waitFor(() => expect(view.localChatSend).toHaveBeenCalledTimes(1))
  // It refused, so the message comes back.
  await waitFor(() => expect(box.value).toBe("Hello"))
})

it("sends through Ditto Router on the first click after the pause", async () => {
  const wallet = (value: unknown) =>
    vi.fn().mockResolvedValue({ ok: true, value })
  const view = open(cloud, [["local-chat-cloud-engines"], []], [], {
    status: wallet({ available: true, hasKey: true, address: "5Fake" }),
    address: wallet("5Fake"),
    services: wallet({ publisher: "5Fake" }),
    balance: vi.fn().mockResolvedValue({ ok: false, code: "offline" }),
  })
  await waitFor(() => view.getByTestId("cloud-engines-paused"))
  await view.choose("gamma")
  await waitFor(() =>
    expect(view.getByTestId("local-engine-badge").textContent).toContain(
      "gamma"
    )
  )
  await view.type("gamma")
  await waitFor(() => expect(view.localChatSend).toHaveBeenCalledTimes(1))
  expect(view.localChatSend.mock.calls[0][1]).toMatchObject({
    engineId: "gamma",
  })
})

it("shows nothing when nothing is paused", async () => {
  const view = open(cloud, [[]])
  await waitFor(() =>
    expect(view.getByTestId("local-chat-data-notice")).toBeTruthy()
  )
  expect(view.queryByTestId("cloud-engines-paused")).toBeNull()
})
