import { createMemo } from "solid-js"
import { useAuth } from "@/hooks/useAuth"
import { useProjects } from "@/hooks/useProjects"
import { codeGithubReady } from "./codeComposer"
import { codeTaskPrefs, codeWorkspace, setCodeWorkspace } from "./codeModeState"
import { repoRefFromUrl } from "./codeTasks"
import { V2CodeWorkspacePicker } from "./V2CodeWorkspacePicker"
import type { JSX } from "@solidjs/web"

/**
 * The workspace chip the chat composer shows in Code mode, on the context deck
 * where Chats shows memory recall and the model. It reads and writes the account's Code
 * workspace, so the panel's "New task in repo" and the composer agree.
 */
export function V2CodeComposerWorkspace(props: {
  triggerClass?: string
}): JSX.Element {
  const { user } = useAuth()
  const uid = () => user()?.uid ?? ""
  const projects = useProjects()
  const pinned = createMemo(() =>
    codeTaskPrefs(uid()).pinned.map((key) => {
      const ref = repoRefFromUrl(key)
      return { key: ref.key, fullName: ref.fullName, url: ref.url }
    })
  )
  return (
    <V2CodeWorkspacePicker
      value={codeWorkspace(uid())}
      onChange={(workspace) => setCodeWorkspace(uid(), workspace)}
      projects={projects.projects()}
      pinned={pinned()}
      githubReady={codeGithubReady()}
      triggerClass={props.triggerClass}
    />
  )
}
