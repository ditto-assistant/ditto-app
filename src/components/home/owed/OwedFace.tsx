import { Show } from "solid-js"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { useConnectorAvatar } from "@/hooks/useConnectorAvatar"
import { initials, personHue } from "@/lib/owedReplies"
import { cn } from "@/lib/utils"

/**
 * One person's face: their cached chat photo when the connector has one,
 * otherwise initials on a stable per-person tint. `provider` adds the chat
 * app's mark in the corner so a row says where the ask came from.
 */
export function OwedFace(props: {
  name: string
  personKey?: string
  avatarUrl?: string
  provider?: string
  size?: number
  class?: string
  ring?: boolean
}) {
  const photo = useConnectorAvatar(() => props.avatarUrl)
  const size = () => props.size ?? 40
  const hue = () => personHue(props.personKey || props.name)
  return (
    <span
      class={cn("relative inline-flex shrink-0", props.class)}
      style={{ width: `${size()}px`, height: `${size()}px` }}
    >
      <span
        class={cn(
          "inline-flex h-full w-full items-center justify-center overflow-hidden rounded-full font-semibold tracking-tight",
          props.ring && "ring-2 ring-card"
        )}
        style={{
          background: `oklch(0.86 0.06 ${hue()})`,
          color: `oklch(0.32 0.07 ${hue()})`,
          "font-size": `${Math.round(size() * 0.36)}px`,
        }}
        aria-hidden="true"
      >
        <Show when={photo()} fallback={initials(props.name)}>
          {(src) => (
            <img src={src()} alt="" class="h-full w-full object-cover" />
          )}
        </Show>
      </span>
      <Show when={props.provider}>
        {(provider) => (
          <span class="absolute -right-1 -bottom-1 inline-flex items-center justify-center rounded-full bg-card p-[2px] shadow-sm">
            <ConnectorLogo
              provider={provider()}
              logoKey={provider()}
              size={Math.max(11, Math.round(size() * 0.32))}
              decorative
            />
          </span>
        )}
      </Show>
    </span>
  )
}
