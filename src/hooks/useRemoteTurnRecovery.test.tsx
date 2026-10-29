import { cleanup, render } from "@solidjs/testing-library"
import type { User } from "firebase/auth"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { SessionControl } from "@/api/sessionControl"
import type { RemoteAttachment } from "@/hooks/useRemoteAttachments"
import type { RemoteSessionScope } from "@/hooks/useRemoteSession"
import { clearAllLocalDrafts, readLocalDraft } from "@/lib/composerDrafts"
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
    h.recovery.remember(h.original, settings.api, "turn1", "inspect", [h.file])
  ).toBe(true)
  h.setTurn({ turnId: "turn1", status: "delivered" })
  expect(h.recovery.failure()).toBeNull()
  h.setTurn({ turnId: "other-turn", status: "failed" })
  expect(h.recovery.failure()).toBeNull()
  h.setTurn({ turnId: "turn1", status: "failed" })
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
  h.recovery.remember(h.original, settings.api, "turn1", "keep across reload", [
    h.file,
  ])
  h.view.unmount()
  const next = fixture()
  next.setTurn({ turnId: "turn1", status: "failed" })
  expect(next.recovery.failure()?.prompt).toBe("keep across reload")
  expect(next.recovery.failure()?.files).toEqual([])
  expect(next.recovery.failure()?.refs[0].name).toBe("diagram.png")
})

it("clears only a matching completed recovery and releases its runtime files", () => {
  const h = fixture()
  h.recovery.remember(h.original, settings.api, "turn1", "keep", [h.file])
  h.setTurn({ turnId: "other-turn", status: "finished" })
  h.setTurn({ turnId: "turn1", status: "failed" })
  expect(h.recovery.failure()).not.toBeNull()
  h.setTurn({ turnId: "turn1", status: "finished" })
  h.setTurn({ turnId: "turn1", status: "failed" })
  expect(h.recovery.failure()).toBeNull()
})

it("rejects stale scope/API admissions and keeps account/control identities separate", () => {
  const h = fixture()
  h.recovery.remember(h.original, settings.api, "turn1", "owned", [h.file])
  for (const next of [
    { ...h.original, user: { uid: "other" } as User },
    { ...h.original, accountVersion: 2 },
    { ...h.original, graphKgId: "app_other" },
    { ...h.original, threadId: "other-thread" },
    { ...h.original, controlId: "other-controller" },
  ]) {
    h.setScope(next)
    h.setTurn({ turnId: "turn1", status: "failed" })
    expect(h.recovery.failure()).toBeNull()
    expect(
      h.recovery.remember(h.original, settings.api, "stale", "no", [])
    ).toBe(false)
  }
  h.setScope({ ...h.original, generation: 2 })
  expect(h.recovery.failure()?.files).toEqual([])
  settings.api = "https://other-api.example.test"
  expect(
    h.recovery.remember(
      h.current()!,
      "https://preview-api.example.test",
      "stale",
      "no",
      []
    )
  ).toBe(false)
})
