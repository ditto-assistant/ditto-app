/**
 * What Ditto's computer use driver reads in two AI apps, with every name
 * changed: [element_index, parent_index, role, label, [x, y, w, h], value].
 */
type Row = [
  number,
  number | null,
  string,
  string,
  [number, number, number, number] | null,
  string?,
]

const app =
  (rows: Row[]) =>
  (rename: (label: string) => string = (label) => label) =>
    rows.map(([element_index, parent_index, role, label, at, value]) => ({
      element_index,
      parent_index,
      role: `AX${role}`,
      label: rename(label),
      title: rename(label),
      element_token: `s1:${element_index}`,
      selected: false,
      ...(at && { frame: { x: at[0], y: at[1], w: at[2], h: at[3] } }),
      ...(value !== undefined && { value }),
    }))

export const CLAUDE_WINDOW = { x: 0, y: 33, w: 1728, h: 1024 }
export const claudeElements = app([
  [0, null, "Window", "Project two — Claude", [0, 33, 1728, 1024]],
  [1, 0, "WebArea", "Project two - Claude Code", [0, 33, 1728, 1024]],
  [2, 1, "Heading", "Claude Code", [0, 33, 1, 1], "1"],
  [4, 1, "Button", "Hide sidebar", [84, 41, 28, 28]],
  [9, 7, "RadioButton", "Code", [244, 42, 34, 26], "1"],
  [10, 1, "Heading", "Navigation", [7, 77, 1, 1], "2"],
  [12, 1, "Group", "Navigation", [0, 78, 287, 935]],
  [13, 12, "Button", "New", [8, 82, 268, 32]],
  [14, 12, "Button", "Search", [8, 116, 268, 32]],
  [15, 12, "Button", "Projects Beta", [8, 150, 268, 32]],
  [16, 12, "PopUpButton", "Create project", [248, 154, 24, 24]],
  [19, 12, "Button", "On-call", [8, 218, 268, 32]],
  [23, 12, "Heading", "Pinned", [18, 344, 254, 20], "3"],
  [24, 23, "Button", "Pinned", [14, 340, 258, 28]],
  [25, 12, "Button", "Project one, 1 thread waiting on you", [8, 372, 268, 32]],
  [26, 12, "PopUpButton", "More options for Project one", [248, 376, 24, 24]],
  [27, 12, "Button", "Project two, Running", [8, 406, 268, 32]],
  [28, 12, "PopUpButton", "More options for Project two", [248, 410, 24, 24]],
  [29, 12, "Button", "Project three", [8, 440, 268, 32]],
  [30, 12, "PopUpButton", "More options for Project three", [248, 444, 24, 24]],
  [31, 12, "Heading", "No folder", [18, 498, 198, 20], "3"],
  [32, 31, "Button", "No folder", [14, 494, 202, 28]],
  [34, 12, "Button", "New session in No folder", [248, 496, 24, 24]],
  [35, 12, "Link", "Chat one", [8, 526, 268, 32]],
  [36, 35, "StaticText", "Chat one", [18, 534, 162, 16], "Chat one"],
  [37, 12, "PopUpButton", "More options for Chat one", [248, 530, 24, 24]],
  [38, 12, "Link", "Chat two", [8, 560, 268, 32]],
  [40, 12, "PopUpButton", "More options for Chat two", [248, 564, 24, 24]],
  [44, 1, "PopUpButton", "Person one Company one", [8, 1021, 271, 28]],
  [45, 1, "Splitter", "Resize sidebar", [282, 33, 12, 1024], "288"],
  [49, 47, "Heading", "Project two", [337, 41, 128, 28], "2"],
  [177, 46, "TextArea", "Write your prompt to Claude", [358, 985, 759, 21]],
  [199, 198, "TextField", "Search threads", [1198, 82, 476, 28]],
])

export const GROK_WINDOW = { x: 251, y: 33, w: 1477, h: 1025 }
export const grokElements = app([
  [0, null, "Window", "Grok Bot", [251, 33, 1477, 1025]],
  [1, 0, "WebArea", "Grok Bot", [251, 33, 1477, 1025]],
  [2, 1, "Button", "Toggle compact sidebar", [449, 60, 36, 36]],
  [4, 1, "Button", "New Bot", [569, 51, 54, 54]],
  [5, 1, "Button", "Grok Bot, Main Bot", [300, 138, 143, 138]],
  [6, 5, "Image", "Main Bot", [393, 213, 24, 24]],
  [7, 5, "StaticText", "Grok Bot", [334, 247, 75, 22], "Grok Bot"],
  [8, 1, "Button", "Bot one", [449, 138, 143, 138]],
  [11, 1, "Button", "Bot four, Unread activity", [300, 450, 143, 138]],
  [12, 11, "StaticText", "Bot four", [323, 559, 97, 22], "Bot four"],
  [16, 1, "List", "", [269, 771, 354, 209]],
  [17, 16, "Button", "Bot 7, Unread activity", [269, 771, 354, 81]],
  [18, 17, "StaticText", "Bot 7", [350, 785, 226, 25], "Bot 7"],
  [19, 17, "StaticText", "Preview 7", [350, 816, 224, 23], "Preview 7"],
  [29, 16, "Button", "Bot 11", null],
  [30, 29, "StaticText", "Bot 11", null, "Bot 11"],
  [44, 1, "Button", "More unreads below", [355, 926, 182, 42]],
  [45, 1, "PopUpButton", "Person one", [281, 980, 198, 54]],
  [49, 1, "Splitter", "Resize sidebar", [632, 33, 9, 1025], "260"],
  [50, 1, "Heading", "Grok Bot", [1097, 48, 170, 60], "2"],
  [51, 50, "Button", "View conversation details", [1097, 48, 170, 60]],
  // A form in the conversation, scrolled away.
  [90, 1, "TextArea", "Message", [731, 33, 600, 1], "Hello"],
  [100, 1, "TextArea", "Prompt", [731, 986, 853, 30]],
])
