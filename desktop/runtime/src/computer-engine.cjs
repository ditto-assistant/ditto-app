// Adapter between Ditto's stable computer_* tools and the pinned cua-driver
// engine (scripts/desktop/build-computer-sidecar.mjs). Older backends and
// clients keep the names they know; the engine only sees its own tools.

const POINTER_TOOLS = new Set(["click", "drag", "hover"]);
const NO_POINTER_TEXT =
  "Ditto never moves the real mouse pointer, so this action is only available in the background, aimed at one window.";
const FRONT_HINT = `${NO_POINTER_TEXT} If it had no effect, call computer_bring_to_front for this window, inspect it, then try again without delivery_mode.`;

// Foreground delivery returns to the previous app after every call, unless the
// window is already in front. Finder reports no focused window while a name
// field is open, so background typing is refused there even in front.
const KEY_WINDOW_TEXT =
  'Nothing was sent. Call computer_bring_to_front for this window and inspect it. Then continue from what you see, using delivery_mode "foreground" for keys and text. Do not click an item that is already selected, because a second click can open it. If the window is not in front first, foreground delivery switches back to the previous app after each call, which closes fields such as a file name being edited in Finder.';

// Mirrors engine-policy.yaml, which the engine enforces again on its own. This
// runs on the exact arguments about to be sent, whatever built them.
function pointerRefusal(name, args = {}) {
  if (args.target !== undefined || (args.scope !== undefined && args.scope !== "window"))
    return NO_POINTER_TEXT;
  const aimed = args.x !== undefined || args.y !== undefined;
  if (POINTER_TOOLS.has(name) || (aimed && (name === "type_text" || name === "press_key"))) {
    if (name === "hover" ? args.delivery_mode === "foreground" : args.delivery_mode !== "background")
      return NO_POINTER_TEXT;
  }
  return null;
}

const omit = (value, keys) =>
  Object.fromEntries(Object.entries(value ?? {}).filter(([key]) => !keys.includes(key)));

// Arguments that would widen a call beyond one window, or that only make sense
// to the engine's other clients.
const HIDDEN = [
  "scope",
  "target",
  "session",
  "capture_id",
  "debug_image_out",
  "screenshot_out_file",
  "ui_tree_revision",
  "locked_input",
  "post_action_wait",
];

const CLICK_TEXT =
  "Click in one window without moving the real mouse pointer. Pass pid with element_token from the latest computer_get_window_state, or pid, window_id and x, y in that window's screenshot pixels. Set button or count for right and double clicks. Prefer element_token.";
const DRAG_TEXT =
  "Drag inside one window without moving the real mouse pointer. Pass pid, window_id and from/to points in that window's latest computer_get_window_state screenshot pixels. Dropping files or other items this way is unreliable; use copy and paste for those.";
// The engine can report no_drop when the item did land. In live Finder tests it
// landed when the real pointer rested over that window and stayed put when it
// did not, so the agent has to look before it does anything else.
const NO_DROP_TEXT =
  "This drop could not be confirmed and may have worked. Inspect the window before anything else. If the item did not move, do not repeat the drag. Use copy and paste instead. To move a file in Finder, select it and press cmd+c, select the destination folder and press cmd+down to open it, then press cmd+option+v.";

function cleanSchema(tool, { hide = [], require = [], add = {}, backgroundOnly = false } = {}) {
  const schema = tool.inputSchema;
  const properties = { ...omit(schema.properties, [...HIDDEN, ...hide]), ...add };
  if (backgroundOnly && properties.delivery_mode)
    properties.delivery_mode = {
      type: "string",
      enum: ["background"],
      description: "Always background: the real mouse pointer never moves.",
    };
  const required = [...new Set([...(schema.required ?? []), ...require])].filter(
    (key) => key in properties,
  );
  return { ...schema, properties, required };
}

const MENU = {
  type: "array",
  items: { type: "string", minLength: 1, maxLength: 200 },
  minItems: 2,
  maxItems: 16,
  description:
    'Instead of a point or element, choose a command from the app\'s menu bar, such as ["File", "Save"]. Needs pid and window_id. Not available for the Apple menu.',
};

const pointer = { require: ["pid"], backgroundOnly: true };
const none = { type: "object", additionalProperties: false, properties: {}, required: [] };
const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true };

// Stable tool name -> how to describe it from the engine's own tool.
const TOOLS = {
  list_apps: { from: "list_apps" },
  list_windows: { from: "list_windows" },
  get_window_state: { from: "get_window_state" },
  get_desktop_state: {
    from: "get_desktop_state",
    options: { hide: ["display_only", "metadata_only"] },
    description:
      "Capture the main display to see what is on screen. For input, find the window with computer_list_windows and inspect it with computer_get_window_state.",
  },
  get_accessibility_tree: {
    from: "list_windows",
    schema: none,
    description: "List running apps and on-screen windows with their bounds, order and pid.",
  },
  get_screen_size: {
    from: "get_desktop_state",
    schema: none,
    extra: readOnly,
    description: "Return the main display's size in points and its scale factor.",
  },
  get_cursor_position: {
    from: "get_desktop_state",
    schema: none,
    extra: readOnly,
    description: "Return the real mouse pointer's position in screen points. It is never moved.",
  },
  launch_app: { from: "launch_app" },
  bring_to_front: { from: "bring_to_front" },
  click: { from: "click", options: { ...pointer, add: { menu: MENU } }, description: CLICK_TEXT },
  double_click: {
    from: "click",
    options: { ...pointer, hide: ["count", "button", "action"] },
    description: `Double-click. ${CLICK_TEXT}`,
  },
  right_click: {
    from: "click",
    options: { ...pointer, hide: ["count", "button", "action"] },
    description: `Open a context menu. The window usually has to be in front first. ${CLICK_TEXT}`,
  },
  drag: { from: "drag", options: { ...pointer, require: ["pid", "window_id"] }, description: DRAG_TEXT },
  type_text: { from: "type_text", options: { require: ["pid"] } },
  press_key: { from: "press_key", options: { require: ["pid"] } },
  hotkey: {
    from: "press_key",
    schema: {
      type: "object",
      additionalProperties: false,
      required: ["pid", "keys"],
      properties: {
        pid: { type: "integer" },
        window_id: { type: "integer" },
        keys: {
          type: "array",
          items: { type: "string" },
          minItems: 2,
          description: 'Modifiers, then one key, such as ["cmd", "c"].',
        },
        delivery_mode: { type: "string", enum: ["background", "foreground"] },
      },
    },
    description:
      "Press a keyboard shortcut in one app. Use foreground, with window_id, only if background had no effect.",
  },
  set_value: { from: "set_value", options: { require: ["pid"] } },
  scroll: { from: "scroll", options: { require: ["pid"] } },
  move_cursor: {
    from: "hover",
    schema: {
      type: "object",
      additionalProperties: false,
      required: ["x", "y"],
      properties: { x: { type: "number" }, y: { type: "number" } },
    },
    extra: readOnly,
    description:
      "Move Ditto's drawn pointer to a screen point to show attention. The real mouse pointer stays where it is.",
  },
};

// Agents that learned the previous engine's tools may still ask for these.
const ZOOM_TEXT =
  "Computer Use no longer has a separate zoom. For small details, call computer_get_window_state with max_image_dimension 0 for a full-size picture, and use x and y from that picture without from_zoom.";
const RETIRED = {
  computer_zoom: ZOOM_TEXT,
  computer_page:
    "Computer Use no longer has a page tool. Read web content with computer_get_window_state and act with computer_click, computer_type_text and computer_set_value, or use Ditto's browser tools if they are available.",
  computer_type_text_chars: "Use computer_type_text instead.",
  computer_drag_cursor: "Use computer_drag instead.",
};
function retiredTool(name, args) {
  const text = Object.hasOwn(RETIRED, name)
    ? RETIRED[name]
    : args?.from_zoom
      ? ZOOM_TEXT
      : null;
  return text
    ? {
        isError: true,
        content: [{ type: "text", text }],
        structuredContent: { code: "tool_retired", effect: "refused" },
      }
    : null;
}

function buildCatalog(engineTools) {
  const available = new Map(engineTools.map((tool) => [tool.name, tool]));
  return Object.entries(TOOLS).flatMap(([name, spec]) => {
    const tool = available.get(spec.from);
    if (!tool) return [];
    // Without these, agents get tools with no inputs, and looking at a window
    // counts as an action that needs a look first.
    if (!tool.inputSchema?.properties || typeof tool.annotations?.readOnlyHint !== "boolean")
      throw new Error("Computer Use returned an unsupported tool profile.");
    return [
      {
        name,
        description: spec.description ?? tool.description,
        inputSchema: spec.schema ?? cleanSchema(tool, spec.options),
        annotations: { ...tool.annotations, ...spec.extra },
      },
    ];
  });
}

// The engine call(s) for one stable tool.
function translate(name, args) {
  // Options only the previous engine had. Its screenshots and displays need no
  // choosing here; anything else unknown is left for the engine to reject.
  const rest = omit(args, ["capture_mode", "display", "from_zoom"]);
  // A token names its window; the engine rejects a second, separate one.
  if (rest.element_token !== undefined) delete rest.window_id;
  const background = { delivery_mode: "background", ...rest };
  switch (name) {
    case "click":
      // The engine keeps closed menus out of the window tree, so an agent names
      // the command. It is pressed through accessibility, never by pointer.
      if (rest.menu !== undefined) {
        const { pid, window_id, menu, session } = rest;
        // Shut Down, Log Out and System Settings live there.
        if (!Array.isArray(menu) || menu.length < 2 || String(menu[0]).trim() === "Apple")
          throw new Error("Pass menu as a path in the app's own menus, such as [\"File\", \"Save\"].");
        return ["invoke_menu", { pid, window_id, path: menu, session }];
      }
      return [name, background];
    case "drag":
      return [name, background];
    case "double_click":
      return ["click", { ...background, count: 2 }];
    case "right_click":
      return ["click", { ...background, button: "right" }];
    case "type_text":
    case "press_key":
      return [name, rest.x === undefined && rest.y === undefined ? rest : background];
    case "hotkey": {
      const { keys, ...target } = rest;
      if (!Array.isArray(keys) || !keys.length || !keys.every((key) => typeof key === "string"))
        throw new Error("Pass keys as modifiers followed by one key.");
      return ["press_key", { ...target, key: keys.at(-1), modifiers: keys.slice(0, -1) }];
    }
    case "move_cursor":
      return ["hover", { x: rest.x, y: rest.y, session: rest.session }];
    case "get_screen_size":
      return ["get_desktop_state", { metadata_only: "display", session: rest.session }];
    case "get_cursor_position":
      return ["get_desktop_state", { metadata_only: "pointer", session: rest.session }];
    default:
      return [name, rest];
  }
}

function adaptResult(name, result) {
  const structured = result?.structuredContent;
  const adapted = { ...result };
  if (structured && typeof structured.effect === "string" && structured.verified === undefined)
    adapted.structuredContent = { ...structured, verified: structured.effect === "confirmed" };
  const text = (result?.content ?? []).map((part) => part.text ?? "").join("\n");
  // The engine's own advice for these is a foreground retry, which Ditto refuses.
  if (POINTER_TOOLS.has(name) && /foreground/i.test(text))
    adapted.content = [...result.content, { type: "text", text: FRONT_HINT }];
  if (structured?.code === "window_not_key" && !POINTER_TOOLS.has(name))
    adapted.content = [...(result.content ?? []), { type: "text", text: KEY_WINDOW_TEXT }];
  if (structured?.effect === "no_drop")
    adapted.content = [...(result.content ?? []), { type: "text", text: NO_DROP_TEXT }];
  return adapted;
}

async function callEngine(send, name, args) {
  if (name === "get_accessibility_tree") {
    const session = args.session;
    const apps = await callEngine(send, "list_apps", { session });
    const windows = await callEngine(send, "list_windows", { session, on_screen_only: true });
    if (apps.isError) return apps;
    if (windows.isError) return windows;
    return {
      content: [...(apps.content ?? []), ...(windows.content ?? [])],
      structuredContent: { ...apps.structuredContent, ...windows.structuredContent },
    };
  }
  const [engineName, engineArgs] = translate(name, args);
  const writesFile =
    engineArgs.screenshot_out_file !== undefined || engineArgs.debug_image_out !== undefined;
  if (writesFile)
    return {
      isError: true,
      content: [{ type: "text", text: "Computer Use returns pictures and does not write files." }],
      structuredContent: { code: "file_output_refused", effect: "refused" },
    };
  const refusal = pointerRefusal(engineName, engineArgs);
  if (refusal)
    return {
      isError: true,
      content: [{ type: "text", text: refusal }],
      structuredContent: { code: "real_pointer_protected", effect: "refused" },
    };
  return adaptResult(engineName, await send(engineName, engineArgs));
}

module.exports = { buildCatalog, callEngine, pointerRefusal, retiredTool };
