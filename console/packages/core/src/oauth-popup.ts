import { getAPIBase } from "./api-base";
import { isSimulator } from "./simulator";

/**
 * Run a third-party OAuth authorization flow in a popup.
 *
 * Two constraints shape this, and both are the reason it cannot be simpler.
 *
 * **The console cannot reach the authorization server itself.** The Worker's
 * CSP pins `connect-src` to Ditto's own hosts and `frame-src` to Firebase and
 * Google, so the browser can neither fetch an arbitrary authorization server
 * nor iframe one. The backend brokers discovery, client registration and the
 * token exchange; the browser's whole job is to visit a URL and come back.
 *
 * **The window must open inside the user's gesture.** Every browser blocks a
 * `window.open` that happens after an `await`, and the authorization URL is not
 * known until the backend answers. So the window is opened synchronously on
 * `about:blank` FIRST and navigated once the URL arrives — the pattern
 * ditto-app's MCP settings already uses. Opening it late is the single most
 * common way this flow silently breaks for exactly the users whose browsers are
 * configured most carefully.
 */

export type OAuthPopupOutcome =
  | { status: "completed" }
  | { status: "cancelled" }
  | { status: "blocked" }
  | { status: "failed"; message: string };

/** The message an OAuth callback page posts back to its opener. */
const CALLBACK_MESSAGE_TYPES = ["mcp-oauth-callback", "ditto-oauth-callback"];

export interface OAuthPopupOptions {
  /** Resolves the authorization URL. Called after the window is already open. */
  authorizationURL: () => Promise<string>;
  /** Window name, so a second attempt reuses the same popup rather than stacking. */
  name?: string;
  width?: number;
  height?: number;
}

/**
 * Opens the popup, waits for the callback, and reports what happened.
 *
 * Never throws for an expected outcome. A blocked popup, a user who closed the
 * window, and a backend that could not start the flow are all things the caller
 * has to render differently, and none of them is exceptional.
 */
export async function runOAuthPopup(options: OAuthPopupOptions): Promise<OAuthPopupOutcome> {
  const { width = 600, height = 720 } = options;

  // The simulator has no real authorization server to visit, and a popup there
  // would hang a QA run on a window nobody can close.
  if (isSimulator()) {
    try {
      await options.authorizationURL();
      return { status: "completed" };
    } catch (error) {
      return { status: "failed", message: errorMessage(error) };
    }
  }

  const left = Math.max(0, Math.round(window.screenX + (window.outerWidth - width) / 2));
  const top = Math.max(0, Math.round(window.screenY + (window.outerHeight - height) / 2));
  // Synchronously, inside the gesture. Everything after this may await.
  const popup = window.open(
    "about:blank",
    options.name ?? "ditto-oauth",
    `width=${width},height=${height},left=${left},top=${top},popup=1`,
  );
  if (!popup) {
    return { status: "blocked" };
  }

  let url: string;
  try {
    url = await options.authorizationURL();
  } catch (error) {
    popup.close();
    return { status: "failed", message: errorMessage(error) };
  }
  if (!url) {
    popup.close();
    return { status: "failed", message: "The server did not return an authorization URL." };
  }

  try {
    popup.location.href = url;
  } catch {
    // Some browsers detach the handle across the navigation. The window is
    // open and pointed somewhere; treat it as running rather than failing.
  }

  return waitForCallback(popup);
}

function waitForCallback(popup: Window): Promise<OAuthPopupOutcome> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (outcome: OAuthPopupOutcome): void => {
      if (settled) return;
      settled = true;
      window.removeEventListener("message", onMessage);
      window.clearInterval(closedPoll);
      resolve(outcome);
    };

    const apiOrigin = new URL(getAPIBase(), window.location.href).origin;
    const onMessage = (event: MessageEvent): void => {
      // Only our own callback page may end this flow. Without the origin check
      // any page the popup visits could post a success and we would report a
      // connection that never happened.
      if (
        event.source !== popup ||
        (event.origin !== window.location.origin && event.origin !== apiOrigin)
      )
        return;
      const data = event.data as { type?: string; success?: boolean; message?: string } | null;
      if (!data?.type || !CALLBACK_MESSAGE_TYPES.includes(data.type)) return;
      try {
        popup.close();
      } catch {
        // Already gone.
      }
      finish(
        data.success === false
          ? { status: "failed", message: data.message || "Authorization was refused." }
          : { status: "completed" },
      );
    };

    window.addEventListener("message", onMessage);

    // The backstop, and it earns its keep: the callback runs on the API origin,
    // not the console's, so on a preview host the message may never arrive even
    // though the flow succeeded. A closed window means "go and re-read the
    // connection" rather than "this failed".
    const closedPoll = window.setInterval(() => {
      if (popup.closed) finish({ status: "cancelled" });
    }, 500);
  });
}

function errorMessage(error: unknown): string {
  return error instanceof Error && error.message
    ? error.message
    : "Could not start the authorization flow.";
}
