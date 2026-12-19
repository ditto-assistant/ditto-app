/**
 * Fetch-based Server-Sent Events reader, ported from ditto-app's
 * `src/lib/fetch-event-source` (itself a port of @microsoft/fetch-event-source,
 * MIT). Unlike `EventSource` it sends headers (Firebase Bearer on previews),
 * credentials and simulator headers, and resumes with `last-event-id`.
 */
export { EventStreamContentType, type FetchEventSourceInit, fetchEventSource } from "./fetch";
export type { EventSourceMessage } from "./parse";
