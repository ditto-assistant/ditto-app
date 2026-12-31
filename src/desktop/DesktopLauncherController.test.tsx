import { cleanup, render } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type {
  LauncherAppEvent,
  LauncherChat,
} from "../../desktop/launcher/model"
import type { DittoDesktopLauncherAPI } from "@/types/desktop"

const agent = (id: string, kind: string) => ({
  id,
  kind,
  name: id,
  mainThreadId: id === "main" ? "" : `thread-${id}`,
  kgId: "",
  status: "active",
  metadata: {},
  connections: [],
  pendingApprovals: 1,
})
const mocks = vi.hoisted(() => ({
  pickField: vi.fn(),
  submit: vi.fn(),
  openThread: vi.fn(),
  openMainAgent: vi.fn(),
  student: false,
  sendToChat: vi.fn(),
  enter: vi.fn(),
  refresh: vi.fn(),
}))
const [openSpace, setOpenSpace] = createSignal("")
const [user, setUser] = createSignal<{ uid: string } | null>(null)
const [elsewhere, setElsewhere] = createSignal<string[]>([])
let activeThread: string | null = null

vi.mock("@solidjs/router", () => ({
  useLocation: () => ({ pathname: "/" }),
  useNavigate: () => vi.fn(),
}))
vi.mock("@/components/shell/agentPane", () => ({
  isCodingClient: () => false,
  isFirstPartySidebarApp: () => false,
  isMCPContainer: () => false,
  isPaneAgent: () => true,
  isMainAgentActiveThread: (_agent: unknown, id: string | null) => id === null,
  mainThreadIdOf: (row: { mainThreadId: string }) => row.mainThreadId,
  useAgentPaneDirectory: () => ({
    primary: () => agent("main", "main"),
    // The same agent is shared into both Spaces.
    others: () => [agent("research", "chat")],
  }),
}))
vi.mock("@/components/threads/agentFolders", () => ({
  isMainThread: () => false,
  synthesizeAgentMainThread: () => ({}),
}))
vi.mock("@/contexts/LiveModeContext", () => ({
  useOptionalLiveMode: () => undefined,
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({
    role: mocks.student ? "student" : "owner",
    kgID: openSpace(),
    ready: true,
    label: "Personal Space",
  }),
}))
vi.mock("@/hooks/activeGraphParam", () => ({
  setActiveGraphAlias: mocks.enter,
}))
vi.mock("./launcherSpaces", () => {
  const spaces = [
    { kgID: "", alias: "main", label: "Personal Space" },
    { kgID: "kg-acme", alias: "acme/main", label: "Acme" },
  ]
  return {
    useLauncherSpaces: () => ({
      spaceOf: (kgID: string) => spaces.find((space) => space.kgID === kgID),
      elsewhere: () =>
        elsewhere().map((id) => ({
          agent: agent(id, "chat"),
          space: spaces[1],
        })),
      refresh: mocks.refresh,
    }),
  }
})
vi.mock("@/hooks/useAgentArtifacts", () => ({
  useRecentArtifactsInfinite: () => ({ isPending: true }),
}))
vi.mock("@/hooks/useAIDataConsent", () => ({
  useAIDataConsent: () => ({
    hasAccepted: () => true,
    ensureAIDataConsent: vi.fn(),
  }),
}))
vi.mock("@/hooks/useArtifactViewer", () => ({
  useArtifactViewer: () => ({ viewArtifact: vi.fn() }),
}))
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user }) }))
vi.mock("@/hooks/useDictationSafekeeper", () => ({
  useDictationSafekeeper: () => ({}),
}))
vi.mock("@/hooks/useRealtimeDictation", () => ({
  useRealtimeDictation: () => ({ status: () => "idle", error: () => null }),
}))
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    surface: () => "chat",
    openThread: mocks.openThread,
    openMainAgent: mocks.openMainAgent,
  }),
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    activeThreadId: () => activeThread,
    registerThreadMetadata: vi.fn(),
  }),
  useThreadSearch: () => ({
    sessions: () => [],
    agents: () => [],
    settledQuery: () => "",
  }),
}))
vi.mock("@/lib/liveDestinations", () => ({ isShellPath: () => true }))
vi.mock("@/lib/livePromptEvents", () => ({
  submitWhenComposerReady: mocks.submit,
}))

vi.mock("@/api/messageField", () => ({ pickMessageField: mocks.pickField }))
vi.mock("./launcherFaces", () => ({ useLauncherFaces: () => () => "" }))
vi.mock("./launcherChats", () => ({
  useLauncherChats: () => ({ find: vi.fn(), send: mocks.sendToChat }),
}))

import DesktopLauncherController from "./DesktopLauncherController"

function mount() {
  let emit!: (event: LauncherAppEvent) => void
  const api = {
    ready: vi.fn(async () => true),
    publish: vi.fn(async () => true),
    results: vi.fn(async () => true),
    dictation: vi.fn(async () => true),
    promptDone: vi.fn(async () => true),
    fieldPicked: vi.fn(async () => true),
    onEvent: (callback) => {
      emit = callback
      return () => {}
    },
  } satisfies DittoDesktopLauncherAPI
  window.dittoDesktop = { launcher: api } as unknown as Window["dittoDesktop"]
  render(() => <DesktopLauncherController />)
  const prompt = (agentId: string | null, chat: LauncherChat | null = null) =>
    emit({
      type: "prompt",
      id: "p",
      prompt: {
        agentId,
        chat,
        actionId: "0b8f0a52-3c57-4f0e-9d57-0d9f3a1c2b4e",
        text: "hello",
        files: [{ name: "a.png", type: "image/png", bytes: new Uint8Array(3) }],
      },
    })
  return { api, prompt, emit: (event: LauncherAppEvent) => emit(event) }
}

describe("DesktopLauncherController", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    setUser({ uid: "u" })
    activeThread = null
    mocks.student = false
    mocks.submit.mockReset().mockResolvedValue({ status: "queued" })
    mocks.openThread.mockReset().mockImplementation((id: string) => {
      activeThread = id
    })
    mocks.openMainAgent.mockReset()
    setOpenSpace("")
    setElsewhere([])
    mocks.refresh.mockReset()
    mocks.enter.mockReset().mockImplementation(() => {
      // A thread belongs to its Space, so leaving that closes it.
      activeThread = null
      setOpenSpace("kg-acme")
    })
  })
  afterEach(() => {
    cleanup()
    delete window.dittoDesktop
    vi.useRealTimers()
  })

  it("answers which text box takes messages, or that it can't say", async () => {
    const { api, emit } = mount()
    const fields = [
      {
        role: "AXTextArea",
        label: "message",
        focused: false,
        left: 0.3,
        top: 0.9,
        width: 0.6,
        height: 0.1,
      },
    ]
    const ask = async (id: string) => {
      emit({ type: "pick-field", id, app: "slack", fields })
      await vi.advanceTimersByTimeAsync(0)
    }
    mocks.pickField.mockResolvedValueOnce(0)
    await ask("a")
    expect(mocks.pickField).toHaveBeenCalledWith("u", "slack", fields)
    expect(api.fieldPicked).toHaveBeenLastCalledWith("a", 0)
    mocks.pickField.mockResolvedValueOnce(null)
    await ask("b")
    expect(api.fieldPicked).toHaveBeenLastCalledWith("b", null)
    mocks.pickField.mockRejectedValueOnce(new Error("offline"))
    await ask("c")
    expect(api.fieldPicked).toHaveBeenLastCalledWith("c", undefined)
    setUser(null)
    await vi.advanceTimersByTimeAsync(0)
    await ask("d")
    expect(api.fieldPicked).toHaveBeenLastCalledWith("d", undefined)
    expect(mocks.pickField).toHaveBeenCalledTimes(3)
  })

  it("publishes the account's agents, and nothing once signed out", async () => {
    const { api } = mount()
    await vi.advanceTimersByTimeAsync(0)
    expect(api.publish).toHaveBeenLastCalledWith({
      agents: [
        expect.objectContaining({ id: "main", main: true, needsYou: 1 }),
        expect.objectContaining({ id: "research", main: false }),
      ],
    })
    setUser(null)
    await vi.advanceTimersByTimeAsync(0)
    expect(api.publish).toHaveBeenLastCalledWith(null)
  })

  it("offers no agents in a student Space", async () => {
    mocks.student = true
    const { api } = mount()
    await vi.advanceTimersByTimeAsync(0)
    expect(api.publish).toHaveBeenLastCalledWith({ agents: [] })
  })

  const inAcme = JSON.stringify(["research", "kg-acme"])

  it("reads the other Spaces when the bar opens, and names every Space", async () => {
    const { api, emit } = mount()
    emit({ type: "shown" })
    expect(mocks.refresh).toHaveBeenCalledTimes(1)
    setElsewhere(["research"])
    await vi.advanceTimersByTimeAsync(0)
    const here = { space: "Personal Space", elsewhere: false }
    expect(api.publish).toHaveBeenLastCalledWith({
      agents: [
        expect.objectContaining({ id: "main", ...here }),
        expect.objectContaining({ id: "research", ...here }),
        expect.objectContaining({ id: inAcme, space: "Acme", elsewhere: true }),
      ],
    })
  })

  it("opens the agent's own Space before sending there", async () => {
    const { api, prompt } = mount()
    prompt(inAcme)
    await vi.advanceTimersByTimeAsync(300)
    expect(mocks.enter).toHaveBeenCalledWith("acme/main")
    expect(mocks.enter.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.openThread.mock.invocationCallOrder[0]
    )
    expect(mocks.submit).toHaveBeenCalledTimes(1)
    expect(api.promptDone).toHaveBeenCalledWith("p", true, undefined)
  })

  it("sends nothing when that Space can't be opened", async () => {
    // Held back, by an unsaved edit say.
    mocks.enter.mockImplementation(() => {})
    const { api, prompt } = mount()
    prompt(inAcme)
    await vi.advanceTimersByTimeAsync(6_000)
    expect(mocks.openThread).not.toHaveBeenCalled()
    expect(mocks.submit).not.toHaveBeenCalled()
    expect(api.promptDone).toHaveBeenCalledWith("p", false, expect.any(String))
  })

  it("sends text and files in the chosen agent's own chat", async () => {
    const { api, prompt } = mount()
    prompt("research")
    await vi.advanceTimersByTimeAsync(200)
    const [request] = mocks.submit.mock.calls[0]
    expect(request).toMatchObject({
      text: "hello",
      threadId: "thread-research",
      source: "launcher",
    })
    expect(request.attachments[0]).toMatchObject({
      name: "a.png",
      type: "image/png",
      size: 3,
    })
    expect(api.promptDone).toHaveBeenCalledWith("p", true, undefined)
  })

  it("hands the prompt back instead of sending it to whichever chat is open", async () => {
    // Opening is held back, by an unsaved edit say.
    mocks.openThread.mockImplementation(() => {})
    activeThread = "someone-else"
    const { api, prompt } = mount()
    prompt("research")
    await vi.advanceTimersByTimeAsync(6_000)
    expect(mocks.submit).not.toHaveBeenCalled()
    expect(api.promptDone).toHaveBeenCalledWith("p", false, expect.any(String))
  })

  const chat = (app: string, title: string): LauncherChat => ({
    id: `${app}:${title}`,
    app: { id: app, name: app },
    title,
    detail: "",
    sendsAs: "",
    lastActivityAt: 0,
    limits: { files: 1, fileBytes: 9, totalBytes: 9, characters: 0 },
  })

  it("sends to a chat without touching any agent's composer", async () => {
    mocks.sendToChat.mockResolvedValue(null)
    const { api, prompt } = mount()
    prompt(null, chat("slack", "design"))
    await vi.advanceTimersByTimeAsync(200)
    expect(mocks.sendToChat).toHaveBeenCalledTimes(1)
    expect(mocks.submit).not.toHaveBeenCalled()
    expect(mocks.openMainAgent).not.toHaveBeenCalled()
    expect(api.promptDone).toHaveBeenCalledWith("p", true, undefined)
  })

  it("has the main agent write an email and show it first", async () => {
    const { prompt } = mount()
    prompt(null, chat("email", "dana@example.com"))
    await vi.advanceTimersByTimeAsync(200)
    expect(mocks.sendToChat).not.toHaveBeenCalled()
    const [{ text }] = mocks.submit.mock.calls[0]
    expect(text).toMatch(/dana@example\.com.*before you send it.*hello/s)
  })

  it("hands back a prompt the composer refused", async () => {
    mocks.submit.mockResolvedValue({ status: "blocked" })
    const { api, prompt } = mount()
    prompt(null)
    await vi.advanceTimersByTimeAsync(200)
    expect(mocks.openMainAgent).toHaveBeenCalled()
    expect(api.promptDone).toHaveBeenCalledWith("p", false, expect.any(String))
  })
})
