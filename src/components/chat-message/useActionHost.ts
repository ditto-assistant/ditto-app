/**
 * Binds the action registry to the app's real capabilities.
 *
 * Same shape and same reasoning as `useSettingsHost`: the registry stays plain
 * data (and plain to test), this file owns the Solid context wiring, and
 * rendered outside the provider stack it degrades to a host that does nothing
 * rather than throwing and taking a surface down with it.
 *
 * `openFile` genuinely opens the file it was given. An earlier version
 * accepted an id, validated it, and then just opened the list — worse than not
 * supporting it, because the validation made it look wired.
 */

import type { ActionHost } from "@/a2ui/actions/registry"
import { useAgentJobActions } from "@/hooks/useAgentJobs"
import { useArtifactViewer } from "@/hooks/useArtifactViewer"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"

/** Navigates nowhere, runs nothing. */
const INERT_HOST: ActionHost = {
  openSurface: () => {},
  approveTask: () => {},
  cancelTask: () => {},
  openFile: () => {},
}

export function useActionHost(): ActionHost {
  try {
    const surfaces = useSurfaceCoordinator()
    const jobs = useAgentJobActions()
    const { viewArtifact } = useArtifactViewer()

    return {
      openSurface: (surface) => {
        if (surface === "files") surfaces.openFiles()
        else if (surface === "settings") surfaces.openSettings()
        else surfaces.openMainAgent()
      },
      approveTask: (jobId) => jobs.approveJob(jobId),
      cancelTask: (jobId) => jobs.cancelJob(jobId),
      openFile: (fileId) => {
        // Opens the artifact viewer on this file, which is what "open" means
        // to a user — not "here is the file list, find it yourself".
        viewArtifact(fileId)
      },
    }
  } catch {
    return INERT_HOST
  }
}
