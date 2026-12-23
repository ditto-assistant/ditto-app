import { createMemo } from "solid-js"
import "./SenderTag.css"

// SenderTag — group-chat author attribution chip for shared (company) graph
// feeds. Purely presentational: the feed resolves WHO to show (via the
// company-members roster) and this renders a deterministic per-member color
// so a member keeps the same hue on every device without any server round-trip.

export interface SenderIdentity {
  /** Author UID — the color seed, stable even when the roster lookup misses. */
  uid: string
  /** "@handle" or display name when resolved from the company roster; "" otherwise. */
  label: string
  /** True when the roster lookup found the member (label is human-readable). */
  resolved: boolean
}

/** Deterministic hue (0-359) from a uid — same member, same color, everywhere. */
export function senderHue(uid: string): number {
  let hash = 0
  for (let i = 0; i < uid.length; i++) {
    hash = (hash * 31 + uid.charCodeAt(i)) | 0
  }
  return ((hash % 360) + 360) % 360
}

/** Short initials for the unresolved fallback / avatar badge. */
export function senderInitials(identity: SenderIdentity): string {
  const source = identity.resolved
    ? identity.label.replace(/^@/, "")
    : identity.uid
  const words = source.trim().split(/\s+/).filter(Boolean)
  if (words.length >= 2) {
    return `${words[0]!.charAt(0)}${words[1]!.charAt(0)}`.toUpperCase()
  }
  return source.slice(0, 2).toUpperCase()
}

interface SenderTagProps {
  identity: SenderIdentity
}

export default function SenderTag(props: SenderTagProps) {
  const hue = createMemo(() => senderHue(props.identity.uid))
  const text = createMemo(() =>
    props.identity.resolved
      ? props.identity.label
      : senderInitials(props.identity)
  )
  return (
    <span
      class="sender-tag"
      style={{ "--sender-hue": hue() }}
      title={
        props.identity.resolved ? props.identity.label : props.identity.uid
      }
      data-testid="sender-tag"
    >
      <span class="sender-tag-label">{text()}</span>
    </span>
  )
}
