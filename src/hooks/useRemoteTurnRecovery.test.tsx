import { cleanup, render } from "@solidjs/testing-library"
import type { User } from "firebase/auth"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { SessionControl } from "@/api/sessionControl"
import type { RemoteAttachment } from "@/hooks/useRemoteAttachments"
import type { RemoteSessionScope } from "@/hooks/useRemoteSession"
import {
  clearAllLocalDrafts,
  localDraftAgentIDs,
  readLocalDraft,
  writeLocalDraft,
} from "@/lib/composerDrafts"
import {
  remoteRecoveryScope,
  useRemoteTurnRecovery,
} from "./useRemoteTurnRecovery"

const settings = vi.hoisted(() => ({ api: "https://preview-api.example.test" }))
vi.mock("@/firebaseConfig", () => ({ getAPIBaseURL: () => settings.api }))
const scope = (): RemoteSessionScope => ({
  user: { uid: "owner" } as User,
  accountVersion: 1,
  generation: 1,
  threadId: "visible-thread",
  controlId: "launcher-alias",
  graphKgId: "app_team",
})
function fixture() {
  const original = scope()
  const [current, setScope] = createSignal<RemoteSessionScope | null>(original)
  const [lastTurn, setTurn] = createSignal<SessionControl["lastTurn"]>()
  let recovery!: ReturnType<typeof useRemoteTurnRecovery>
  const view = render(() => {
    recovery = useRemoteTurnRecovery({ scope: current, lastTurn })
    return null
  })
  const file: RemoteAttachment = {
    key: "selected-file",
    file: new File(["private image bytes"], "diagram.png", {
      type: "image/png",
    }),
    uploaded: {
      scope: original,
      api: settings.api,
      receipt: {
        contentId: "62a0b3c9-50a6-44bd-a755-ff1a772106e1",
        hash: "a".repeat(64),
        url: "https://storage.example.test/private-signed-url",
        storageKey: "private-object",
        mime: "image/png",
        size: 19,
        deduped: false,
      },
    },
  }
  return { original, current, setScope, setTurn, recovery, file, view }
}
beforeEach(() => {
  clearAllLocalDrafts()
  settings.api = "https://preview-api.example.test"
})
afterEach(cleanup)

it("keeps ACKed text and staged files separate until an exact failed receipt", () => {
  const h = fixture()
  expect(
    h.recovery.remember(
      h.recovery.prepare(h.original, settings.api),
      "turn1",
      "inspect",
      [h.file]
    )
  ).toBe(true)
  h.setTurn({ turnId: "turn1", status: "delivered" })
  flush()
  expect(h.recovery.failure()).toBeNull()
  h.setTurn({ turnId: "other-turn", status: "failed" })
  flush()
  expect(h.recovery.failure()).toBeNull()
  h.setTurn({ turnId: "turn1", status: "failed" })
  flush()
  expect(h.recovery.failure()?.prompt).toBe("inspect")
  expect(h.recovery.failure()?.files[0]).toBe(h.file)
  const mirror = readLocalDraft(
    remoteRecoveryScope(h.original, settings.api, "turn1")
  )
  expect(mirror?.meta?.attachments?.[0].name).toBe("diagram.png")
  expect(JSON.stringify(mirror)).not.toContain(
    h.file.uploaded!.receipt.contentId
  )
  expect(JSON.stringify(mirror)).not.toContain("private-signed-url")
  expect(JSON.stringify(mirror)).not.toContain("private image bytes")
})

it("recovers descriptors rather than runtime upload IDs after remount", () => {
  const h = fixture()
  h.recovery.remember(
    h.recovery.prepare(h.original, settings.api),
    "turn1",
    "keep across reload",
    [h.file]
  )
  h.view.unmount()
  const next = fixture()
  next.setTurn({ turnId: "turn1", status: "failed" })
  flush()
  expect(next.recovery.failure()?.prompt).toBe("keep across reload")
  expect(next.recovery.failure()?.files).toEqual([])
  expect(next.recovery.failure()?.refs[0].name).toBe("diagram.png")
})

it("clears only a matching completed recovery and releases its runtime files", () => {
  const h = fixture()
  h.recovery.remember(
    h.recovery.prepare(h.original, settings.api),
    "turn1",
    "keep",
    [h.file]
  )
  h.setTurn({ turnId: "other-turn", status: "finished" })
  flush()
  h.setTurn({ turnId: "turn1", status: "failed" })
  flush()
  expect(h.recovery.failure()).not.toBeNull()
  h.setTurn({ turnId: "turn1", status: "finished" })
  flush()
  h.setTurn({ turnId: "turn1", status: "failed" })
  flush()
  expect(h.recovery.failure()).toBeNull()
})

it("rejects stale scope/API admissions and keeps account/control identities separate", () => {
  const h = fixture()
  h.recovery.remember(
    h.recovery.prepare(h.original, settings.api),
    "turn1",
    "owned",
    [h.file]
  )
  for (const next of [
    { ...h.original, user: { uid: "other" } as User },
    { ...h.original, accountVersion: 2 },
    { ...h.original, graphKgId: "app_other" },
    { ...h.original, threadId: "other-thread" },
    { ...h.original, controlId: "other-controller" },
  ]) {
    h.setScope(next)
    flush()
    h.setTurn({ turnId: "turn1", status: "failed" })
    flush()
    expect(h.recovery.failure()).toBeNull()
    expect(
      h.recovery.remember(
        h.recovery.prepare(h.original, settings.api),
        "stale",
        "no",
        []
      )
    ).toBe(false)
  }
  h.setScope({ ...h.original, generation: 2 })
  flush()
  expect(h.recovery.failure()?.files).toEqual([])
  settings.api = "https://other-api.example.test"
  expect(
    h.recovery.remember(
      h.recovery.prepare(h.current()!, "https://preview-api.example.test"),
      "stale",
      "no",
      []
    )
  ).toBe(false)
})

it("prunes superseded copies only after a newer recovery is durable", () => {
  const h = fixture()
  for (let index = 1; index <= 6; index++) {
    const prepared = h.recovery.prepare(h.original, settings.api)
    expect(
      h.recovery.remember(prepared, `turn${index}`, `message${index}`, [h.file])
    ).toBe(true)
    h.setTurn({ turnId: `turn${index}`, status: "failed" })
    flush()
    expect(h.recovery.failure()?.prompt).toBe(`message${index}`)
    expect(
      localDraftAgentIDs({
        uid: h.original.user.uid,
        accountVersion: 1,
        kgID: h.original.graphKgId,
      })
    ).toHaveLength(1)
    if (index > 1)
      expect(
        readLocalDraft(
          remoteRecoveryScope(h.original, settings.api, `turn${index - 1}`)
        )
      ).toBeNull()
  }
})

it("preserves later-admitted and unrelated scope copies while retiring a captured predecessor", () => {
  const h = fixture()
  h.recovery.remember(
    h.recovery.prepare(h.original, settings.api),
    "old",
    "superseded",
    []
  )
  h.setTurn({ turnId: "old", status: "failed" })
  flush()
  const prepared = h.recovery.prepare(h.original, settings.api)
  const unrelated = remoteRecoveryScope(
    { ...h.original, graphKgId: "app_other" },
    settings.api,
    "unrelated"
  )
  const laterTab = fixture()
  laterTab.recovery.remember(
    laterTab.recovery.prepare(laterTab.original, settings.api),
    "other-tab-later",
    "currently actionable in another tab",
    []
  )
  laterTab.setTurn({ turnId: "other-tab-later", status: "failed" })
  flush()
  writeLocalDraft(unrelated, { prompt: "another scope", updatedAt: Date.now() })
  h.recovery.remember(prepared, "this-request", "this request", [])
  expect(
    readLocalDraft(remoteRecoveryScope(h.original, settings.api, "old"))
  ).toBeNull()
  expect(readLocalDraft(unrelated)?.prompt).toBe("another scope")
  h.setTurn({ turnId: "other-tab-later", status: "failed" })
  flush()
  expect(h.recovery.failure()?.prompt).toBe(
    "currently actionable in another tab"
  )
})

it("keeps a captured live recovery across another tab's ACK and a remount before failure", () => {
  const first = fixture()
  first.recovery.remember(
    first.recovery.prepare(first.original, settings.api),
    "running-A",
    "A must survive",
    [first.file]
  )
  first.setTurn({ turnId: "running-A", status: "running" })
  flush()
  const second = fixture()
  second.setTurn({ turnId: "running-A", status: "running" })
  flush()
  const prepared = second.recovery.prepare(second.original, settings.api)
  second.recovery.remember(prepared, "queued-B", "B queued later", [])
  first.view.unmount()
  const reloaded = fixture()
  reloaded.setTurn({ turnId: "running-A", status: "failed" })
  flush()
  expect(reloaded.recovery.failure()?.prompt).toBe("A must survive")
  expect(reloaded.recovery.failure()?.refs[0].name).toBe("diagram.png")
  expect(
    readLocalDraft(
      remoteRecoveryScope(second.original, settings.api, "queued-B")
    )?.prompt
  ).toBe("B queued later")
})

it.each(["failed", "unsupported", "interrupted"] as const)(
  "requires exact %s terminal proof before retiring a predecessor after remount",
  (status) => {
    const first = fixture()
    first.recovery.remember(
      first.recovery.prepare(first.original, settings.api),
      "failed-A",
      "retry A",
      []
    )
    first.setTurn({ turnId: "failed-A", status })
    flush()
    first.view.unmount()
    const next = fixture()
    next.recovery.remember(
      next.recovery.prepare(next.original, settings.api),
      "B",
      "B replacement",
      []
    )
    expect(
      readLocalDraft(
        remoteRecoveryScope(next.original, settings.api, "failed-A")
      )
    ).toBeNull()
    expect(
      readLocalDraft(remoteRecoveryScope(next.original, settings.api, "B"))
        ?.prompt
    ).toBe("B replacement")
  }
)

it("does not prune a predecessor when a new mirror fails and keeps runtime recovery", () => {
  const h = fixture()
  h.recovery.remember(
    h.recovery.prepare(h.original, settings.api),
    "old",
    "old record",
    []
  )
  const prepared = h.recovery.prepare(h.original, settings.api)
  const blocked = vi.spyOn(localStorage, "setItem").mockImplementation(() => {
    throw new DOMException("quota", "QuotaExceededError")
  })
  try {
    expect(h.recovery.remember(prepared, "new", "runtime new", [h.file])).toBe(
      false
    )
    expect(
      readLocalDraft(remoteRecoveryScope(h.original, settings.api, "old"))
        ?.prompt
    ).toBe("old record")
    h.setTurn({ turnId: "new", status: "failed" })
    flush()
    expect(h.recovery.failure()?.prompt).toBe("runtime new")
    expect(h.recovery.failure()?.files[0]).toBe(h.file)
  } finally {
    blocked.mockRestore()
  }
})

it("rejects retained preparation/admission callbacks after disposal", () => {
  const h = fixture()
  const prepared = h.recovery.prepare(h.original, settings.api)
  h.view.unmount()
  expect(h.recovery.prepare(h.original, settings.api)).toBeNull()
  expect(h.recovery.remember(prepared, "disposed", "must not write", [])).toBe(
    false
  )
  expect(
    readLocalDraft(remoteRecoveryScope(h.original, settings.api, "disposed"))
  ).toBeNull()
})
