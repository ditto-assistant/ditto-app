import { createMemo, type JSX, mergeProps, splitProps } from "solid-js"
import { cn } from "@/lib/utils"
import "./brand.css"

export interface DittoAvatarProps extends JSX.HTMLAttributes<HTMLSpanElement> {
  /** Display name; initials are derived from the first two words. */
  name: string
  /** Diameter in px. */
  size?: number
}

/**
 * Apple-style initials contact avatar in the brand's monochrome: a quiet
 * ink-tint circle with semibold initials. Personalization (photos) can
 * replace it later; this is the default identity block.
 */
const DittoAvatar = (props: DittoAvatarProps) => {
  const merged = mergeProps({ size: 40 }, props)
  const [local, rest] = splitProps(merged, ["name", "size", "class"])

  const initials = createMemo(() =>
    local.name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((word) => word[0]?.toUpperCase() ?? "")
      .join("")
  )

  return (
    <span
      class={cn("ditto-avatar", local.class)}
      style={{
        width: `${local.size}px`,
        height: `${local.size}px`,
        "font-size": `${Math.round(local.size * 0.38)}px`,
      }}
      role="img"
      aria-label={local.name}
      {...rest}
    >
      {initials()}
    </span>
  )
}

export default DittoAvatar
