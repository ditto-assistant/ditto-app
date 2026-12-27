import { msg } from "@/i18n"

const LABELS: Record<string, string> = {
  EXECUTION_START_FAILED: msg("Couldn't start"),
  EXECUTION_FAILED: msg("Execution failed"),
  RUNNER_DIED: msg("Runner stopped"),
  RUNNER_INPUT_FETCH_FAILED: msg("Couldn't start"),
  RUNNER_START_FAILED: msg("Didn't start in time"),
  CODE_TASK_RELAUNCH_FAILED: msg("Couldn't resume the task"),
  RECOVERY_FAILED: msg("Couldn't resume the task"),
  TIMEOUT: msg("Timed out"),
  QUEUE_TIMEOUT: msg("Didn't start in time"),
  DISPATCH_FAILED: msg("Never started"),
  AGENT_KILLED: msg("Runner stopped"),
  MODEL_ERROR: msg("Model error"),
  INFERENCE_LEASE_DECLINED: msg("Model session declined"),
  TERMINATED: msg("Interrupted"),
  HARNESS_KEY_MISSING: msg("Missing API key"),
  HARNESS_KEY_UNAVAILABLE: msg("Missing API key"),
  SCOPED_GITHUB_TOKEN_UNAVAILABLE: msg("Couldn't reach GitHub"),
  ACCESS_REVOKED: msg("Access revoked"),
  SPACE_ARCHIVED: msg("Space archived"),
}

/**
 * Heading for a failed job, from the backend's error code. A code this app
 * does not know yet gets a generic heading: the job's message follows it, and
 * a raw constant tells the reader nothing.
 */
export function jobErrorLabel(code: string): string {
  // The runner appends the agent's exit status, for example HARNESS_EXIT_137.
  if (code.startsWith("HARNESS_EXIT_")) return msg("Agent exited with an error")
  return LABELS[code] ?? msg("Execution failed")
}
