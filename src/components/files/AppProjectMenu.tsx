import { Globe } from "lucide-solid"
import { Show } from "solid-js"
import { BrandIcon } from "@/components/shell/Brand"
import { useFilesDirectory } from "@/components/files/FilesDirectory"
import type { ProjectSummary } from "@/components/files/filesState"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { msg, T, useT } from "@/i18n"

export default function AppProjectMenu(props: {
  project: ProjectSummary
  preview?: boolean
}) {
  const t = useT()
  const directory = useFilesDirectory()
  const deploying = () => directory.isProjectPublishing(props.project)
  const label = () =>
    t(msg("App actions for {{name}}"), { name: props.project.name })

  return (
    <DropdownMenu placement="bottom-end">
      <DropdownMenuTrigger
        class={
          props.preview
            ? "preview-ribbon-action preview-app-actions"
            : "file-row-menu"
        }
        aria-label={label()}
        title={label()}
      >
        <Show when={props.preview} fallback={<BrandIcon name="more" />}>
          <Globe size={17} aria-hidden="true" />
          <span>
            <T>App actions</T>
          </span>
        </Show>
      </DropdownMenuTrigger>
      <DropdownMenuContent class="portal-scope">
        <DropdownMenuItem
          disabled={deploying()}
          onSelect={() => void directory.publishProject(props.project)}
        >
          <Show
            when={!deploying()}
            fallback={
              <span role="status">
                <T>Publishing…</T>
              </span>
            }
          >
            {props.project.serviceURL ? <T>Publish changes</T> : <T>Publish</T>}
          </Show>
        </DropdownMenuItem>
        <Show when={props.project.serviceURL && directory.appDomainsEnabled()}>
          <DropdownMenuItem
            disabled={deploying()}
            onSelect={() => directory.openAppDomains(props.project)}
          >
            <T>Custom domains</T>
          </DropdownMenuItem>
        </Show>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
