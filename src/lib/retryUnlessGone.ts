import { DittoHTTPError, isTerminalPollError } from "@/types/errors"

/**
 * Retry a failed lookup, but not one the backend answered for good ("not
 * found", "not yours", a bad request) or "signed out": asking again cannot
 * change that, and each retry is another failure in the logs before the person
 * is told (DITTO-1227).
 */
export function retryUnlessGone(failureCount: number, error: Error): boolean {
  if (isTerminalPollError(error)) return false
  if (error instanceof DittoHTTPError && error.status === 401) return false
  return failureCount < 3
}
