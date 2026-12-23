import { describe, expect, it, vi } from "vitest"
import type { OnboardingJourney } from "@/api/onboarding"
import { DittoHTTPError } from "@/types/errors"
import { type OnboardingCommand, OnboardingQueue } from "./onboardingQueue"

export function fixture(revision = 3): OnboardingJourney {
  return {
    id: "journey-1",
    templateId: "google-docs-notion",
    templateVersion: 1,
    revision,
    stage: "setting_up",
    dismissed: false,
    agentId: "agent-1",
    acquisition: {},
    createdAt: "",
    updatedAt: "",
    requirements: [
      {
        id: "google-docs",
        label: "Google Docs",
        kind: "app_connection",
        provider: "composio",
        toolkitSlug: "googledocs",
        required: true,
        status: "unresolved",
        accounts: [],
      },
      {
        id: "notion",
        label: "Notion",
        kind: "app_connection",
        provider: "composio",
        toolkitSlug: "notion",
        required: true,
        status: "unresolved",
        accounts: [],
      },
    ],
  }
}
function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}
const tick = async () => {
  for (let n = 0; n < 6; n++) await Promise.resolve()
}
function harness() {
  let server = fixture()
  const requests: {
    command: OnboardingCommand
    revision: number
    response: ReturnType<typeof deferred<OnboardingJourney>>
  }[] = []
  const send = vi.fn((command: OnboardingCommand, revision: number) => {
    const response = deferred<OnboardingJourney>()
    requests.push({ command, revision, response })
    return response.promise
  })
  const options = {
    send,
    refresh: vi.fn(async () => server),
    changed: vi.fn(),
    saved: vi.fn(),
    persist: vi.fn(),
  }
  const queue = new OnboardingQueue(server, options)
  const complete = (index: number) => {
    const command = requests[index].command
    server = { ...server, revision: server.revision + 1 }
    if (command.kind === "select")
      server = {
        ...server,
        requirements: server.requirements.map((r) =>
          r.id === command.slot
            ? { ...r, status: "connected", connectionId: command.connectionId }
            : r
        ),
      }
    if (command.kind === "dismiss")
      server = { ...server, dismissed: command.dismissed }
    if (command.kind === "activate") server = { ...server, stage: "ready" }
    requests[index].response.resolve(server)
    return server
  }
  return {
    queue,
    requests,
    options,
    complete,
    server: () => server,
    setServer: (value: OnboardingJourney) => {
      server = value
    },
  }
}

it("lets a corrected choice replace a failed selection before retrying", async () => {
  const h = harness()
  const failed = h.queue
    .enqueue({ kind: "select", slot: "google-docs", connectionId: "removed" })
    .catch(() => {})
  h.requests[0].response.reject(new Error("Account unavailable"))
  await failed
  const corrected = h.queue.enqueue({
    kind: "select",
    slot: "google-docs",
    connectionId: "active",
  })
  expect(h.requests).toHaveLength(2)
  expect(h.requests[1].command).toEqual({
    kind: "select",
    slot: "google-docs",
    connectionId: "active",
  })
  h.complete(1)
  await corrected
})

describe("onboarding write queue", () => {
  it("shows fast selections immediately and serializes activation using acknowledged revisions", async () => {
    const h = harness()
    const a = h.queue.enqueue({
      kind: "select",
      slot: "google-docs",
      connectionId: "docs-work",
    })
    const b = h.queue.enqueue({
      kind: "select",
      slot: "notion",
      connectionId: "notion-work",
    })
    const active = h.queue.enqueue({ kind: "activate" })
    expect(h.queue.view.requirements.map((r) => r.status)).toEqual([
      "connected",
      "connected",
    ])
    expect(h.queue.view.stage).toBe("setting_up")
    expect(h.requests).toHaveLength(1)
    h.queue.adopt(fixture(2))
    expect(h.queue.view.requirements[1].connectionId).toBe("notion-work")
    h.complete(0)
    await a
    await tick()
    expect(h.requests[1].revision).toBe(4)
    expect(h.options.saved.mock.calls[0][0].requirements[1].status).toBe(
      "unresolved"
    )
    h.queue.adopt(fixture(3))
    expect(h.queue.view.requirements[1].connectionId).toBe("notion-work")
    h.complete(1)
    await b
    await tick()
    expect(h.requests[2]).toMatchObject({
      command: { kind: "activate" },
      revision: 5,
    })
    h.complete(2)
    expect((await active).stage).toBe("ready")
    expect(h.queue.view.revision).toBe(6)
    expect(h.queue.selections).toEqual([])
  })
  it("saves pending choices before finish-later and returns durable dismissed state", async () => {
    const h = harness()
    const selection = h.queue.enqueue({
      kind: "select",
      slot: "google-docs",
      connectionId: "docs-work",
    })
    const leave = h.queue.enqueue({ kind: "dismiss", dismissed: true })
    const left = vi.fn()
    void leave.then(left)
    expect(left).not.toHaveBeenCalled()
    expect(h.requests).toHaveLength(1)
    h.complete(0)
    await selection
    await tick()
    expect(h.requests[1]).toMatchObject({
      command: { kind: "dismiss", dismissed: true },
      revision: 4,
    })
    expect(left).not.toHaveBeenCalled()
    const saved = h.complete(1)
    await leave
    await tick()
    const reopened = new OnboardingQueue(saved, h.options)
    expect(reopened.view.dismissed).toBe(true)
    expect(reopened.view.requirements[0].connectionId).toBe("docs-work")
    expect(left).toHaveBeenCalledOnce()
  })
  it("refreshes and retries a real 409 with the server's revision", async () => {
    const h = harness()
    h.setServer(fixture(9))
    const promise = h.queue.enqueue({
      kind: "select",
      slot: "google-docs",
      connectionId: "docs-work",
    })
    h.requests[0].response.reject(new DittoHTTPError(409, "revision conflict"))
    await tick()
    expect(h.options.refresh).toHaveBeenCalledOnce()
    expect(h.requests[1].revision).toBe(9)
    h.complete(1)
    await promise
    expect(h.queue.view.revision).toBe(10)
  })
  it("retains failed choices for retry and never activates past a failed save", async () => {
    const h = harness()
    const a = h.queue
      .enqueue({
        kind: "select",
        slot: "google-docs",
        connectionId: "docs-work",
      })
      .catch(() => {})
    const b = h.queue
      .enqueue({ kind: "select", slot: "notion", connectionId: "notion-work" })
      .catch(() => {})
    const active = h.queue.enqueue({ kind: "activate" }).catch(() => {})
    h.requests[0].response.reject(new Error("offline"))
    await Promise.all([a, b, active])
    expect(h.requests).toHaveLength(1)
    expect(h.queue.error).toBeInstanceOf(Error)
    expect(h.queue.selections).toHaveLength(2)
    expect(h.options.persist).toHaveBeenLastCalledWith([
      { slot: "google-docs", connectionId: "docs-work" },
      { slot: "notion", connectionId: "notion-work" },
    ])
    h.queue.retry()
    expect(h.requests).toHaveLength(2)
    h.complete(1)
    await tick()
    h.complete(2)
    await tick()
    expect(h.requests.map((r) => r.command.kind)).toEqual([
      "select",
      "select",
      "select",
    ])
    expect(h.queue.view.stage).toBe("setting_up")
  })
  it("stops queued work and late cache writes after leaving the account or journey", async () => {
    const h = harness()
    const a = h.queue
      .enqueue({
        kind: "select",
        slot: "google-docs",
        connectionId: "docs-work",
      })
      .catch(() => {})
    const b = h.queue.enqueue({ kind: "activate" }).catch(() => {})
    h.queue.dispose()
    h.complete(0)
    await Promise.all([a, b])
    await tick()
    expect(h.requests).toHaveLength(1)
    expect(h.options.saved).not.toHaveBeenCalled()
    expect(h.options.persist).toHaveBeenLastCalledWith([
      { slot: "google-docs", connectionId: "docs-work" },
    ])
  })
  it("ignores restore while a terminal action is in progress or after dispose", async () => {
    const h = harness()
    const active = h.queue.enqueue({ kind: "activate" })
    h.queue.restore([{ slot: "google-docs", connectionId: "docs-work" }])
    h.complete(0)
    await active
    await tick()
    expect(h.requests.map((r) => r.command.kind)).toEqual(["activate"])
    expect(h.queue.selections).toEqual([])

    h.queue.dispose()
    h.queue.restore([{ slot: "notion", connectionId: "notion-work" }])
    expect(h.queue.selections).toEqual([])
  })
})
