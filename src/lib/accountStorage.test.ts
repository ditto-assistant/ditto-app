/// <reference lib="dom" />
import { beforeEach, describe, expect, it } from "vitest"
import { discordPinnedStorageKey } from "@/desktop/discord-channel-pins"
import { discordServerOrderStorageKey } from "@/desktop/discord-server-order"
import { chatAppsPrefsStorageKey } from "@/components/shell/chatAppsPrefs"
import { chatsManualOrderKey } from "@/components/shell/chatsSidebarPrefs"
import { forgetAccountStorage, isStoredForAccount } from "./accountStorage"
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
  `ditto:v2-temporary-chats:${uid}`,
  `ditto:v2-temporary-chats:active:${uid}`,
  `ditto:instruction-draft:${uid}:main`,
  `ditto:tweet-draft:v2:${JSON.stringify([uid, "d"])}`,
]
const data = (uid: string) => [
  `ditto:v2-notifications-history:${uid}`,
  `ditto:v2-notifications-seen:${uid}`,
  `ditto:temporary-uploads:pending:${uid}:file`,
  `ditto:confirmed-command:${uid}\0\0main`,
  `ditto:v2-card-surface:${encodeURIComponent(`${uid}:kg`)}`,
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

    forgetAccountStorage(LEAVING)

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
    forgetAccountStorage(LEAVING, { keepUnsavedWork: true })
    for (const storage of [localStorage, sessionStorage])
      expect(present(all(LEAVING), storage)).toEqual([
        ...unsaved(LEAVING),
        ...guards(LEAVING),
      ])
  })

  it("names each entry's owner exactly", () => {
    for (const key of all(LEAVING)) {
      expect(isStoredForAccount(key, [LEAVING])).toBe(true)
      expect(isStoredForAccount(key, OTHERS)).toBe(false)
    }
    expect(isStoredForAccount("ditto.appearance", [LEAVING])).toBe(false)
    expect(isStoredForAccount("ditto:v2:file-draft:{", [LEAVING])).toBe(false)
  })
})
