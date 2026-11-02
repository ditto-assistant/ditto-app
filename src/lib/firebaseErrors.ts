/**
 * Reads the error code off a Firebase SDK rejection.
 *
 * Deliberately duck-typed rather than `error instanceof FirebaseError`:
 * `instanceof` fails whenever the error crosses a module boundary that resolved
 * its own copy of `firebase/app`, and the test suite mocks that module without
 * the class at all. The `code` string is the stable part of the contract.
 */
export function firebaseErrorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) return undefined
  const code = (error as { code?: unknown }).code
  return typeof code === "string" ? code : undefined
}

export function hasFirebaseErrorCode(
  error: unknown,
  ...codes: readonly string[]
): boolean {
  const code = firebaseErrorCode(error)
  return code !== undefined && codes.includes(code)
}
