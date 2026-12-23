import { type ClassValue, clsx } from "clsx"
import { twMerge } from "tailwind-merge"

/** Class composition without importing app notifications or browser state. */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}
