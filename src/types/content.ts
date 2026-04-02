/**
 * Shared content type definitions for the Ditto app.
 * Single source of truth for MIME types used across the API and components.
 */

/**
 * Supported image MIME types for stored content.
 */
export type ImageMimeType =
  | "image/png"
  | "image/jpeg"
  | "image/webp"
  | "image/gif"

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
  | "audio/pcm"
  | "audio/wav"
  | "audio/webm"
  | "audio/x-aac"
  | "audio/x-m4a"
  | "audio/x-wav"

export type UnderlyingContentType =
  | "unknown"
  | "image"
  | "file"
  | "audio"
  | "tool_call"
  | "text"

/**
 * Content types for the prompt API (LLM.ts).
 * Used when sending content to the backend for processing.
 */
export type PromptContentType =
  | "text"
  | "image"
  | ImageMimeType
  | "application/pdf"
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
