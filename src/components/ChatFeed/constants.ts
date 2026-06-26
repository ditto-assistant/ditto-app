// ChatFeed constants - extracted magic numbers for maintainability

// Scroll behavior constants
export const SCROLL_CONSTANTS = {
  // Distance thresholds
  DISTANCE_FROM_BOTTOM_TOLERANCE: 150, // px - tolerance for "at bottom" detection (button visibility)

  // Slide-up scroll (ChatGPT-style)
  USER_MESSAGE_VISIBLE_SLIVER: 80, // px of user message to keep visible after slide-up (enough for ~1 line)
  // Dynamic spacer uses: window.innerHeight - USER_MESSAGE_VISIBLE_SLIVER as target height

  // Initial render delays
  MOBILE_RENDER_DELAY: 200, // ms - additional delay for mobile iOS rendering

  // Keyboard handling
  MIN_KEYBOARD_HEIGHT: 200, // px - minimum height to consider keyboard visible
  KEYBOARD_HEIGHT_CHANGE_THRESHOLD: 50, // px - minimum change to trigger keyboard handling
} as const

// UI constants
export const UI_CONSTANTS = {
  // Button positioning
  KEYBOARD_BUTTON_OFFSET: 84, // px - keep scroll button above the composer when keyboard is visible

  // Transitions
  BUTTON_TRANSITION_UP: "bottom 0.2s ease-out",
  BUTTON_TRANSITION_DOWN: "bottom 0.3s ease-out",
  OPACITY_TRANSITION: "opacity 0.2s ease-in-out",
} as const

// Accessibility constants
export const A11Y_CONSTANTS = {
  SCROLL_TO_BOTTOM_LABEL: "Scroll to bottom of conversation",
  SCROLL_TO_BOTTOM_DESCRIPTION:
    "Scrolls the conversation view to the most recent message",
} as const
