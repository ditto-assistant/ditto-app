/**
 * Whether the Desktop-only "On this computer" Settings page should be shown.
 *
 * Web and mobile builds never expose `window.dittoDesktop`, so this keeps
 * local-machine controls (local projects, coding engines, local memory
 * indexing, workspace tasks, device pairing, bridges, and host network) out of
 * non-desktop Settings.
 */
export function isLocalComputerSettingsVisible(): boolean {
  if (typeof window === "undefined") return false
  const desktop = window.dittoDesktop
  return Boolean(
    desktop &&
    (desktop.local ||
      desktop.capabilities ||
      desktop.identity ||
      desktop.egressTunnel ||
      desktop.edgeNode ||
      desktop.macRunner)
  )
}
