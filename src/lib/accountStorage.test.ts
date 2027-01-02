/// <reference lib="dom" />
import { beforeEach, describe, expect, it } from "vitest"
import { discordPinnedStorageKey } from "@/desktop/discord-channel-pins"
import { discordServerOrderStorageKey } from "@/desktop/discord-server-order"
import { chatAppsPrefsStorageKey } from "@/components/shell/chatAppsPrefs"
import { chatsManualOrderKey } from "@/components/shell/chatsSidebarPrefs"
import {
  accountKeyPart,
  forgetAccountStorage,
  isAlwaysKept,
  isWaitingWork,
  onAccountStorageForgotten,
} from "./accountStorage"
import { scanKey } from "./connectorScan"
import { creativeProjectDraftKey } from "./creativeProjectManifest"
import { fileDraftKey } from "./fileDrafts"
import { filePreferenceKey } from "./filePreferences"
import { queueComposerPrefill } from "./pendingComposerPrefill"
import { recentFilesStorageKey } from "./recentFiles"

// The second and third ids begin with the first.
const LEAVING = "user-1"
const OTHERS = ["user-10", "user-1-b", "user"]

const unsaved = (uid: string) => [
  fileDraftKey({ uid, kgID: "", agentId: "main", artifactId: "f" }),
  creativeProjectDraftKey({ uid, graphKgID: "", projectId: "p" }),
  `ditto:v2-temporary-chats:${encodeURIComponent(uid)}`,
  `ditto:v2-temporary-chats:active:${encodeURIComponent(uid)}`,
  `ditto.landingNote.v1.${uid}`,
  `ditto:instruction-draft:${encodeURIComponent(uid)}:main`,
  `ditto:tweet-draft:v2:${JSON.stringify([uid, "d"])}`,
]
const data = (uid: string) => [
  `ditto:v2-notifications-history:${encodeURIComponent(uid)}`,
  `ditto:v2-notifications-seen:${encodeURIComponent(uid)}`,
  `ditto:temporary-uploads:pending:${encodeURIComponent(uid)}:file`,
  `ditto:confirmed-command:${uid}\0\0main`,
  `ditto:v2-card-surface:${encodeURIComponent(`${encodeURIComponent(uid)}:kg`)}`,
  JSON.stringify(["home-pins", uid, ""]),
  JSON.stringify(["space-reader", uid, "kg"]),
  recentFilesStorageKey(uid, ""),
  filePreferenceKey(uid, ""),
  chatsManualOrderKey(uid, ""),
  chatAppsPrefsStorageKey(uid),
  discordServerOrderStorageKey(uid),
  discordPinnedStorageKey(uid),
  scanKey(uid),
]
const guards = (uid: string) => [
  `ditto:tao-pending:${uid}`,
  `ditto.chainGammaFinalizedSpend:${uid}`,
]
const all = (uid: string) => [...unsaved(uid), ...data(uid), ...guards(uid)]

const present = (keys: string[], storage: Storage) =>
  keys.filter((key) => storage.getItem(key) !== null)

describe("account storage", () => {
  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    for (const storage of [localStorage, sessionStorage]) {
      for (const uid of [LEAVING, ...OTHERS])
        for (const key of all(uid)) storage.setItem(key, "x")
      storage.setItem("ditto.appearance", "x")
      storage.setItem("ditto:v2:file-draft:not json", "x")
    }
  })

  it("forgets all of one account and nothing of the others", () => {
    queueComposerPrefill(LEAVING, "main", "private")

    forgetAccountStorage(LEAVING, "forget")

    for (const storage of [localStorage, sessionStorage]) {
      expect(present(all(LEAVING), storage)).toEqual(guards(LEAVING))
      for (const uid of OTHERS)
        expect(present(all(uid), storage)).toEqual(all(uid))
      expect(storage.getItem("ditto.appearance")).toBe("x")
      expect(storage.getItem("ditto:v2:file-draft:not json")).toBe("x")
    }
    expect(JSON.stringify(sessionStorage)).not.toContain("private")
  })

  it("keeps unsaved work when asked to", () => {
    forgetAccountStorage(LEAVING, "keep")
    for (const storage of [localStorage, sessionStorage])
      expect(present(all(LEAVING), storage)).toEqual([
        ...unsaved(LEAVING),
        ...guards(LEAVING),
      ])
  })

  // Every id here could be misread as another one of them.
  const LOOKALIKES = ["u", "u:1", "u:1:2", "u%3A1", "u/1", "u%2F1", "u%", "u%2"]
  it.each(LOOKALIKES)("tells %s from ids that look like it", (uid) => {
    localStorage.clear()
    for (const id of LOOKALIKES)
      for (const key of all(id)) localStorage.setItem(key, "x")

    forgetAccountStorage(uid, "forget")

    expect(present(all(uid), localStorage)).toEqual(guards(uid))
    for (const id of LOOKALIKES.filter((other) => other !== uid))
      expect(present(all(id), localStorage)).toEqual(all(id))
  })

  it("keeps only this tab's unsaved work on a sign-out", () => {
    forgetAccountStorage(LEAVING, "forget-stored")
    expect(present(all(LEAVING), localStorage)).toEqual(guards(LEAVING))
    expect(present(all(LEAVING), sessionStorage)).toEqual([
      ...unsaved(LEAVING),
      ...guards(LEAVING),
    ])
  })

  it("knows the guards that outlive signing out", () => {
    for (const key of guards("anyone")) expect(isAlwaysKept(key)).toBe(true)
    for (const key of [
      ...unsaved("anyone"),
      ...data("anyone"),
      "ditto.appearance",
    ])
      expect(isAlwaysKept(key)).toBe(false)
  })

  it("recognises a preview build's keys", () => {
    const key = `preview:gen-1:ditto.onboarding.v3.${LEAVING}`
    localStorage.setItem(key, "x")
    localStorage.setItem(key + "0", "x")
    forgetAccountStorage(LEAVING, "forget")
    expect(localStorage.getItem(key)).toBeNull()
    expect(localStorage.getItem(key + "0")).toBe("x")
  })

  it("lets go in other tabs too, and leaves no message behind", () => {
    const heard: unknown[] = []
    const stop = onAccountStorageForgotten((...args) => heard.push(args))
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: "ditto:account-forgotten",
        newValue: JSON.stringify([LEAVING, "forget"]),
      })
    )
    stop()
    expect(heard).toEqual([[LEAVING, "forget"]])
    expect(present(all(LEAVING), sessionStorage)).toEqual(guards(LEAVING))
    expect(present(all(OTHERS[0]), sessionStorage)).toEqual(all(OTHERS[0]))
    forgetAccountStorage(OTHERS[0], "forget")
    expect(localStorage.getItem("ditto:account-forgotten")).toBeNull()
  })

  it("writes real account ids as they are, so older keys still match", () => {
    // Firebase makes ids of letters and digits; a preview adds hyphens.
    for (const uid of ["aB3dE6gH9jK2mN5pQ8sT1vW4xY7z", "preview-pr12-hero"])
      expect(accountKeyPart(uid)).toBe(uid)
  })

  it("leaves work that waits for an account when the others go", () => {
    const [waiting, last] = OTHERS
    forgetAccountStorage(waiting, "keep")
    forgetAccountStorage(last, "forget")
    for (const key of unsaved(waiting)) expect(isWaitingWork(key)).toBe(true)
    for (const key of [...data(waiting), ...unsaved(LEAVING), ...unsaved(last)])
      expect(isWaitingWork(key)).toBe(false)
    // They came back, and left by themselves.
    forgetAccountStorage(waiting, "forget-stored")
    expect(isWaitingWork(unsaved(waiting)[0])).toBe(false)
  })
})
