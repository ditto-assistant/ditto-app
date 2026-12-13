import { createFileRoute } from "@tanstack/solid-router";
import { onMount } from "solid-js";
export const Route = createFileRoute("/github/callback")({ component: Callback });
function Callback() {
  onMount(() => {
    const params = new URLSearchParams(window.location.search);
    window.opener?.postMessage(
      {
        type: "ditto-review-github",
        code: params.get("code"),
        state: params.get("state"),
        error: params.get("error"),
      },
      window.location.origin,
    );
    // The opener closes this window after the server exchanges the code.
  });
  return (
    <div class="page">
      <h1>Connecting GitHub</h1>
      <p>Keep this window open while Ditto finishes connecting your account.</p>
    </div>
  );
}
