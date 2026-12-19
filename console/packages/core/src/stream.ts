import { getAPIBase } from "./api-base";
import { APIError, dittoHeaders } from "./client";
import { EventStreamContentType, fetchEventSource } from "./fetch-event-source";

export interface DittoStreamOptions {
  /** Aborting it closes the stream and resolves the returned promise. */
  signal: AbortSignal;
  /** Every frame, whatever its `event:` name (`message` when it has none). */
  onEvent: (event: string, data: string, id: string) => void;
  /** The stream is open (also after each reconnect). */
  onOpen?: () => void;
  /**
   * A dropped or refused connection. Return the milliseconds to wait before
   * reconnecting (with `last-event-id`), or throw to stop for good. Without
   * it every error but an HTTP 4xx is retried after a short backoff.
   */
  onError?: (error: unknown) => number | undefined;
}

/**
 * Reads a Server-Sent Events endpoint of the Ditto API with the console's
 * credentials: the session cookie in production and the Firebase Bearer on
 * Workers previews, rebuilt on every reconnect so a long stream outlives the
 * one-hour ID token. Resolves when the server ends the stream or the signal
 * aborts; rejects with the error `onError` threw (by default an `APIError`
 * for a 4xx, which retrying cannot fix).
 */
export function streamDitto(path: string, options: DittoStreamOptions): Promise<void> {
  const url = new URL(path, getAPIBase()).toString();
  let failures = 0;
  return fetchEventSource(url, {
    signal: options.signal,
    credentials: "include",
    headers: { accept: EventStreamContentType },
    fetch: async (input, init) => {
      const headers = await dittoHeaders(init?.headers);
      return fetch(input, { ...init, headers, credentials: "include" });
    },
    onopen: async (response) => {
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as {
          detail?: string;
          message?: string;
          code?: string;
        } | null;
        throw new APIError(
          response.status,
          body?.detail ?? body?.message ?? `Request failed (${response.status})`,
          typeof body?.code === "string" ? body.code : "",
          {},
          response.headers.get("Request-Id") ?? "",
        );
      }
      if (!response.headers.get("content-type")?.startsWith(EventStreamContentType))
        throw new APIError(415, "The API did not answer with an event stream");
      failures = 0;
      options.onOpen?.();
    },
    onmessage: (message) => {
      // A page bug in handling one frame is not a broken stream: retrying it
      // would replay the frame. Report it and keep reading.
      try {
        options.onEvent(message.event || "message", message.data, message.id);
      } catch (error) {
        console.error("streamDitto: event handler failed", error);
      }
    },
    onerror: (error) => {
      if (options.onError) return options.onError(error);
      if (error instanceof APIError && error.status >= 400 && error.status < 500) throw error;
      failures += 1;
      return Math.min(15_000, 1000 * 2 ** Math.min(failures - 1, 4));
    },
  });
}
