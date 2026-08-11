/**
 * Binds the action registry to the app's real capabilities.
 *
 * Same shape and same reasoning as `useSettingsHost`: the registry stays plain
 * data (and plain to test), this file owns the Solid context wiring, and
 * rendered outside the provider stack it degrades to a host that does nothing
 * rather than throwing and taking a surface down with it.
 */

import type { ActionHost } from "@/a2ui/actions/registry"
import { useAgentJobActions } from "@/hooks/useAgentJobs"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"

/** Navigates nowhere, runs nothing. */
const INERT_HOST: ActionHost = {
  openSurface: () => {},
  openTask: () => {},
  approveTask: () => {},
  cancelTask: () => {},
  openFile: () => {},
}

export function useActionHost(): ActionHost {
  try {
    const surfaces = useSurfaceCoordinator()
    const jobs = useAgentJobActions()
    return {
      openSurface: (surface) => {
        if (surface === "tasks") surfaces.openAgentTasks()
        else if (surface === "files") surfaces.openFiles()
        else if (surface === "settings") surfaces.openSettings()
        else surfaces.openMainAgent()
      },
      // Opening a specific task means landing on the surface that shows it;
      // deep-linking to one job is the surface's own concern.
      openTask: () => surfaces.openAgentTasks(),
      approveTask: (jobId) => jobs.approveJob(jobId),
      cancelTask: (jobId) => jobs.cancelJob(jobId),
      openFile: () => surfaces.openFiles(),
    }
  } catch {
    return INERT_HOST
  }
}
