import { cleanup, render } from "@solidjs/testing-library"
import type { User } from "firebase/auth"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { streamPromptSuggestion } from "@/api/promptSuggestions"
import { registerVisibleFollowUps } from "@/lib/suggestionText"
import { usePromptSuggestions } from "./usePromptSuggestions"

vi.mock("@/api/promptSuggestions", () => ({ streamPromptSuggestion: vi.fn() }))

let userSequence = 0
function setup(initialUser?: User, inlineEnabled = true) {
  const [user, setUser] = createSignal<User | null>(
    initialUser ??
      ({
        uid: `suggestion-user-${++userSequence}`,
      } as User)
  )
  const [version, setVersion] = createSignal(0)
  const [agent, setAgent] = createSignal("thread-a")
  const [enabled, setEnabled] = createSignal(true)
  const [blocked, setBlocked] = createSignal(false)
  const [busy, setBusy] = createSignal(false)
  const [focused, setFocused] = createSignal(true)
  const [text, setText] = createSignal("")
  const [selection, setSelection] = createSignal<readonly [number, number]>([
    0, 0,
  ])
  const [composing, setComposing] = createSignal(false)
  const [skipMemories, setSkipMemories] = createSignal(false)
  const [providers, setProviders] = createSignal<readonly string[]>([])
  const [newThread, setNewThread] = createSignal(false)
  const calls: Array<{
    signal: AbortSignal
    delta: (text: string) => void
    finish: (complete: boolean) => void
  }> = []
  const request = vi.fn<typeof streamPromptSuggestion>(
    (_user, _request, signal, delta) =>
      new Promise((finish) => calls.push({ signal, delta, finish }))
  )
  let hook!: ReturnType<typeof usePromptSuggestions>
  render(() => {
    hook = usePromptSuggestions({
      user,
      accountVersion: version,
      agentId: agent,
      kgId: () => "kg-a",
      enabled,
      inlineEnabled: () => inlineEnabled,
      blocked,
      busy,
      focused,
      text,
      selection,
      composing,
      skipMemories,
      memorySourceProviders: providers,
      newThread,
      request,
    })
    return null
  })
  const type = (value: string) => {
    setText(value)
    setSelection([value.length, value.length])
    flush()
  }
  return {
    hook,
    user,
    setUser,
    setVersion,
    setAgent,
    setEnabled,
    setBlocked,
    setBusy,
    setFocused,
    setSelection,
    setComposing,
    setSkipMemories,
    setProviders,
    setNewThread,
    type,
    request,
    calls,
  }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe("streamed prompt suggestion ownership", () => {
  it("offers no starter; a sent thread may generate a full followup after its reply", async () => {
    const h = setup()
    await vi.advanceTimersByTimeAsync(1000)
    expect(h.request).not.toHaveBeenCalled()
    h.setBusy(true)
    h.hook.markSent("thread-a", "kg-a")
    await vi.advanceTimersByTimeAsync(1000)
    expect(h.request).not.toHaveBeenCalled()
    h.setBusy(false)
    await vi.advanceTimersByTimeAsync(150)
    expect(h.request).toHaveBeenCalledOnce()
    expect(h.request.mock.calls[0][1]).toEqual({
      mode: "followup",
      agentId: "thread-a",
      kgId: "kg-a",
      prefix: "",
      suffix: "",
      skipMemories: false,
      memorySourceProviders: [],
    })
    h.calls[0].delta("Can you turn that into a checklist?")
    flush()
    expect(h.hook.suggestion()).toBeNull()
    h.calls[0].finish(true)
    await Promise.resolve()
    flush()
    expect(h.hook.suggestion()?.complete).toBe(true)
  })

  it("never requests typed text without opt-in and aborts late followups", async () => {
    const h = setup(undefined, false)
    h.hook.markSent("thread-a", "kg-a")
    await vi.advanceTimersByTimeAsync(150)
    h.type("Draft my own message")
    await vi.advanceTimersByTimeAsync(1000)
    expect(h.calls[0].signal.aborted).toBe(true)
    h.calls[0].delta("Too late")
    h.calls[0].finish(true)
    await Promise.resolve()
    flush()
    expect(h.request).toHaveBeenCalledOnce()
    expect(h.hook.suggestion()).toBeNull()
  })

  it("cancels a pending debounce and an active stream when disposed", async () => {
    const pending = setup()
    pending.type("Draft a")
    cleanup()
    await vi.advanceTimersByTimeAsync(450)
    expect(pending.request).not.toHaveBeenCalled()

    const active = setup()
    active.type("Make a")
    await vi.advanceTimersByTimeAsync(450)
    expect(active.request).toHaveBeenCalledOnce()
    cleanup()
    expect(active.calls[0].signal.aborted).toBe(true)
  })

  it("debounces short continuations and captures the requesting account", async () => {
    const h = setup()
    h.type("Draft")
    await vi.advanceTimersByTimeAsync(300)
    h.type("Draft a")
    await vi.advanceTimersByTimeAsync(449)
    expect(h.request).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(h.request).toHaveBeenCalledOnce()
    expect(h.request.mock.calls[0][0]).toBe(h.user())
    expect(h.request.mock.calls[0][1].mode).toBe("autocomplete")
    expect(h.request.mock.calls[0][1].prefix).toBe("Draft a")
  })

  it("keeps a full followup visible when the empty composer receives focus", async () => {
    const h = setup()
    h.setFocused(false)
    h.hook.markSent("thread-a", "kg-a")
    await vi.advanceTimersByTimeAsync(150)
    h.calls[0].delta("Can you turn that into a checklist?")
    h.calls[0].finish(true)
    await Promise.resolve()
    h.setFocused(true)
    h.setSelection([0, 0])
    flush()
    expect(h.hook.suggestion()?.text).toBe(
      "Can you turn that into a checklist?"
    )
    expect(h.calls[0].signal.aborted).toBe(false)
    expect(h.hook.accept()).toBe("Can you turn that into a checklist?")
  })

  it("keeps streaming text unaccepted until complete, then accepts once", async () => {
    const h = setup()
    h.type("Make a")
    await vi.advanceTimersByTimeAsync(450)
    h.calls[0].delta(" checklist")
    flush()
    expect(h.hook.accept()).toBeNull()
    expect(h.calls[0].signal.aborted).toBe(false)
    expect(h.hook.suggestion()?.text).toBe(" checklist")
    h.calls[0].finish(true)
    await Promise.resolve()
    flush()
    expect(h.hook.accept()).toBe("Make a checklist")
    expect(h.hook.accept()).toBeNull()
    flush()
    expect(h.calls[0].signal.aborted).toBe(true)
    h.calls[0].delta(" and send it")
    h.calls[0].finish(true)
    await Promise.resolve()
    flush()
    expect(h.hook.suggestion()).toBeNull()
    expect(h.hook.accept()).toBeNull()
  })

  it.each([
    "edit",
    "caret",
    "selection",
    "account",
    "thread",
    "preference",
    "picker",
    "composition",
    "busy",
  ])("invalidates a streamed suggestion on %s", async (trigger) => {
    const h = setup()
    h.type("Summarize")
    await vi.advanceTimersByTimeAsync(450)
    h.calls[0].delta(" the decisions")
    flush()
    expect(h.hook.suggestion()).not.toBeNull()
    switch (trigger) {
      case "edit":
        h.type("Summarize this")
        break
      case "caret":
        h.setSelection([2, 2])
        break
      case "selection":
        h.setSelection([0, 9])
        break
      case "account":
        h.setUser({ uid: "other-account" } as User)
        break
      case "thread":
        h.setAgent("thread-b")
        break
      case "preference":
        h.setEnabled(false)
        break
      case "picker":
        h.setBlocked(true)
        break
      case "composition":
        h.setComposing(true)
        break
      case "busy":
        h.setBusy(true)
        break
    }
    flush()
    expect(h.calls[0].signal.aborted).toBe(true)
    h.calls[0].delta(" stale tail")
    h.calls[0].finish(true)
    await Promise.resolve()
    flush()
    expect(h.hook.suggestion()).toBeNull()
  })

  it("does not carry first-send eligibility across threads or login sessions", async () => {
    const h = setup()
    h.hook.markSent("thread-a", "kg-a")
    h.setAgent("thread-b")
    await vi.advanceTimersByTimeAsync(1000)
    expect(h.request).not.toHaveBeenCalled()
    h.setAgent("thread-a")
    h.setVersion(1)
    await vi.advanceTimersByTimeAsync(1000)
    expect(h.request).not.toHaveBeenCalled()
  })

  it("keeps abstention empty and never loops paid requests at the same position", async () => {
    const h = setup()
    h.type("Please")
    await vi.advanceTimersByTimeAsync(450)
    h.calls[0].finish(true)
    await Promise.resolve()
    flush()
    expect(h.hook.suggestion()).toBeNull()
    h.setFocused(false)
    h.setFocused(true)
    await vi.advanceTimersByTimeAsync(1000)
    expect(h.request).toHaveBeenCalledOnce()
  })

  it("clears incomplete stream text on failures", async () => {
    const h = setup()
    h.type("Please")
    await vi.advanceTimersByTimeAsync(450)
    h.calls[0].delta(" help")
    h.calls[0].finish(false)
    await Promise.resolve()
    flush()
    expect(h.hook.suggestion()).toBeNull()
  })

  it.each(["recall", "providers"])(
    "cancels old context and requests fresh suggestions when %s changes",
    async (change) => {
      const h = setup()
      h.type("Please")
      await vi.advanceTimersByTimeAsync(450)
      h.calls[0].delta(" old context")
      if (change === "recall") h.setSkipMemories(true)
      else h.setProviders(["slack"])
      flush()
      expect(h.calls[0].signal.aborted).toBe(true)
      expect(h.hook.suggestion()).toBeNull()
      await vi.advanceTimersByTimeAsync(450)
      expect(h.request).toHaveBeenCalledTimes(2)
      expect(h.request.mock.calls[1][1]).toMatchObject(
        change === "recall"
          ? { skipMemories: true }
          : { memorySourceProviders: ["slack"] }
      )
    }
  )

  it("restores eligibility for the same login on reload and advances beyond persisted turn revisions", async () => {
    const user = {
      uid: "reload-user",
      metadata: { lastSignInTime: "2026-10-25T10:00:00Z" },
    } as User
    const login = `${user.uid}\0${user.metadata.lastSignInTime}`
    sessionStorage.setItem(
      "ditto-prompt-suggestion-eligibility-v1",
      JSON.stringify({ login, threads: [[`${login}\0kg-a\0thread-a`, 100000]] })
    )
    const h = setup(user)
    await vi.advanceTimersByTimeAsync(150)
    expect(h.request).toHaveBeenCalledOnce()
    h.calls[0].finish(true)
    await Promise.resolve()
    h.hook.markSent("thread-a", "kg-a")
    await vi.advanceTimersByTimeAsync(150)
    expect(h.request).toHaveBeenCalledTimes(2)
    h.setUser({
      ...user,
      metadata: { ...user.metadata, lastSignInTime: "2026-10-25T11:00:00Z" },
    } as User)
    await vi.advanceTimersByTimeAsync(1000)
    expect(h.request).toHaveBeenCalledTimes(2)
    expect(
      sessionStorage.getItem("ditto-prompt-suggestion-eligibility-v1")
    ).toBeNull()
  })

  it("a new-thread draft has typed autocomplete but never borrows full followup eligibility", async () => {
    const h = setup()
    h.hook.markSent("thread-a", "kg-a")
    h.setNewThread(true)
    await vi.advanceTimersByTimeAsync(1000)
    expect(h.request).not.toHaveBeenCalled()
    h.type("Draft a plan")
    await vi.advanceTimersByTimeAsync(450)
    expect(h.request).toHaveBeenCalledOnce()
    expect(h.request.mock.calls[0][1]).toMatchObject({
      mode: "autocomplete",
      newThread: true,
      agentId: "thread-a",
      prefix: "Draft a plan",
    })
    h.setNewThread(false)
    flush()
    expect(h.calls[0].signal.aborted).toBe(true)
  })
})

// ditto-assistant/ditto-app#3759 [FB-83]: a sentence the person had just sent
// came back as a composer suggestion, and a follow-up showed twice.
describe("repeated and duplicate suggestions (#3759)", () => {
  it("drops a follow-up that repeats the message just sent", async () => {
    const h = setup()
    h.hook.markSent("thread-a", "kg-a", "Summarize the meeting notes.")
    await vi.advanceTimersByTimeAsync(150)
    expect(h.request).toHaveBeenCalledOnce()
    h.calls[0].delta("summarize  the meeting notes")
    h.calls[0].finish(true)
    await Promise.resolve()
    flush()
    expect(h.hook.suggestion()).toBeNull()
    expect(h.hook.accept()).toBeNull()
  })

  it("drops an autocomplete whose finished draft is the message just sent", async () => {
    const h = setup()
    h.hook.markSent("thread-a", "kg-a", "Make a checklist for the launch")
    h.type("Make a")
    await vi.advanceTimersByTimeAsync(450)
    h.calls.at(-1)!.delta(" checklist for the launch.")
    h.calls.at(-1)!.finish(true)
    await Promise.resolve()
    flush()
    expect(h.hook.suggestion()).toBeNull()
  })

  it("still offers a different follow-up after a send", async () => {
    const h = setup()
    h.hook.markSent("thread-a", "kg-a", "Summarize the meeting notes.")
    await vi.advanceTimersByTimeAsync(150)
    h.calls[0].delta("Turn that into action items")
    h.calls[0].finish(true)
    await Promise.resolve()
    flush()
    expect(h.hook.suggestion()?.complete).toBe(true)
    expect(h.hook.accept()).toBe("Turn that into action items")
  })

  it("scopes the sent-message check to its own chat", async () => {
    const h = setup()
    h.hook.markSent("thread-b", "kg-a", "Summarize the meeting notes.")
    h.hook.markSent("thread-a", "kg-a", "Something else")
    await vi.advanceTimersByTimeAsync(150)
    h.calls.at(-1)!.delta("Summarize the meeting notes")
    h.calls.at(-1)!.finish(true)
    await Promise.resolve()
    flush()
    expect(h.hook.suggestion()?.text).toBe("Summarize the meeting notes")
  })

  it("hides a follow-up a card in the feed already offers as a button", async () => {
    const h = setup()
    h.hook.markSent("thread-a", "kg-a", "Plan the week")
    await vi.advanceTimersByTimeAsync(150)
    h.calls[0].delta("Compare their tradeoffs")
    h.calls[0].finish(true)
    await Promise.resolve()
    flush()
    expect(h.hook.suggestion()?.text).toBe("Compare their tradeoffs")
    const unregister = registerVisibleFollowUps(["compare their tradeoffs."])
    flush()
    expect(h.hook.suggestion()).toBeNull()
    expect(h.hook.accept()).toBeNull()
    unregister()
    flush()
    expect(h.hook.suggestion()?.text).toBe("Compare their tradeoffs")
  })
})
