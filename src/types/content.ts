/**
 * Shared content type definitions for the Ditto app.
 * Single source of truth for MIME types used across the API and components.
 */

/**
 * Supported audio MIME types for file uploads and processing.
 * These are accepted by the backend for audio transcription and storage.
 */
export type AudioMimeType =
  | "audio/aac"
  | "audio/flac"
  | "audio/m4a"
  | "audio/mp3"
  | "audio/mp4"
  | "audio/mpeg"
  | "audio/mpga"
  | "audio/ogg"
  | "audio/opus"
  | "audio/pcm"
  | "audio/wav"
  | "audio/webm"
  | "audio/x-aac"
  | "audio/x-m4a"
  | "audio/x-wav"

/**
 * Content types for the prompt API (LLM.ts).
 * Used when sending content to the backend for processing.
 */
export type PromptContentType =
  | "text"
  | "text/markdown"
  | "text/csv"
  | "application/json"
  | "text/vtt"
  | "application/x-subrip"
  | "image"
  | "application/pdf"
  | "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  | AudioMimeType

/**
 * Content types for stored content (memories, conversations).
 * Extends PromptContentType with additional types for tool calls and results.
 */
export type StoredContentType =
  | PromptContentType
  | "tool_call"
  | "tool_result"
  | "tool_result_image"
  | "reasoning"
  | "seed_memories"
  | "token_usage"
  | "compaction"
  // A message the person sent while the reply was being written. It joined the
  // reply at this point; the part's `messageId` is that message's turn id.
  | "user_message"
  // A system notification's card (backend sysnotify, DITTO-2784): JSON
  // {kind, data?}, always after a text part that carries the message.
  | "ditto_card"
