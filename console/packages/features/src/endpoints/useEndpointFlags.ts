import { createMutation } from "@tanstack/solid-query";
import { createSignal } from "solid-js";
import {
  type InferenceEndpoint,
  type InferenceEndpointInput,
  inferenceAPI,
} from "@heyditto/api-client";
import { errorMessage, toast } from "@heyditto/console-ui";

/**
 * The endpoint's boolean switches, each writing only itself, immediately.
 *
 * Deliberately not part of the settings draft. A toggle that does nothing
 * until a Save button somewhere below it is pressed reads as broken, and the
 * per-field write is the fix for ditto-assistant/backend#2629 — where a form
 * PATCHed recording and trace flags the owner never touched, turning them back
 * on for an endpoint proxying private source.
 *
 * Only the switch being written goes busy. A shared busy state disables the
 * whole row, which swallows the correcting click on a privacy toggle someone
 * flipped by accident — the same bug, one interaction later.
 */
export function useEndpointFlags(endpoint: () => InferenceEndpoint, onSaved: () => void) {
  const [writing, setWriting] = createSignal(new Set<keyof InferenceEndpointInput>());
  const toggle = createMutation(() => ({
    mutationFn: (input: InferenceEndpointInput) =>
      inferenceAPI.update(endpoint().id, input, { surface: "console" }),
    onSuccess: () => onSaved(),
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  return {
    setFlag: (field: keyof InferenceEndpointInput, on: boolean) => {
      if (writing().has(field)) return;
      setWriting((fields) => new Set(fields).add(field));
      const release = () =>
        setWriting((fields) => {
          const next = new Set(fields);
          next.delete(field);
          return next;
        });
      void toggle.mutateAsync({ [field]: on }).then(release, release);
    },
    writingFlag: (field: keyof InferenceEndpointInput) => writing().has(field),
  };
}
