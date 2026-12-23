import type {
  DesktopIdentityResult,
  DittoDesktopIdentityAPI,
} from "@/types/desktop"

export function desktopIdentity(): DittoDesktopIdentityAPI | undefined {
  return typeof window === "undefined"
    ? undefined
    : window.dittoDesktop?.identity
}

/** Thrown with the main process's user-safe message, or none. */
export class DesktopIdentityError extends Error {
  constructor(
    readonly code: string,
    readonly userMessage?: string
  ) {
    super(userMessage ?? code)
  }
}

export async function unwrapIdentity<T>(
  pending: Promise<DesktopIdentityResult<T>>
): Promise<T> {
  const result = await pending
  if (!result?.ok)
    throw new DesktopIdentityError(
      result?.code ?? "unavailable",
      result?.message
    )
  return result.value
}

/**
 * Tells the desktop shell which Ditto account is signed in, so its device key,
 * pairings and background connections are those of that account only.
 */
export function declareDesktopAccount(uid: string | null): void {
  const identity = desktopIdentity()
  if (!identity) return
  void identity.setActiveAccount(uid).catch((err: unknown) => {
    console.warn("[desktop] could not set the active account", err)
  })
}

/** Removes this computer's link, keys and pairings for one signed-out account. */
export async function forgetDesktopAccount(uid: string): Promise<void> {
  const identity = desktopIdentity()
  if (!identity || !uid) return
  try {
    await identity.signOut(uid)
  } catch (err) {
    console.warn("[desktop] could not clear this computer's account link", err)
  }
}
