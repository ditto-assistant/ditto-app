/**
 * A scripted reply cut into the small pieces the simulator streams: up to 24
 * characters, ending at a space where one is in reach, else cut mid-word, so
 * the pieces always join back into the whole text.
 */
export const streamChunks = (text: string): string[] =>
  text.match(/[\s\S]{1,24}(?:\s|$)|[\s\S]{1,24}/g) ?? [text]
