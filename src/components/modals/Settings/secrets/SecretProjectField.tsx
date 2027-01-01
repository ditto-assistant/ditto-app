import { createMemo, createSignal, Show } from "solid-js"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  ThemedSelect,
  type ThemedSelectOption,
} from "@/components/ui/themed-select"
import { useRecentProjects } from "@/hooks/useAgentArtifacts"
import { msg, T, useT } from "@/i18n"
import { latestQueryData } from "@/lib/queryData"
import { isSecretScope } from "./secretsFormat"

// A slash is never valid in a project folder's name here, so neither of these
// can be mistaken for a project.
const ALL_PROJECTS = "/all"
const ANOTHER_PROJECT = "/another"

/**
 * Which project may use a new secret. The vault matches on the project's folder
 * name, so a typo saves a secret that no project ever receives: offer the real
 * folders, and keep typing for a project that isn't in this Space yet.
 */
export default function SecretProjectField(props: {
  /** The project's folder name; "" is every project. */
  value: string
  onChange: (value: string) => void
  /** Offer this Space's projects. Off when the project is already decided. */
  choose: boolean
  disabled?: boolean
}) {
  const t = useT()
  const projectsQuery = useRecentProjects({ enabled: () => props.choose })
  // Also set once someone starts in the text field, so the list arriving late
  // never replaces the field they are typing in.
  const [typing, setTyping] = createSignal(false)
  let input: HTMLInputElement | undefined

  const projects = createMemo<ThemedSelectOption<string>[]>(() => {
    if (!props.choose) return []
    const byFolder = new Map<string, string>()
    for (const project of latestQueryData(projectsQuery) ?? []) {
      const folder = project.projectDir
      if (!isSecretScope(folder) || byFolder.has(folder)) continue
      const name = project.name.trim()
      byFolder.set(
        folder,
        name && name !== folder ? `${name} (${folder})` : folder
      )
    }
    return [...byFolder]
      .map(([value, label]) => ({ value, label }))
      .sort((a, b) => a.label.localeCompare(b.label))
  })
  const picking = () =>
    projects().length > 0 &&
    !typing() &&
    (props.value === "" || projects().some((p) => p.value === props.value))

  const pick = (choice: string) => {
    if (choice !== ANOTHER_PROJECT) {
      props.onChange(choice === ALL_PROJECTS ? "" : choice)
      return
    }
    props.onChange("")
    setTyping(true)
    // The menu hands focus back to its button, which is gone by then.
    requestAnimationFrame(() => input?.focus())
  }

  return (
    <div class="min-w-0 space-y-1.5">
      <label for="secret-scope" class="mb-2 block text-sm font-medium">
        <T>Project</T>
      </label>
      <Show
        when={picking()}
        fallback={
          <>
            <Input
              ref={(element) => {
                input = element
              }}
              id="secret-scope"
              placeholder={t(msg("Leave empty for all projects"))}
              value={props.value}
              onFocus={() => setTyping(true)}
              onInput={(e) => props.onChange(e.currentTarget.value)}
              autocapitalize="none"
              spellcheck={false}
              disabled={props.disabled}
            />
            <Show when={projects().length > 0}>
              <Button
                type="button"
                variant="link"
                class="h-auto min-h-6 p-0 text-xs"
                disabled={props.disabled}
                onClick={() => {
                  props.onChange("")
                  setTyping(false)
                }}
              >
                <T>Choose from your projects</T>
              </Button>
            </Show>
          </>
        }
      >
        <ThemedSelect
          id="secret-scope"
          value={props.value || ALL_PROJECTS}
          options={[
            { value: ALL_PROJECTS, label: t(msg("All projects")) },
            ...projects(),
            { value: ANOTHER_PROJECT, label: t(msg("Another project…")) },
          ]}
          onChange={pick}
          disabled={props.disabled}
        />
      </Show>
    </div>
  )
}
