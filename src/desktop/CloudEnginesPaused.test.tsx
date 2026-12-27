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

function open(first: ReturnType<typeof engine>, pausedOverTime: string[][]) {
  const localChatSend = vi
    .fn()
    .mockResolvedValue({ ok: false, code: "feature-paused" })
  let asked = 0
  const localChatEnv = vi.fn(async () => ({
    ok: true,
    value: {
      clis: { claude: false, codex: false, t3: false, btcli: false },
      envKeys: [],
      ollamaModels: ["small"],
      engines: [first],
      recommendedEngineId: first.id,
      btcliDetected: false,
      t3Detected: false,
      harnessAvailable: false,
      pausedFeatures:
        pausedOverTime[Math.min(asked++, pausedOverTime.length - 1)],
    },
  }))
  ;(window as { dittoDesktop?: unknown }).dittoDesktop = {
    platform: "electron",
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
  const type = async () => {
    await waitFor(() =>
      expect(view.getByTestId("local-engine-badge").textContent).toContain(
        first.badge
      )
    )
    const box = view.getByPlaceholderText(
      "Ask Ditto anything locally…"
    ) as HTMLTextAreaElement
    await fireEvent.input(box, { target: { value: "Hello" } })
    await fireEvent.click(view.getByLabelText("Send message"))
    return box
  }
  return { ...view, localChatSend, type }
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

it("shows nothing when nothing is paused", async () => {
  const view = open(cloud, [[]])
  await waitFor(() =>
    expect(view.getByTestId("local-chat-data-notice")).toBeTruthy()
  )
  expect(view.queryByTestId("cloud-engines-paused")).toBeNull()
})
