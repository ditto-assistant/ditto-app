import solidGrab from "solid-grab/vite";
import type { PluginOption } from "vite";

/** Source inspection for both consoles; the shared Pulse panel hosts its runtime UI. */
export function consoleSolidGrab(): PluginOption[] {
  return [solidGrab({ projectRoot: "../..", showBadge: false })];
}
