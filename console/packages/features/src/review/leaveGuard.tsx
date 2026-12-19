import { createSignal, Show } from "solid-js";
import { Dialog, Pill } from "@heyditto/console-ui";

/**
 * Unsaved review settings, visible to the route so it can block navigation.
 * The form lives in the feature package and the router lives in the app; this
 * signal is the one thing both see.
 */
const [dirty, setDirty] = createSignal(false);
export const reviewSettingsDirty = dirty;
export const setReviewSettingsDirty = setDirty;

/** The blocked-navigation prompt: stay (default) or discard and leave. */
export function ReviewLeaveDialog(props: {
  open: boolean;
  onStay: () => void;
  onLeave: () => void;
}) {
  return (
    <Dialog
      open={props.open}
      onClose={props.onStay}
      keepOnBack
      title="Leave without saving?"
      foot={
        <>
          <Pill tone="ghost" onClick={props.onLeave} data-testid="leave-discard">
            Discard changes and leave
          </Pill>
          <Pill tone="dark" onClick={props.onStay} data-testid="leave-stay" autofocus>
            Keep editing
          </Pill>
        </>
      }
    >
      <Show when={props.open}>
        <p>These review settings have changes that are not saved yet. Leaving discards them.</p>
      </Show>
    </Dialog>
  );
}
