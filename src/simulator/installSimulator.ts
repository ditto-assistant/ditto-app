import type { QueryClient } from "@tanstack/solid-query"
import type { Owner } from "solid-js"

import type { useThreads } from "@/hooks/useThreads"
import { installSimulatorControls } from "@/simulator/simulatorControls"
import { installSimulatorScrollProbe } from "@/simulator/simulatorScrollProbe"
import { installSimulatorSnapshotController } from "@/simulator/snapshotController"

/**
 * Installs the simulator's window hooks (`window.__dittoSimulator`, the scroll
 * probe and the snapshot controller) once the app has settled.
 *
 * Only simulator builds resolve this module. Every other build (web, iOS,
 * Android, desktop) is aliased in vite.config.ts to `installSimulator.noop.ts`,
 * so the mock API, fixtures and route tables these installers import are not
 * bundled into — or evaluated by — the production app. Before DITTO-2490 the
 * static imports alone pulled ~300 KiB of simulator code into the FullApp
 * chunk even though each installer returned early outside the simulator.
 */
export function installSimulatorHooks(
  threads: ReturnType<typeof useThreads>,
  queryClient: QueryClient,
  owner?: Owner | null
): void {
  installSimulatorScrollProbe()
  installSimulatorControls(threads, queryClient)
  installSimulatorSnapshotController(threads, owner)
}
