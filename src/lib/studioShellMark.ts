let shells = 0

/**
 * Marks <html> while a studio shell is mounted, so the theme can reach portals
 * outside the shell without an `html:has(.studio-shell)` rule. That rule made
 * any inserted element or focus change restyle the whole sidebar.
 *
 * Call it from the component body, before the shell first paints. Returns the
 * cleanup.
 */
export function markStudioShell(): () => void {
  const { dataset } = document.documentElement
  shells += 1
  dataset.studioShell = "true"
  let marked = true
  return () => {
    if (!marked) return
    marked = false
    shells -= 1
    if (shells === 0) delete dataset.studioShell
  }
}
