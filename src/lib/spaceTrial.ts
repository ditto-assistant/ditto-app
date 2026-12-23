// Only a public handle and optional public subject travel through the deep
// link. The API resolves both on each turn. Never accept instructions here.
export interface SpaceTrial {
  handle: string
  subject?: string
}
export function spaceTrial(raw: unknown): SpaceTrial | undefined {
  if (!raw || typeof raw !== "object" || !("handle" in raw)) return
  const handle = raw.handle
  if (
    typeof handle !== "string" ||
    handle.length > 512 ||
    !/^[-\w.]+(?:\/[-\w.]+){0,15}$/.test(handle) ||
    handle.split("/").some((p) => p === "." || p === "..")
  )
    return
  const subject = "subject" in raw ? raw.subject : undefined
  if (
    subject !== undefined &&
    (typeof subject !== "string" || !/^[-\w]{1,256}$/.test(subject))
  )
    return
  return subject ? { handle, subject } : { handle }
}
export function takeTrial(url: URL) {
  if (url.pathname !== "/temporary" || !url.searchParams.has("trySpace")) return
  const trial = spaceTrial({
    handle: url.searchParams.get("trySpace"),
    subject: url.searchParams.get("subject") ?? undefined,
  })
  url.searchParams.delete("trySpace")
  url.searchParams.delete("subject")
  return trial
}
