/// <reference lib="dom" />
import { flush } from "solid-js"
import { beforeEach, describe, expect, it } from "vitest"
import {
  accountExportLinkToken,
  captureAccountExportLinkToken,
  claimAccountExportLinkToken,
} from "./accountExportLink"
import { forgetAccountStorage } from "./accountStorage"
import {
  artifactWorkspaceStateKey,
  defaultArtifactWorkspaceState,
  readArtifactWorkspaceStates,
  writeArtifactWorkspaceStates,
} from "./artifactWorkspaceState"
import {
  codeThreadJobId,
  rememberCodeThread,
  setCodeThreadAccount,
} from "./codeThreads"
import { pendingCrew, stageCrew } from "./crewPlan"
import {
  pendingCommandMessages,
  pendingCommandRevision,
} from "./pendingCommandMessages"
import { addRecentRepo, getRecentRepos } from "./recentRepos"

// One id begins with the other.
const [LEAVING, STAYING] = ["a", "a2"]

describe("stores that hold more than one account", () => {
  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
  })

  it("forgets private repository names", () => {
    const repo = { fullName: "o/private", url: "https://github.com/o/private" }
    const scope = (uid: string) => ({ uid, accountVersion: 3 })
    for (const uid of [LEAVING, STAYING]) addRecentRepo(scope(uid), repo)
    forgetAccountStorage(LEAVING, "forget")
    expect(getRecentRepos(scope(LEAVING))).toEqual([])
    expect(getRecentRepos(scope(STAYING))).toEqual([repo])
  })

  it("forgets the files one account had open", () => {
    const key = (uid: string) => artifactWorkspaceStateKey(uid, "", "main")
    writeArtifactWorkspaceStates({
      [key(LEAVING)]: defaultArtifactWorkspaceState(),
      [key(STAYING)]: defaultArtifactWorkspaceState(),
    })
    forgetAccountStorage(LEAVING, "keep")
    expect(Object.keys(readArtifactWorkspaceStates())).toHaveLength(2)
    forgetAccountStorage(LEAVING, "forget")
    expect(Object.keys(readArtifactWorkspaceStates())).toEqual([key(STAYING)])
  })

  it("forgets the code threads one account opened", () => {
    for (const uid of [LEAVING, STAYING]) {
      setCodeThreadAccount(uid)
      rememberCodeThread(`thread-${uid}`, `job-${uid}`, 1)
    }
    forgetAccountStorage(LEAVING, "forget")
    flush()
    expect(codeThreadJobId(`thread-${LEAVING}`)).toBeFalsy()
    expect(codeThreadJobId(`thread-${STAYING}`)).toBe(`job-${STAYING}`)
    expect(sessionStorage.getItem("ditto:code-threads:v2")).not.toContain(
      `job-${LEAVING}"`
    )
  })

  it("forgets a code thread recorded with no account, however it ends", () => {
    for (const mode of ["forget", "forget-stored", "keep"] as const) {
      setCodeThreadAccount("")
      rememberCodeThread("thread-nobody", "job-nobody", 1)
      forgetAccountStorage(LEAVING, mode)
      flush()
      expect(codeThreadJobId("thread-nobody")).toBeFalsy()
    }
  })

  it("forgets an export link once it is known whose it is, and no other", () => {
    for (const id of ["mine", "theirs", "unopened"])
      captureAccountExportLinkToken(id, {
        location: {
          hash: "#t=secret-" + id,
          pathname: "/",
          search: "",
        } as Location,
        history: window.history,
        sessionStorage,
      })
    claimAccountExportLinkToken("mine", LEAVING)
    claimAccountExportLinkToken("theirs", STAYING)
    const read = (id: string, uid: string) =>
      accountExportLinkToken(id, sessionStorage, uid)
    expect(read("mine", LEAVING)).toBe("secret-mine")
    expect(read("mine", STAYING)).toBe("")

    forgetAccountStorage(LEAVING, "forget")

    expect(read("mine", LEAVING)).toBe("")
    expect(read("theirs", STAYING)).toBe("secret-theirs")
    // Opened under the wrong account: the right one can still sign in and use it.
    expect(read("unopened", STAYING)).toBe("secret-unopened")
  })

  it("forgets what is only in memory", () => {
    for (const uid of [LEAVING, STAYING]) {
      stageCrew(uid, "starter")
      pendingCommandMessages.set(`${uid}\x00\x00main`, [])
    }
    const staged = pendingCrew(STAYING)
    const shown = pendingCommandRevision()
    forgetAccountStorage(LEAVING, "forget")
    flush()
    expect(pendingCommandRevision()).not.toBe(shown)
    expect(pendingCrew(LEAVING)).toBeNull()
    expect(pendingCrew(STAYING)).toEqual(staged)
    expect([...pendingCommandMessages.keys()]).toEqual([
      `${STAYING}\x00\x00main`,
    ])
    pendingCommandMessages.clear()
  })
})
