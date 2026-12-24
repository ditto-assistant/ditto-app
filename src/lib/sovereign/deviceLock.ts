/** Serialize the device ratchet across tabs and across settings and edits. */
export function withDeviceLock<T>(
  uid: string,
  work: () => Promise<T>
): Promise<T> {
  if (navigator.locks?.request)
    return navigator.locks.request("sovereign:" + uid, work)
  const next = (pending.get(uid) ?? Promise.resolve()).then(work, work)
  pending.set(uid, next)
  const release = () => {
    if (pending.get(uid) === next) pending.delete(uid)
  }
  void next.then(release, release)
  return next
}
const pending = new Map<string, Promise<unknown>>()
