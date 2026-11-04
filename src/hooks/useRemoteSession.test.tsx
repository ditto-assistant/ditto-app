import { cleanup, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import type { User } from "firebase/auth"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import {
  noRemoteSessionCapabilities,
  type RemoteSessionControl,
  type RemoteSessionTarget,
} from "@/api/remoteSessionAccess"
import { DittoHTTPError } from "@/types/errors"
import {
  isRemoteSessionGone,
  type RemoteSessionController,
  remoteSessionScopeKey,
  useRemoteSession,
} from "./useRemoteSession"

const mocks = vi.hoisted(() => ({
  user: (() => null) as () => User | null,
  accountVersion: (() => 0) as () => number,
  getControl: vi.fn(),
  getCommands: vi.fn(),
  listGrants: vi.fn(),
  submit: vi.fn(),
  interrupt: vi.fn(),
  answer: vi.fn(),
  grant: vi.fn(),
  revoke: vi.fn(),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => mocks.user(),
    accountScopedStateVersion: () => mocks.accountVersion(),
  }),
}))
vi.mock("@/api/remoteSessionAccess", async (original) => ({
  ...(await original<typeof import("@/api/remoteSessionAccess")>()),
  getRemoteSessionControl: (...args: unknown[]) => mocks.getControl(...args),
  getRemoteSessionCommands: (...args: unknown[]) => mocks.getCommands(...args),
  listRemoteSessionGrants: (...args: unknown[]) => mocks.listGrants(...args),
  submitRemoteSessionTurn: (...args: unknown[]) => mocks.submit(...args),
  interruptRemoteSessionTurn: (...args: unknown[]) => mocks.interrupt(...args),
  answerRemoteSessionPrompt: (...args: unknown[]) => mocks.answer(...args),
  grantRemoteSessionControl: (...args: unknown[]) => mocks.grant(...args),
  revokeRemoteSessionControl: (...args: unknown[]) => mocks.revoke(...args),
}))

const target: RemoteSessionTarget = {
  threadId: "visible-thread",
  graphKgId: "app_team",
  controlId: "launcher-alias",
}
const ownerCapabilities = {
  canPrompt: true,
  canManageAccess: true,
  canInterrupt: true,
  canRunCommands: true,
  canAnswerPrompts: true,
  canContinueInCloud: true,
}
function control(
  value: RemoteSessionTarget = target,
  owner = true
): RemoteSessionControl {
  return {
    threadId: value.threadId,
    graphKgId: value.graphKgId,
    controlId: value.controlId,
    placement: { kind: owner ? "local" : "none" },
    capabilities: owner
      ? ownerCapabilities
      : { ...noRemoteSessionCapabilities },
    permissionReason: owner ? "owner" : "not_shared",
  }
}
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}
function mount(
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
) {
  const [user, setUser] = createSignal<User | null>({ uid: "owner" } as User)
  const [version, setVersion] = createSignal(1)
  const [selected, setSelected] = createSignal<RemoteSessionTarget | null>(
    target
  )
  mocks.user = user
  mocks.accountVersion = version
  let remote!: RemoteSessionController
  function Probe() {
    remote = useRemoteSession(selected)
    return (
      <span data-testid="permission">
        {remote.control()?.capabilities.canPrompt ? "allowed" : "denied"}
      </span>
    )
  }
  const view = render(() => (
    <QueryClientProvider client={client}>
      <Probe />
    </QueryClientProvider>
  ))
  return { remote, setSelected, setUser, setVersion, client, view }
}
// TanStack Solid Query v6 runs a manual refetch as a quiet refresh, so the
// observer's fetchStatus stays idle; the cache entry is the source of truth.
function currentControlFetchStatus(h: ReturnType<typeof mount>) {
  const current = h.remote.scope()!
  return h.client.getQueryState([
    ...remoteSessionScopeKey("sessionControl", current),
    current.generation,
  ])?.fetchStatus
}
beforeEach(() => {
  for (const item of Object.values(mocks))
    if (vi.isMockFunction(item)) item.mockReset()
  mocks.getControl.mockImplementation(async (value) => control(value))
  mocks.getCommands.mockResolvedValue({ commands: [] })
  mocks.listGrants.mockResolvedValue([])
  mocks.submit.mockResolvedValue({ turnId: "turn", status: "delivered" })
})
afterEach(cleanup)

it("fences older polls on both sides of an explicit connection check", async () => {
  const h = mount()
  await waitFor(() =>
    expect(h.remote.control()?.capabilities.canPrompt).toBe(true)
  )
  const oldPoll = deferred<RemoteSessionControl>()
  const checked = deferred<RemoteSessionControl>()
  const midPoll = deferred<RemoteSessionControl>()
  mocks.getControl
    .mockReturnValueOnce(oldPoll.promise)
    .mockReturnValueOnce(checked.promise)
    .mockReturnValueOnce(midPoll.promise)
  const oldRefresh = h.remote.refetch()
  await waitFor(() => expect(mocks.getControl).toHaveBeenCalledTimes(2))
  const checking = h.remote.checkConnection()
  await waitFor(() => expect(mocks.getControl).toHaveBeenCalledTimes(3))
  expect((mocks.getControl.mock.calls[1][2] as AbortSignal).aborted).toBe(true)
  const midRefresh = h.remote.refetch()
  await waitFor(() => expect(mocks.getControl).toHaveBeenCalledTimes(4))
  checked.resolve({ ...control(), online: false })
  await checking
  await waitFor(() => expect(h.remote.control()?.online).toBe(false))
  expect((mocks.getControl.mock.calls[3][2] as AbortSignal).aborted).toBe(true)
  oldPoll.resolve({ ...control(), online: true })
  midPoll.resolve({ ...control(), online: true })
  await Promise.allSettled([oldRefresh, midRefresh])
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(h.remote.control()?.online).toBe(false)
  expect(mocks.submit).not.toHaveBeenCalled()
})

it("does not publish an explicit check after its account changes", async () => {
  const h = mount()
  await waitFor(() => expect(h.remote.control()).toBeDefined())
  const checked = deferred<RemoteSessionControl>()
  mocks.getControl.mockReturnValueOnce(checked.promise)
  const checking = h.remote.checkConnection()
  await waitFor(() => expect(mocks.getControl).toHaveBeenCalledTimes(2))
  h.setUser({ uid: "other" } as User)
  h.setVersion(2)
  flush()
  await waitFor(() => expect(mocks.getControl).toHaveBeenCalledTimes(3))
  checked.resolve({ ...control(), online: false })
  expect(await checking).toBeUndefined()
  expect(h.remote.scope()?.user.uid).toBe("other")
  expect(h.remote.control()?.online).not.toBe(false)
})

it("keeps a later poll that completed during a connection check and returns its answer", async () => {
  const h = mount()
  await waitFor(() => expect(h.remote.control()).toBeDefined())
  const checked = deferred<RemoteSessionControl>()
  mocks.getControl.mockReturnValueOnce(checked.promise)
  const checking = h.remote.checkConnection()
  await waitFor(() => expect(mocks.getControl).toHaveBeenCalledTimes(2))
  mocks.getControl.mockResolvedValueOnce({ ...control(), online: false })
  await h.remote.refetch()
  await waitFor(() => expect(h.remote.control()?.online).toBe(false))
  checked.resolve({ ...control(), online: true })
  expect((await checking)?.online).toBe(false)
  expect(h.remote.control()?.online).toBe(false)
})

it("refreshes the directory when an explicit check finds the session gone", async () => {
  const h = mount()
  await waitFor(() => expect(h.remote.control()).toBeDefined())
  const invalidate = vi.spyOn(h.client, "invalidateQueries")
  const gone = new DittoHTTPError(404, "session not found", {
    payload: { code: "session_not_found" },
  })
  mocks.getControl.mockRejectedValueOnce(gone)
  await expect(h.remote.checkConnection()).rejects.toBe(gone)
  expect(invalidate).toHaveBeenCalledWith({
    queryKey: ["remoteSessionDirectory"],
  })
})

it("rechecks instead of trusting an older result when the newer cache is removed", async () => {
  const h = mount()
  await waitFor(() => expect(h.remote.control()).toBeDefined())
  const checked = deferred<RemoteSessionControl>()
  mocks.getControl.mockReturnValueOnce(checked.promise)
  const checking = h.remote.checkConnection()
  await waitFor(() => expect(mocks.getControl).toHaveBeenCalledTimes(2))
  const current = h.remote.scope()!
  const key = [
    ...remoteSessionScopeKey("sessionControl", current),
    current.generation,
  ]
  h.client.setQueryData(key, {
    generation: current.generation,
    control: { ...control(), online: false },
  })
  h.client.removeQueries({ queryKey: key, exact: true })
  mocks.getControl.mockResolvedValueOnce({ ...control(), online: false })
  checked.resolve({ ...control(), online: true })
  expect((await checking)?.online).toBe(false)
  expect(mocks.getControl).toHaveBeenCalledTimes(3)
})

it("keeps a replacement query's newer answer even if its update count matches", async () => {
  const h = mount()
  await waitFor(() => expect(h.remote.control()).toBeDefined())
  const checked = deferred<RemoteSessionControl>()
  mocks.getControl.mockReturnValueOnce(checked.promise)
  const checking = h.remote.checkConnection()
  await waitFor(() => expect(mocks.getControl).toHaveBeenCalledTimes(2))
  const current = h.remote.scope()!
  const key = [
    ...remoteSessionScopeKey("sessionControl", current),
    current.generation,
  ]
  h.client.removeQueries({ queryKey: key, exact: true })
  h.client.setQueryData(key, {
    generation: current.generation,
    control: { ...control(), online: false },
  })
  checked.resolve({ ...control(), online: true })
  expect((await checking)?.online).toBe(false)
})

it("leaves connectivity unverified after repeated cache replacement races", async () => {
  const h = mount()
  await waitFor(() => expect(h.remote.control()).toBeDefined())
  const first = deferred<RemoteSessionControl>()
  const second = deferred<RemoteSessionControl>()
  mocks.getControl
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(second.promise)
  const checking = h.remote.checkConnection()
  await waitFor(() => expect(mocks.getControl).toHaveBeenCalledTimes(2))
  const current = h.remote.scope()!
  const key = [
    ...remoteSessionScopeKey("sessionControl", current),
    current.generation,
  ]
  h.client.removeQueries({ queryKey: key, exact: true })
  first.resolve({ ...control(), online: true })
  await waitFor(() => expect(mocks.getControl).toHaveBeenCalledTimes(3))
  h.client.setQueryData(key, {
    generation: current.generation,
    control: { ...control(), online: false },
  })
  h.client.removeQueries({ queryKey: key, exact: true })
  second.resolve({ ...control(), online: true })
  expect(await checking).toBeUndefined()
})

it("does not publish an old graph response after A → B → A", async () => {
  const first = deferred<RemoteSessionControl>(),
    other = deferred<RemoteSessionControl>(),
    current = deferred<RemoteSessionControl>()
  mocks.getControl
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(other.promise)
    .mockReturnValueOnce(current.promise)
  const h = mount()
  await waitFor(() => expect(mocks.getControl).toHaveBeenCalledTimes(1))
  const oldScope = h.remote.scope()!
  h.setSelected({ ...target, graphKgId: "app_other" })
  flush()
  await waitFor(() => expect(mocks.getControl).toHaveBeenCalledTimes(2))
  h.setSelected({ ...target })
  flush()
  await waitFor(() => expect(mocks.getControl).toHaveBeenCalledTimes(3))
  first.resolve(control())
  other.resolve(control({ ...target, graphKgId: "app_other" }))
  await Promise.resolve()
  expect(h.remote.isCurrent(oldScope)).toBe(false)
  expect(screen.getByTestId("permission").textContent).toBe("denied")
  current.resolve(control(target, false))
  await waitFor(() =>
    expect(h.remote.control()?.permissionReason).toBe("not_shared")
  )
  expect(screen.getByTestId("permission").textContent).toBe("denied")
})

it("keeps an old send bound to its captured account without cancelling the new GET", async () => {
  const sent = deferred<{ turnId: string; status: "delivered" }>()
  mocks.submit.mockReturnValue(sent.promise)
  const h = mount()
  await waitFor(() =>
    expect(h.remote.control()?.capabilities.canPrompt).toBe(true)
  )
  const oldScope = h.remote.scope()!
  const sending = h.remote.submit({ text: "Owned prompt", attachmentIds: [] })
  await waitFor(() => expect(mocks.submit).toHaveBeenCalledTimes(1))
  const next = deferred<RemoteSessionControl>()
  mocks.getControl.mockReturnValueOnce(next.promise)
  // One flush commits both writes together, as the old batch did.
  h.setUser({ uid: "other-account" } as User)
  h.setVersion(2)
  flush()
  await waitFor(() => expect(mocks.getControl).toHaveBeenCalledTimes(2))
  const signal = mocks.getControl.mock.calls[1][2] as AbortSignal
  sent.resolve({ turnId: "turn", status: "delivered" })
  await sending
  expect(mocks.submit.mock.calls[0][0]).toBe(oldScope)
  expect(mocks.submit.mock.calls[0][2].uid).toBe("owner")
  expect(signal.aborted).toBe(false)
  expect(h.remote.query.fetchStatus).toBe("fetching")
  next.resolve(control(target, false))
  await waitFor(() =>
    expect(h.remote.control()?.capabilities.canPrompt).toBe(false)
  )
})

it("does not cancel a newer active GET when an old same-account send settles after A → B → A", async () => {
  const sent = deferred<{ turnId: string; status: "delivered" }>()
  mocks.submit.mockReturnValue(sent.promise)
  const h = mount()
  await waitFor(() =>
    expect(h.remote.control()?.capabilities.canPrompt).toBe(true)
  )
  const oldScope = h.remote.scope()!
  const sending = h.remote.submit({ text: "Owned prompt", attachmentIds: [] })
  await waitFor(() => expect(mocks.submit).toHaveBeenCalledTimes(1))
  h.setSelected({ ...target, graphKgId: "app_other" })
  flush()
  await waitFor(() => expect(mocks.getControl).toHaveBeenCalledTimes(2))
  h.setSelected({ ...target })
  flush()
  await waitFor(() => expect(mocks.getControl).toHaveBeenCalledTimes(3))
  await waitFor(() => expect(h.remote.query.fetchStatus).toBe("idle"))
  expect(h.remote.scope()?.generation).not.toBe(oldScope.generation)

  // A refetch with existing data can be cancelled by active invalidation.
  // Holding an initial GET alone would not discriminate the broken behavior.
  const next = deferred<RemoteSessionControl>()
  mocks.getControl.mockReturnValueOnce(next.promise)
  const fetching = h.remote.refetch()
  await waitFor(() => expect(mocks.getControl).toHaveBeenCalledTimes(4))
  const signal = mocks.getControl.mock.calls[3][2] as AbortSignal
  sent.resolve({ turnId: "turn", status: "delivered" })
  await sending
  expect(signal.aborted).toBe(false)
  expect(mocks.getControl).toHaveBeenCalledTimes(4)
  expect(currentControlFetchStatus(h)).toBe("fetching")
  next.resolve(control(target, false))
  await fetching
  await waitFor(() =>
    expect(h.remote.control()?.permissionReason).toBe("not_shared")
  )
})

it("separates a prompt grant from owner actions and explicit slash commands", async () => {
  mocks.getControl.mockImplementation(async (value) => ({
    ...control(value, false),
    capabilities: { ...noRemoteSessionCapabilities, canPrompt: true },
    permissionReason: "granted",
  }))
  const h = mount()
  await waitFor(() =>
    expect(h.remote.control()?.capabilities.canPrompt).toBe(true)
  )
  await h.remote.submit({ text: "A normal prompt", attachmentIds: [] })
  await expect(
    h.remote.submit({ text: "/compact", attachmentIds: [] })
  ).rejects.toThrow("terminal input")
  await expect(h.remote.interrupt()).rejects.toThrow("permission")
  await expect(h.remote.answer("permission-question", "yes")).rejects.toThrow(
    "permission"
  )
  await expect(h.remote.grant("someone-else")).rejects.toThrow("permission")
  await expect(h.remote.revoke("someone-else")).rejects.toThrow("permission")
  expect(mocks.submit).toHaveBeenCalledTimes(1)
  for (const action of [
    mocks.interrupt,
    mocks.answer,
    mocks.grant,
    mocks.revoke,
    mocks.getCommands,
    mocks.listGrants,
  ])
    expect(action).not.toHaveBeenCalled()
})

it("keeps the owner’s access list scoped when changing sessions", async () => {
  const list = deferred<never[]>()
  mocks.listGrants.mockReturnValue(list.promise)
  const h = mount()
  await waitFor(() =>
    expect(h.remote.control()?.capabilities.canManageAccess).toBe(true)
  )
  h.remote.setAccessOpen(true)
  flush()
  await waitFor(() => expect(mocks.listGrants).toHaveBeenCalledTimes(1))
  const captured = h.remote.scope()!
  h.setSelected({ ...target, threadId: "another-visible-thread" })
  flush()
  await waitFor(() => expect(h.remote.accessOpen()).toBe(false))
  list.resolve([])
  expect(h.remote.isCurrent(captured)).toBe(false)
  expect(h.remote.grants()).toEqual([])
  expect(mocks.listGrants.mock.calls[0][0]).toBe(captured)
})

it("starts a new generation on remount instead of adopting another controller’s cache", async () => {
  const h = mount()
  await waitFor(() =>
    expect(h.remote.control()?.capabilities.canPrompt).toBe(true)
  )
  const old = h.remote.scope()!
  h.view.unmount()
  mocks.getControl.mockImplementation(async (value) => control(value, false))
  const next = mount(h.client)
  await waitFor(() => expect(mocks.getControl).toHaveBeenCalledTimes(2))
  await waitFor(() =>
    expect(next.remote.control()?.capabilities.canPrompt).toBe(false)
  )
  expect(next.remote.scope()?.generation).not.toBe(old.generation)
})

it("latches all capabilities denied after an owner action rejects until a fresh control response", async () => {
  const h = mount()
  await waitFor(() =>
    expect(h.remote.control()?.capabilities.canAnswerPrompts).toBe(true)
  )
  const fresh = deferred<RemoteSessionControl>()
  mocks.getControl.mockReturnValueOnce(fresh.promise)
  mocks.answer.mockRejectedValue({ status: 403, code: "session_prompt_denied" })
  await expect(h.remote.answer("native-dialog", "yes")).rejects.toMatchObject({
    code: "session_prompt_denied",
  })
  expect(h.remote.control()?.capabilities).toEqual(noRemoteSessionCapabilities)
  await waitFor(() => expect(mocks.getControl).toHaveBeenCalledTimes(2))
  expect(h.remote.control()?.capabilities.canPrompt).toBe(false)
  fresh.resolve(control(target, false))
  await waitFor(() =>
    expect(h.remote.control()?.permissionReason).toBe("not_shared")
  )
})

function modernControl(value = target): RemoteSessionControl {
  return {
    ...control(value),
    harness: "claude-code",
    mode: "tui",
    capabilities: {
      ...ownerCapabilities,
      promptDelivery: {
        queue: true,
        steer: true,
        interrupt: true,
        nativeScheduling: false,
      },
    },
  }
}

it("keeps physical Stop mutation independent from a held Queue submission", async () => {
  mocks.getControl.mockImplementation(async (value) => modernControl(value))
  const submitted = deferred<{ turnId: string; status: string }>()
  const interrupted = deferred<void>()
  mocks.submit.mockReturnValue(submitted.promise)
  mocks.interrupt.mockReturnValue(interrupted.promise)
  const h = mount()
  await waitFor(() =>
    expect(h.remote.control()?.capabilities.promptDelivery?.queue).toBe(true)
  )
  const send = h.remote.submit({
    text: "queued",
    attachmentIds: [],
    kind: "prompt",
    deliveryMode: "queue",
  })
  await waitFor(() => expect(h.remote.submitting()).toBe(true))
  expect(h.remote.interrupting()).toBe(false)
  const stop = h.remote.interrupt()
  await waitFor(() => expect(mocks.interrupt).toHaveBeenCalledTimes(1))
  expect(h.remote.interrupting()).toBe(true)
  expect(h.remote.submitting()).toBe(true)
  submitted.resolve({ turnId: "queue", status: "queued" })
  await send
  expect(h.remote.submitting()).toBe(false)
  expect(h.remote.interrupting()).toBe(true)
  interrupted.resolve()
  await stop
  expect(h.remote.interrupting()).toBe(false)
  expect(mocks.submit.mock.calls[0][0]).toBe(mocks.interrupt.mock.calls[0][0])
})

it.each(["grantee", "unadvertised", "non-Claude", "command"])(
  "refuses a direct unsupported steering action for %s before API submission",
  async (kind) => {
    mocks.getControl.mockImplementation(async (value) => {
      const c = modernControl(value)
      if (kind === "grantee") c.permissionReason = "granted"
      if (kind === "unadvertised") c.capabilities.promptDelivery = undefined
      if (kind === "non-Claude") c.harness = "codex"
      return c
    })
    const h = mount()
    await waitFor(() =>
      expect(h.remote.control()?.capabilities.canPrompt).toBe(true)
    )
    await expect(
      h.remote.submit({
        text: "control",
        attachmentIds: [],
        deliveryMode: "steer",
        kind: kind === "command" ? "command" : "prompt",
        ...(kind === "command"
          ? { command: { name: "compact", args: "" } }
          : {}),
      })
    ).rejects.toThrow()
    expect(mocks.submit).not.toHaveBeenCalled()
  }
)

it("does not downgrade a supported session after an unconfirmed delivery or unavailable Stop", async () => {
  mocks.getControl.mockImplementation(async (value) => modernControl(value))
  mocks.submit.mockRejectedValue({
    status: 409,
    code: "session_delivery_unconfirmed",
  })
  mocks.interrupt.mockRejectedValue({
    status: 409,
    code: "session_control_unavailable",
  })
  const h = mount()
  await waitFor(() =>
    expect(h.remote.control()?.capabilities.promptDelivery?.steer).toBe(true)
  )
  await expect(
    h.remote.submit({
      text: "check native",
      attachmentIds: [],
      deliveryMode: "steer",
      kind: "prompt",
    })
  ).rejects.toMatchObject({ code: "session_delivery_unconfirmed" })
  expect(h.remote.control()?.capabilities.promptDelivery?.steer).toBe(true)
  expect(h.remote.control()?.capabilities.canPrompt).toBe(true)
  await expect(h.remote.interrupt()).rejects.toMatchObject({
    code: "session_control_unavailable",
  })
  expect(h.remote.control()?.capabilities.canInterrupt).toBe(true)
  expect(mocks.submit).toHaveBeenCalledTimes(1)
  expect(mocks.interrupt).toHaveBeenCalledTimes(1)
})

it.each([false, undefined])(
  "honors explicit interrupt support while preserving legacy Stop (declared=%s)",
  async (declared) => {
    mocks.getControl.mockImplementation(async () => {
      const value = modernControl()
      if (declared === undefined) value.capabilities.promptDelivery = undefined
      else value.capabilities.promptDelivery!.interrupt = declared
      return value
    })
    const h = mount()
    await waitFor(() =>
      expect(h.remote.control()?.capabilities.canInterrupt).toBe(true)
    )
    if (declared === false) {
      await expect(h.remote.interrupt()).rejects.toThrow("permission")
      expect(mocks.interrupt).not.toHaveBeenCalled()
    } else {
      await h.remote.interrupt()
      expect(mocks.interrupt).toHaveBeenCalledTimes(1)
    }
    expect(h.remote.control()?.capabilities.canPrompt).toBe(true)
  }
)

// DITTO-1222: an ended session answered 404 `session_not_found` every 15 s,
// twice (one retry), for as long as its thread stayed open.
function controlQuery(h: ReturnType<typeof mount>) {
  const current = h.remote.scope()!
  return h.client.getQueryCache().find({
    queryKey: [
      ...remoteSessionScopeKey("sessionControl", current),
      current.generation,
    ],
    exact: true,
  })!
}
type PollOptions = {
  refetchInterval: (query: unknown) => number | false
  retry: (failureCount: number, error: unknown) => boolean
}

it("stops polling and retrying a session the backend says is gone", async () => {
  const gone = new DittoHTTPError(404, "session not found", {
    payload: { code: "session_not_found" },
  })
  mocks.getControl.mockRejectedValue(gone)
  const h = mount()
  const invalidate = vi.spyOn(h.client, "invalidateQueries")
  await waitFor(() => expect(h.remote.query.isError).toBe(true))
  // No retry: the first answer is the verdict.
  expect(mocks.getControl).toHaveBeenCalledTimes(1)
  expect(isRemoteSessionGone(gone)).toBe(true)
  expect(h.remote.gone()).toBe(true)
  const query = controlQuery(h)
  const options = query.options as unknown as PollOptions
  expect(options.refetchInterval(query)).toBe(false)
  expect(options.retry(0, gone)).toBe(false)
  // The directory still listing it is the stale reference: refresh it.
  expect(invalidate).toHaveBeenCalledWith({
    queryKey: ["remoteSessionDirectory"],
  })
})

it("keeps polling and retrying through an ordinary failure", async () => {
  const outage = new DittoHTTPError(503, "unavailable", {
    payload: { code: "unavailable" },
  })
  mocks.getControl.mockRejectedValue(outage)
  const h = mount()
  // One retry runs first, after TanStack's default ~1 s backoff.
  await waitFor(() => expect(h.remote.query.isError).toBe(true), {
    timeout: 5_000,
  })
  expect(mocks.getControl).toHaveBeenCalledTimes(2)
  expect(h.remote.gone()).toBe(false)
  const query = controlQuery(h)
  const options = query.options as unknown as PollOptions
  expect(options.refetchInterval(query)).toBe(15_000)
  expect(options.retry(0, outage)).toBe(true)
  expect(options.retry(1, outage)).toBe(false)
  // A bare proxy 404 without the backend's code is not a verdict.
  expect(isRemoteSessionGone(new DittoHTTPError(404, "Not Found"))).toBe(false)
})
