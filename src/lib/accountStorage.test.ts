/// <reference lib="dom" />
import { beforeEach, describe, expect, it } from "vitest"
import { discordPinnedStorageKey } from "@/desktop/discord-channel-pins"
import { discordServerOrderStorageKey } from "@/desktop/discord-server-order"
import { chatAppsPrefsStorageKey } from "@/components/shell/chatAppsPrefs"
import { chatsManualOrderKey } from "@/components/shell/chatsSidebarPrefs"
import {
  ACCOUNT_KEY_PREFIXES,
  forgetAccountStorage,
  isAlwaysKept,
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
})

/**
 * Files that write browser storage and mention an account id, but hold no
 * registered key, each with the reason that is right.
 */
const REVIEWED: Record<string, string> = {
  "components/Login.tsx": "a sign-in under way, in this tab; no content",
  "components/SendMessage.tsx": "the memory recall setting, for the device",
  "components/apps/AppCatalog.tsx": "a view setting, for the device",
  "components/chat-message/TweetCard.tsx":
    "the post-again guard; its text is in tweetDrafts",
  "components/modals/Settings/DiscordBYOBPanel.tsx": "a yes/no per Discord app",
  "components/spaces/SpaceSwitcherDialog.tsx": "a view setting, for the device",
  "components/ui/TermsOfServiceDialog.tsx": "a yes/no for the device",
  "hooks/useHomeScreen.ts": "last opened tabs, for the device",
  "hooks/usePromptSuggestions.ts": "thread ids of one sign-in, in this tab",
  "hooks/useVoicePreference.tsx": "a setting, for the device",
  "lib/agentsHomeSnapshot.ts": "clearAgentsHomeSnapshot, called by useAuth",
  "lib/appPageRoutes.ts": "a layout setting, for the device",
  "lib/awayDigest.ts": "ids of dismissed messages, in this tab",
  "lib/emailLinkSignIn.ts":
    "a sign-in under way; cleared with the last account",
  "lib/firebase.ts": "the account registry itself",
  "lib/googleOAuth.ts": "a sign-in under way",
  "lib/mainFeedSnapshot.ts": "clearMainFeedSnapshot, called by useAuth",
  "lib/onboardingIntent.ts": "where a visit came from, in this tab",
  "lib/playInstallReferrer.ts": "a yes/no for the device",
  "lib/queryClient.ts": "forgetAccountQueries, called by useAuth",
  "lib/sovereign/chatDelivery.ts":
    "message receipts in this tab; Sovereign Memory owns them",
  "lib/todoDrafts.ts": "forgetTodoDrafts, through forgetSurfaceDrafts",
  "lib/tosConsentSnapshot.ts": "clearTermsConsentSnapshot, called by useAuth",
  "lib/wakeWord/preferences.ts": "forgetWakeWordPreference, called by useAuth",
  "screens/PartnerStorefront.tsx": "a purchase under way, in this tab",
}

// A new per-account key that nobody registers stays on the device after its
// account is removed. This only looks at whole files, so it can't see a second
// key in a file that already has one, but it never guesses.
it("has every file that stores something per account registered or reviewed", () => {
  const sources = import.meta.glob<string>(
    [
      "/src/**/*.{ts,tsx,jsx}",
      "!/src/**/*.test.*",
      "!/src/simulator/**",
      "!/src/test/**",
      "!/src/catalog/**",
    ],
    { query: "?raw", import: "default", eager: true }
  )
  const prefixes = ACCOUNT_KEY_PREFIXES.map((key) => key.replace(/[:.,]+$/, ""))
  const unregistered = Object.entries(sources)
    .filter(
      ([, source]) =>
        /storage\??\.setItem\(/i.test(source) &&
        /\b(uid|userId|userID)\b/.test(source) &&
        !source.includes("onAccountStorageForgotten(") &&
        !prefixes.some((prefix) => source.includes(prefix)) &&
        !/_STORAGE_PREFIX\b.*@\/lib\/accountStorage/s.test(source)
    )
    .map(([file]) => file.replace("/src/", ""))
  expect(Object.keys(sources).length).toBeGreaterThan(1_000)
  expect(unregistered.sort()).toEqual(Object.keys(REVIEWED).sort())
})
