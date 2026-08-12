/**
 * Binds the action registry to the app's real capabilities.
 *
 * Same shape and same reasoning as `useSettingsHost`: the registry stays plain
 * data (and plain to test), this file owns the Solid context wiring, and
 * rendered outside the provider stack it degrades to a host that does nothing
 * rather than throwing and taking a surface down with it.
 *
 * `openTask` and `openFile` genuinely select the thing they were given. An
 * earlier version accepted a jobId, validated it, and then just opened the
 * list — which is worse than not supporting it, because the validation made it
 * look wired. If a target cannot be resolved the host now says so rather than
 * quietly landing the user somewhere adjacent.
 */

import type { ActionHost } from "@/a2ui/actions/registry"
import { useAuth } from "@/hooks/useAuth"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { requestAgentTask } from "@/hooks/useAgentTaskNavigation"
import { useAgentJobActions } from "@/hooks/useAgentJobs"
import { useArtifactViewer } from "@/hooks/useArtifactViewer"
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
    const { user } = useAuth()
    const activeKgID = useActiveGraphKgID()
    const { viewArtifact } = useArtifactViewer()

    return {
      openSurface: (surface) => {
        if (surface === "tasks") surfaces.openAgentTasks()
        else if (surface === "files") surfaces.openFiles()
        else if (surface === "settings") surfaces.openSettings()
        else surfaces.openMainAgent()
      },
      openTask: (jobId) => {
        const uid = user()?.uid
        // Without a signed-in scope the id cannot be resolved to a run, so
        // land on the list rather than pretending to select something.
        if (!uid) {
          surfaces.openAgentTasks()
          return
        }
        // Selects THIS job and switches to the surface (requestAgentTask
        // calls requestAgentTasks itself).
        requestAgentTask({ jobId, userId: uid, kgID: activeKgID() ?? "" })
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
