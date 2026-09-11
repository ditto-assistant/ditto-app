export default function V2SurfaceSkeleton() {
  // TEMPORARY LOCAL DIAGNOSTIC — never merge.
  //
  // This fallback belongs to TWO different boundaries: the shell-level one in
  // V2Shell.tsx:740 that wraps ChatFeed (its flip detaches
  // div.chat-feed-container, which is what companies-reset observes), and the
  // per-surface ones inside ChatFeed. Disambiguate by asking whether
  // .chat-feed-container is in the document while this fallback renders: if it
  // is gone, this is the SHELL boundary; if present, an inner surface one.
  //
  // console.ERROR on purpose: the harness forwards page console messages only
  // when message.type() === "error" (simulator-stability-harness.ts:6167), so a
  // console.log is silently discarded. Console errors are printed but NOT
  // tracked by trackPageIssues, which records only pageerror and requestfailed,
  // so this cannot fail a scenario by itself.
  try {
    const sim = (
      window as unknown as {
        __dittoSimulator?: {
          queryStates: () => Array<{
            queryKey: unknown[]
            status: string
            fetchStatus: string
          }>
        }
      }
    ).__dittoSimulator
    const scope = document.querySelector(".chat-feed-container")
      ? "inner-surface"
      : "SHELL"
    if (sim)
      console.error(
        `[BOUNDARY-FLIP v2surface ${scope} t=${Math.round(performance.now())}ms + surface=${document.querySelector("[data-main-surface]")?.getAttribute("data-main-surface") ?? "none"} panel=${document.querySelector(".settings-surface-scroll") ? "yes" : "no"}] ` +
          sim
            .queryStates()
            .filter((q) => q.status !== "success" || q.fetchStatus !== "idle")
            .map((q) => `${String(q.queryKey[0])}:${q.status}/${q.fetchStatus}`)
            .join(" ")
      )
  } catch {
    /* diagnostic only */
  }
  return (
    <div class="v2-surface-skeleton" aria-hidden="true">
      <div class="v2-skeleton-action" />
      <div class="v2-skeleton-search" />
      <div class="v2-skeleton-segment" />
      <div class="v2-skeleton-rows">
        <div />
        <div />
        <div />
      </div>
    </div>
  )
}
