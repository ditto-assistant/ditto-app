/**
 * Native `disabled` drops keyboard focus to `<body>` (PR #5729). Spread these
 * attributes on a control that must stay focusable while it loads, and ignore
 * clicks while `busy` is true.
 */
export function busyControlAttrs(busy: boolean): {
  "aria-disabled"?: "true"
  "aria-busy"?: "true"
} {
  if (!busy) return {}
  return {
    "aria-disabled": "true",
    "aria-busy": "true",
  }
}
