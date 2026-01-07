// Re-export available icons from solid-icons
// Twitter renamed to X
export {
  SiGithub,
  SiGoogle,
  SiInstagram,
  SiOpenai,
  SiTwitter as SiX,
  SiYoutube,
} from "solid-icons/si"

import { JSX, splitProps } from "solid-js"

interface IconProps extends JSX.SvgSVGAttributes<SVGSVGElement> {
  size?: number | string
}

// Anthropic icon (not in solid-icons yet)
export function SiAnthropic(props: IconProps) {
  const [local, rest] = splitProps(props, ["size", "class"])
  const size = local.size ?? "1em"
  return (
    <svg
      role="img"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="currentColor"
      class={local.class}
      {...rest}
    >
      <path d="M13.827 3.52h3.603L24 20.48h-3.603l-6.57-16.96zm-7.258 0h3.767L16.906 20.48h-3.674l-1.343-3.461H5.017l-1.344 3.46H0L6.57 3.522zm2.327 10.239l-2.018-5.2-2.02 5.2h4.038z" />
    </svg>
  )
}
