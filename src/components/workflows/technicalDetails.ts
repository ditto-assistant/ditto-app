import { createSignal } from "solid-js"

/**
 * Whether workflow surfaces show how a workflow is built: whether a step is
 * run by AI or by code, the code itself, and the graph editor.
 *
 * Most people never need any of it. A step is something the workflow does,
 * said in a sentence, and which engine runs it changes nothing they would do.
 * So it is off until someone asks for it, and then it stays on for them on
 * this device: a person who builds steps by hand should not have to ask again
 * on every page.
 */
const KEY = "ditto.workflows.technicalDetails"

function stored(): boolean {
  try {
    return localStorage.getItem(KEY) === "1"
  } catch {
    // Private windows and blocked storage: the plain view is the safe one.
    return false
  }
}

const [technical, setTechnical] = createSignal(stored())

/** Workflow surfaces show AI/Code, code and the graph editor. */
export const showTechnicalDetails = technical

export function setShowTechnicalDetails(on: boolean): void {
  setTechnical(on)
  try {
    if (on) localStorage.setItem(KEY, "1")
    else localStorage.removeItem(KEY)
  } catch {
    // Kept for this visit only.
  }
}
