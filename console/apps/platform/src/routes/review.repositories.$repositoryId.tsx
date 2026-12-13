import { createFileRoute, useBlocker, useRouter } from "@tanstack/solid-router";
import { onCleanup } from "solid-js";
import {
  ReviewLeaveDialog,
  ReviewRepositoryPage,
  reviewSettingsDirty,
  useNavigateTo,
} from "@heyditto/console-features";

export const Route = createFileRoute("/review/repositories/$repositoryId")({
  component: ReviewRepositoryRoute,
});

function ReviewRepositoryRoute() {
  const params = Route.useParams();
  const navigate = useNavigateTo();
  const router = useRouter();
  // Leaving by the sidebar, a breadcrumb or Back with unsaved settings asks
  // first. Moving within this page (section anchors) is not leaving.
  const blocker = useBlocker({
    shouldBlockFn: ({ current, next }) =>
      reviewSettingsDirty() && current.pathname !== next.pathname,
    withResolver: true,
    enableBeforeUnload: () => reviewSettingsDirty(),
  });
  /**
   * The address bar must say where the page is. A Forward pressed while the
   * leave prompt is open can leave the browser on another entry than the
   * router (Back → Forward → Keep editing → Back once showed /review over
   * these settings, with no prompt): after any history move that did not
   * navigate, put the URL back on this page, so the next Back asks again.
   */
  // The history's own idea of where it is: after a legitimate move it equals
  // the address bar, so only a desync differs.
  let disposed = false;
  const realign = () =>
    requestAnimationFrame(() => {
      if (disposed || blocker().status === "blocked") return;
      const here = router.history.location;
      if (window.location.pathname !== here.pathname) router.history.replace(here.href, here.state);
    });
  window.addEventListener("popstate", realign);
  onCleanup(() => {
    disposed = true;
    window.removeEventListener("popstate", realign);
  });
  return (
    <>
      <ReviewRepositoryPage repositoryId={params().repositoryId} navigate={navigate} />
      <ReviewLeaveDialog
        open={blocker().status === "blocked"}
        onStay={() => {
          // The blocker moves history back to this entry itself. Realigning
          // before that move lands rewrote the PREVIOUS entry to this page, so
          // every later Back went nowhere (OSS round 12 D5): realign only once
          // it has landed (its popstate), or when no move comes at all (the
          // Forward-while-blocked case, round 10 D6).
          let moved = false;
          const landed = () => {
            moved = true;
            window.removeEventListener("popstate", landed);
          };
          window.addEventListener("popstate", landed);
          blocker().reset?.();
          setTimeout(() => {
            window.removeEventListener("popstate", landed);
            if (!moved) realign();
          }, 400);
        }}
        onLeave={() => blocker().proceed?.()}
      />
    </>
  );
}
