import { Coins } from "lucide-solid"
import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  JSX,
  onCleanup,
  onMount,
  Show,
} from "solid-js"
import "./TokenIcon.css"

interface TokenIconProps {
  className?: string
  size?: number
  color?: string
}

const TokenIcon: Component<TokenIconProps> = ({
  className = "",
  size = 16,
  color,
}) => {
  return (
    <div
      class={`token-icon-container ${className}`}
      style={{ "font-size": `${size}px` }}
    >
      <Coins class="token-icon" style={color ? { color } : undefined} />
    </div>
  )
}

export default TokenIcon
