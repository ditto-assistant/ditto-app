/**
 * A workbook failure whose message is written for the person who meets it. Any
 * other error comes from a browser, a server or the Excel library, and its text
 * must not be shown.
 */
export class WorkbookError extends Error {}
