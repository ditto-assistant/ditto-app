/**
 * Atomic writes (text or binary): write a temp file beside the target, then rename it
 * over the target. A failed write or rename removes the temp file, and a
 * target that exists but is not a regular file (a committed symlink, say) is
 * refused rather than replaced.
 */
import { lstatSync, renameSync, rmSync, writeFileSync } from "node:fs"

export class UnsafeTargetError extends Error {}

/** Test seam: the fs calls a write goes through. */
export const atomicFs = { writeFileSync, renameSync, rmSync }

export function writeFileAtomic(file: string, data: string | Uint8Array) {
  let st: ReturnType<typeof lstatSync> | undefined
  try {
    st = lstatSync(file)
  } catch {
    st = undefined
  }
  if (st && !st.isFile())
    throw new UnsafeTargetError(`${file} exists and is not a regular file`)
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2, 10)}.tmp`
  try {
    atomicFs.writeFileSync(tmp, data, { flag: "wx" })
    atomicFs.renameSync(tmp, file)
  } catch (e) {
    // Best effort: a cleanup failure must not hide why the write failed.
    try {
      atomicFs.rmSync(tmp, { force: true })
    } catch {
      /* the original error is the one that matters */
    }
    throw e
  }
}
