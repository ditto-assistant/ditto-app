import { cleanup, render } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type {
  LauncherAppEvent,
  LauncherChat,
} from "../../desktop/launcher/model"
import { registerSurfaceLeaveGuard } from "@/lib/surfaceLeaveGuard"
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
  openNewChat: vi.fn(),
  student: false,
  sendToChat: vi.fn(),
  enter: vi.fn(),
  switchAccount: vi.fn(),
  refresh: vi.fn(),
}))
const [openSpace, setOpenSpace] = createSignal("")
const [user, setUser] = createSignal<{ uid: string } | null>(null)
const [accounts, setAccounts] = createSignal([
  { uid: "u", id: "slot-u", name: "Maya" },
])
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
vi.mock("./launcherSpaces", async (original) => {
  const maya = { uid: "u", id: "slot-u", name: "Maya" }
  const space = (
    kgID: string,
    alias: string,
    label: string,
    account = maya
  ) => ({
    kgID,
    alias,
    label,
    account,
    org: null,
    repeated: false,
  })
  const spaces = [
    space("", "main", "Personal Space"),
    space("kg-acme", "acme/main", "Acme"),
  ]
  const studio = { uid: "u2", id: "slot-2", name: "Studio" }
  const everyones = [...spaces, space("", "main", "Studio", studio)]
  return {
    ...(await original<typeof import("./launcherSpaces")>()),
    useLauncherSpaces: () => ({
      accounts,
      spaces: () => (elsewhere().length ? spaces : spaces.slice(0, 1)),
      scopes: () => [],
      spaceOf: (kgID: string) =>
        everyones.find(
          (one) => one.kgID === kgID && one.account.uid === user()?.uid
        ),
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
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user, switchAccount: mocks.switchAccount }),
}))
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
    openNewChat: mocks.openNewChat,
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
    setAccounts([{ uid: "u", id: "slot-u", name: "Maya" }])
    mocks.switchAccount.mockReset().mockImplementation(async () => {
      setUser({ uid: "u2" })
    })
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
      scopes: [],
    })
    setUser(null)
    await vi.advanceTimersByTimeAsync(0)
    expect(api.publish).toHaveBeenLastCalledWith(null)
  })

  it("offers no agents in a student Space", async () => {
    mocks.student = true
    const { api } = mount()
    await vi.advanceTimersByTimeAsync(0)
    expect(api.publish).toHaveBeenLastCalledWith({ agents: [], scopes: [] })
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
      scopes: [],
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

  const twoAccounts = () =>
    setAccounts([
      { uid: "u", id: "slot-u", name: "Maya" },
      { uid: "u2", id: "slot-2", name: "Studio" },
    ])
  const inStudio = JSON.stringify(["research", "", "u2"])

  it("opens the agent's own account before sending there", async () => {
    twoAccounts()
    const { api, prompt } = mount()
    prompt(inStudio)
    await vi.advanceTimersByTimeAsync(400)
    expect(mocks.switchAccount).toHaveBeenCalledWith("slot-2")
    expect(mocks.switchAccount.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.openThread.mock.invocationCallOrder[0]
    )
    expect(mocks.submit).toHaveBeenCalledTimes(1)
    expect(api.promptDone).toHaveBeenCalledWith("p", true, undefined)
  })

  it.each([
    ["is signed out", () => {}],
    [
      "can't be opened",
      () => {
        twoAccounts()
        mocks.switchAccount.mockRejectedValue(new Error("ended"))
      },
    ],
    [
      "is held back",
      () => {
        twoAccounts()
        mocks.switchAccount.mockResolvedValue(undefined)
      },
    ],
  ])("sends nothing when that account %s", async (_name, arrange) => {
    arrange()
    const { api, prompt } = mount()
    prompt(inStudio)
    await vi.advanceTimersByTimeAsync(6_000)
    expect(mocks.openThread).not.toHaveBeenCalled()
    expect(mocks.submit).not.toHaveBeenCalled()
    expect(api.promptDone).toHaveBeenCalledWith("p", false, expect.any(String))
  })

  it.each([
    ["is refused", false, 10],
    ["comes too late", true, 6_000],
  ])(
    "stays in this account when the answer to an unsaved edit %s",
    async (_name, leave, answeredAfter) => {
      twoAccounts()
      let answer = (_leave: boolean) => {}
      const unregister = registerSurfaceLeaveGuard({
        shouldBlock: () => true,
        beforeLeave: () => new Promise((resolve) => (answer = resolve)),
      })
      try {
        const { api, prompt } = mount()
        prompt(inStudio)
        await vi.advanceTimersByTimeAsync(answeredAfter)
        answer(leave)
        await vi.advanceTimersByTimeAsync(50)
        // A refusal is reported at once, not after the whole wait.
        expect(api.promptDone).toHaveBeenCalledWith(
          "p",
          false,
          expect.any(String)
        )
        expect(mocks.switchAccount).not.toHaveBeenCalled()
        expect(mocks.submit).not.toHaveBeenCalled()
      } finally {
        unregister()
      }
    }
  )

  it("waits for a switch that was allowed at the last moment", async () => {
    twoAccounts()
    mocks.switchAccount.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1_000))
      setUser({ uid: "u2" })
    })
    let dirty = true
    let answer = (_leave: boolean) => {}
    const unregister = registerSurfaceLeaveGuard({
      shouldBlock: () => dirty,
      beforeLeave: () => new Promise((resolve) => (answer = resolve)),
    })
    try {
      const { api, prompt } = mount()
      prompt(inStudio)
      await vi.advanceTimersByTimeAsync(4_800)
      dirty = false
      answer(true)
      await vi.advanceTimersByTimeAsync(2_000)
      expect(mocks.submit).toHaveBeenCalledTimes(1)
      expect(api.promptDone).toHaveBeenCalledWith("p", true, undefined)
    } finally {
      unregister()
    }
  })

  it("says at once that a switch it had to ask about failed", async () => {
    twoAccounts()
    mocks.switchAccount.mockRejectedValue(new Error("ended"))
    let dirty = true
    const unregister = registerSurfaceLeaveGuard({
      shouldBlock: () => dirty,
      beforeLeave: async () => {
        dirty = false
        return true
      },
    })
    try {
      const { api, prompt } = mount()
      prompt(inStudio)
      await vi.advanceTimersByTimeAsync(100)
      expect(mocks.switchAccount).toHaveBeenCalled()
      expect(api.promptDone).toHaveBeenCalledWith(
        "p",
        false,
        expect.any(String)
      )
    } finally {
      unregister()
    }
  })

  it("puts an agent in no scope while its account is unknown", async () => {
    twoAccounts()
    setOpenSpace("kg-acme")
    setUser({ uid: "u2" })
    const { api } = mount()
    await vi.advanceTimersByTimeAsync(0)
    expect(api.publish).toHaveBeenLastCalledWith(
      expect.objectContaining({
        agents: [
          expect.objectContaining({ scopes: [] }),
          expect.objectContaining({ scopes: [] }),
        ],
      })
    )
  })

  it("names the account of each agent once there are two", async () => {
    twoAccounts()
    const { api } = mount()
    await vi.advanceTimersByTimeAsync(0)
    expect(api.publish).toHaveBeenLastCalledWith({
      agents: [
        expect.objectContaining({
          id: JSON.stringify(["main", "", "u"]),
          account: "Maya",
          scopes: ["account:u", "everywhere", "personal:u"],
        }),
        expect.objectContaining({ id: JSON.stringify(["research", "", "u"]) }),
      ],
      scopes: [],
    })
  })

  it("starts nothing when a scope's Space can't be opened", async () => {
    mocks.enter.mockImplementation(() => {})
    const { emit } = mount()
    emit({
      type: "command",
      command: "new-chat",
      agentId: JSON.stringify(["main", "kg-acme"]),
    })
    await vi.advanceTimersByTimeAsync(6_000)
    expect(mocks.enter).toHaveBeenCalled()
    expect(mocks.openNewChat).not.toHaveBeenCalled()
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
