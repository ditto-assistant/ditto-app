import { DittoHTTPError } from "@/types/errors"

/**
 * Retry a failed lookup, but not one the backend answered "not found", "not
 * yours" or "signed out": asking again cannot change that, and each retry is
 * another 404 in the logs before the person is told (DITTO-1227).
 */
export function retryUnlessGone(failureCount: number, error: Error): boolean {
  if (
    error instanceof DittoHTTPError &&
    (error.status === 401 || error.status === 403 || error.status === 404)
  )
    return false
  return failureCount < 3
}
