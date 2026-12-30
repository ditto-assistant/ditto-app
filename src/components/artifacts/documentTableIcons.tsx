import type { JSX } from "@solidjs/web"

interface TableIconProps {
  size?: number
  "aria-hidden"?: "true"
}

/** Lucide has no row or column insert/delete icons, so these follow its grid:
 * a bar for the row or column, with a plus to add one or a cross to delete it. */
const tableIcon = (shapes: () => JSX.Element) => (props: TableIconProps) => (
  <svg
    class="lucide"
    xmlns="http://www.w3.org/2000/svg"
    width={props.size ?? 24}
    height={props.size ?? 24}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden={props["aria-hidden"]}
  >
    {shapes()}
  </svg>
)

export const InsertRowBelowIcon = tableIcon(() => (
  <>
    <rect x="3" y="3" width="18" height="8" rx="2" />
    <path d="M12 3v8M12 15v6M9 18h6" />
  </>
))

export const InsertColumnRightIcon = tableIcon(() => (
  <>
    <rect x="3" y="3" width="8" height="18" rx="2" />
    <path d="M3 12h8M15 12h6M18 9v6" />
  </>
))

export const DeleteRowIcon = tableIcon(() => (
  <>
    <rect x="3" y="3" width="18" height="8" rx="2" />
    <path d="M12 3v8M9.5 15.5l5 5M14.5 15.5l-5 5" />
  </>
))

export const DeleteColumnIcon = tableIcon(() => (
  <>
    <rect x="3" y="3" width="8" height="18" rx="2" />
    <path d="M3 12h8M15.5 9.5l5 5M20.5 9.5l-5 5" />
  </>
))
