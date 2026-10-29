import { cleanup, render } from "@solidjs/testing-library"
import type { User } from "firebase/auth"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { RouterSuggestionSnapshot } from "@/api/routerSuggestions"
import type { RemoteSessionScope } from "@/hooks/useRemoteSession"
import { useRouterSuggestion } from "./useRouterSuggestion"

const get = vi.hoisted(() => vi.fn())
const runtime = vi.hoisted(() => ({ api: "https://pr-test-api.heyditto.ai" }))
vi.mock("@/firebaseConfig", () => ({ getAPIBaseURL: () => runtime.api }))
vi.mock("@/api/routerSuggestions", () => ({
  getRouterSuggestion: (...args: unknown[]) => get(...args),
}))
const nativeSessionId = "b115064c-9110-46fa-a545-dcb4c07a1bcc"
const endpointId = "62a0b3c9-50a6-44bd-a755-ff1a772106e1"
function scope(generation = 1): RemoteSessionScope {
  return {
    user: { uid: "owner" } as User,
    accountVersion: 1,
    generation,
    graphKgId: "app_team",
    threadId: "visible-thread",
    controlId: "launcher-alias",
  }
}
function snapshot(
  revision = 1,
  text = "Retest the remaining case"
): RouterSuggestionSnapshot {
  return {
    revision,
    turnKey: `turn-${revision}`,
    suggestion: {
      id: `candidate-${revision}`,
      source: "claude-router",
      text,
      controlId: "launcher-alias",
      threadId: "visible-thread",
      kgId: "app_team",
      nativeSessionId,
      endpointId,
      revision,
      turnKey: `turn-${revision}`,
      inferenceSessionId: "internal-inference-session",
      createdAt: new Date(Date.now() - 100).toISOString(),
      expiresAt: new Date(Date.now() + 120_000).toISOString(),
    },
  }
}
function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((done, fail) => {
    resolve = done
    reject = fail
  })
  return { resolve, reject, promise }
}
const flush = () => vi.advanceTimersByTimeAsync(0)
function mount() {
  const [current, setScope] = createSignal<RemoteSessionScope | null>(scope())
  const [enabled, setEnabled] = createSignal(true)
  const [blocked, setBlocked] = createSignal(false)
  const [revision, setRevision] = createSignal(0)
  const [turn, setTurn] = createSignal("")
  let capture!: ReturnType<typeof useRouterSuggestion>
  function Probe() {
    capture = useRouterSuggestion({
      scope: current,
      target: () =>
        current() ? { ...current()!, nativeSessionId, endpointId } : null,
      enabled,
      blocked,
      draftRevision: revision,
      localTurn: turn,
    })
    return null
  }
  render(() => <Probe />)
  return { capture, setScope, setEnabled, setBlocked, setRevision, setTurn }
}
beforeEach(() => {
  runtime.api = "https://pr-test-api.heyditto.ai"
  vi.useFakeTimers()
  vi.setSystemTime(new Date("2026-10-29T04:00:00Z"))
  get.mockReset().mockResolvedValue(snapshot())
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

it("revalidates at acceptance, returns text only, and suppresses same-generation replay", async () => {
  const h = mount()
  await flush()
  expect(h.capture.candidate()?.text).toBe("Retest the remaining case")
  expect(get).toHaveBeenCalledTimes(1)
  expect(await h.capture.accept()).toBe("Retest the remaining case")
  expect(get).toHaveBeenCalledTimes(2)
  expect(h.capture.candidate()).toBeNull()
  expect(await h.capture.accept()).toBeNull()
  await vi.advanceTimersByTimeAsync(5_000)
  expect(h.capture.candidate()).toBeNull()
  expect(get.mock.calls[1][1].uid).toBe("owner")
})

it("rejects a ghost invalidated by native main ingress between polls", async () => {
  const h = mount()
  await flush()
  get.mockResolvedValueOnce({
    suggestion: null,
    revision: 2,
    turnKey: "turn-2",
  })
  expect(await h.capture.accept()).toBeNull()
  expect(h.capture.candidate()).toBeNull()
  await vi.advanceTimersByTimeAsync(5_000)
  expect(h.capture.candidate()).toBeNull()
})

it("does not resurrect an older response after a newer null slot", async () => {
  const h = mount()
  await flush()
  get.mockResolvedValueOnce({
    suggestion: null,
    revision: 3,
    turnKey: "turn-3",
  })
  await vi.advanceTimersByTimeAsync(5_000)
  expect(h.capture.candidate()).toBeNull()
  await vi.advanceTimersByTimeAsync(5_000)
  expect(h.capture.candidate()).toBeNull()
})

it("ignores aborted out-of-order polls even if the transport still resolves", async () => {
  const first = deferred<RouterSuggestionSnapshot>()
  get.mockReturnValueOnce(first.promise).mockResolvedValueOnce(snapshot(2))
  const h = mount()
  await vi.advanceTimersByTimeAsync(5_000)
  expect(h.capture.candidate()?.revision).toBe(2)
  expect((get.mock.calls[0][2] as AbortSignal).aborted).toBe(true)
  first.resolve(snapshot(1))
  await flush()
  expect(h.capture.candidate()?.revision).toBe(2)
})

it("keeps typed-then-cleared edits fenced even before the first snapshot arrived", async () => {
  const pending = deferred<RouterSuggestionSnapshot>()
  get.mockReturnValueOnce(pending.promise)
  const h = mount()
  h.setRevision(1)
  h.setBlocked(true)
  await flush()
  h.setRevision(2)
  h.setBlocked(false)
  await flush()
  pending.resolve(snapshot())
  await flush()
  expect(h.capture.candidate()).toBeNull()
  get.mockResolvedValueOnce(snapshot(2))
  await vi.advanceTimersByTimeAsync(5_000)
  expect(h.capture.candidate()?.revision).toBe(2)
})

it("suppresses a shown candidate after editing and clearing the draft", async () => {
  const h = mount()
  await flush()
  h.setRevision(1)
  h.setBlocked(true)
  await flush()
  expect(h.capture.candidate()).toBeNull()
  h.setRevision(2)
  h.setBlocked(false)
  await flush()
  expect(h.capture.candidate()).toBeNull()
  get.mockResolvedValueOnce(snapshot(2))
  await vi.advanceTimersByTimeAsync(5_000)
  expect(h.capture.candidate()?.revision).toBe(2)
})

it("preserves a dismissal across A → B → A and keeps accounts separate", async () => {
  const h = mount()
  await flush()
  h.capture.dismiss()
  await flush()
  h.setScope({ ...scope(2), graphKgId: "app_other" })
  await flush()
  h.setScope(scope(3))
  await flush()
  expect(h.capture.candidate()).toBeNull()
  h.setScope({
    ...scope(4),
    user: { uid: "another-owner" } as User,
    accountVersion: 2,
  })
  await flush()
  expect(h.capture.candidate()?.revision).toBe(1)
})

it("expires visible text without waiting for the next poll", async () => {
  const value = snapshot()
  value.suggestion!.expiresAt = new Date(Date.now() + 1_000).toISOString()
  get.mockResolvedValue(value)
  const h = mount()
  await flush()
  expect(h.capture.candidate()).not.toBeNull()
  await vi.advanceTimersByTimeAsync(1_001)
  expect(h.capture.candidate()).toBeNull()
  expect(await h.capture.accept()).toBeNull()
  expect(get).toHaveBeenCalledTimes(1)
})

it.each(["edit", "turn", "account", "revoke"])(
  "ignores an acceptance after %s changes",
  async (change) => {
    const h = mount()
    await flush()
    const pending = deferred<RouterSuggestionSnapshot>()
    get.mockReturnValueOnce(pending.promise)
    const acceptance = h.capture.accept()
    if (change === "edit") h.setRevision(1)
    else if (change === "turn") h.setTurn("next-local-turn")
    else if (change === "account")
      h.setScope({ ...scope(2), user: { uid: "new" } as User })
    else h.setEnabled(false)
    pending.resolve(snapshot())
    expect(await acceptance).toBeNull()
    expect((get.mock.calls[1][2] as AbortSignal).aborted).toBe(true)
  }
)

it("rejects an acceptance after same-account A → B → A", async () => {
  const h = mount()
  await flush()
  const pending = deferred<RouterSuggestionSnapshot>()
  get.mockReturnValueOnce(pending.promise)
  const acceptance = h.capture.accept()
  h.setScope({ ...scope(2), graphKgId: "app_other" })
  await flush()
  h.setScope(scope(3))
  await flush()
  pending.resolve(snapshot())
  expect(await acceptance).toBeNull()
})

it("clears the captured generation before local send/interrupt/answer work", async () => {
  const h = mount()
  await flush()
  h.capture.invalidate()
  await flush()
  expect(h.capture.candidate()).toBeNull()
  get.mockResolvedValueOnce(snapshot(2))
  await vi.advanceTimersByTimeAsync(5_000)
  expect(h.capture.candidate()?.revision).toBe(2)
})

it.each(["older-snapshot", "request-error"])(
  "preserves a newer polled candidate after an acceptance %s",
  async (failure) => {
    const h = mount()
    await flush()
    const original = snapshot()
    const pending = deferred<RouterSuggestionSnapshot>()
    get.mockReturnValueOnce(pending.promise)
    const acceptance = h.capture.accept()
    get.mockResolvedValueOnce(snapshot(2, "Newer suggestion"))
    await vi.advanceTimersByTimeAsync(5_000)
    expect(h.capture.candidate()?.text).toBe("Newer suggestion")
    if (failure === "older-snapshot") pending.resolve(original)
    else pending.reject(new Error("acceptance transport failed"))
    expect(await acceptance).toBeNull()
    expect(h.capture.candidate()?.text).toBe("Newer suggestion")
    expect(h.capture.candidate()?.revision).toBe(2)
  }
)

it.each(["dismiss", "edit"])(
  "retains %s fences after visiting more than 20 other identities",
  async (change) => {
    const h = mount()
    await flush()
    if (change === "dismiss") h.capture.dismiss()
    else h.setRevision(1)
    await flush()
    for (let i = 0; i < 24; i++) {
      h.setScope({ ...scope(i + 2), graphKgId: `app_other_${i}` })
      await flush()
    }
    h.setScope(scope(30))
    await flush()
    expect(h.capture.candidate()).toBeNull()
    get.mockResolvedValueOnce(snapshot(2))
    await vi.advanceTimersByTimeAsync(5_000)
    expect(h.capture.candidate()?.revision).toBe(2)
  }
)

it("rejects a fresh acceptance result after the API changes with the same account and target", async () => {
  const h = mount()
  await flush()
  const pending = deferred<RouterSuggestionSnapshot>()
  get.mockReturnValueOnce(pending.promise)
  const accepted = h.capture.accept()
  runtime.api = "https://different-api.heyditto.ai"
  pending.resolve(snapshot())
  expect(await accepted).toBeNull()
  expect(h.capture.candidate()).toBeNull()
})

it.each(["transport", "unauthorized", "forbidden"])(
  "hides an unverified offer after a %s poll failure until a successful snapshot",
  async (kind) => {
    const h = mount()
    await flush()
    expect(h.capture.candidate()?.id).toBe("candidate-1")
    get.mockRejectedValueOnce(
      kind === "transport"
        ? new Error("lost connection")
        : { status: kind === "unauthorized" ? 401 : 403 }
    )
    await vi.advanceTimersByTimeAsync(5_000)
    expect(h.capture.candidate()).toBeNull()
    expect(await h.capture.accept()).toBeNull()
    expect(get).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(h.capture.candidate()?.id).toBe("candidate-1")
  }
)
