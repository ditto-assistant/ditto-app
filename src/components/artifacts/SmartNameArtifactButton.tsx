import { Show } from "solid-js"
import { Loader2, Sparkles } from "lucide-solid"
import type { AgentArtifact } from "@/api/agentArtifacts"
import { useSmartNameAgentArtifact } from "@/hooks/useAgentArtifacts"
import { Button } from "@/components/ui/button"
import { msg, T, useT } from "@/i18n"

export function SmartNameArtifactButton(props: {
  artifact: AgentArtifact
  disabled?: boolean
}) {
  const t = useT()
  const rename = useSmartNameAgentArtifact()
  return (
    <Button
      size="sm"
      variant="ghost"
      class="min-h-11 shrink-0 self-start gap-1.5 px-2 text-xs"
      title={t(msg("Name this file with GPT-5.6 Luna"))}
      disabled={props.disabled || rename.isPending}
      aria-busy={rename.isPending ? "true" : "false"}
      onClick={() =>
        rename.mutate({
          agentId: props.artifact.agentId,
          artifactId: props.artifact.id,
          kg: props.artifact.kgId,
        })
      }
    >
      <Show
        when={rename.isPending}
        fallback={<Sparkles class="h-4 w-4" aria-hidden="true" />}
      >
        <Loader2 class="h-4 w-4 animate-spin" aria-hidden="true" />
      </Show>
      <Show when={rename.isPending} fallback={<T>Smart name</T>}>
        <T>Naming…</T>
      </Show>
    </Button>
  )
}
