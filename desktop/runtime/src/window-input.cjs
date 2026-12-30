// Turns a point on the screen into input for the window under it. Shared by
// Live and the remote live view. The real mouse pointer never moves, so every
// action is aimed at one window, which is brought forward first when needed.

const MENU_LAYER = 101;
const contains = (b, p) =>
  p.x >= b.x && p.y >= b.y && p.x < b.x + b.width && p.y < b.y + b.height;

function readBounds(raw) {
  if (!raw || typeof raw !== "object") return null;
  const bounds = {
    x: Number(raw.x ?? raw.left),
    y: Number(raw.y ?? raw.top),
    width: Number(raw.width ?? raw.w),
    height: Number(raw.height ?? raw.h),
  };
  return Object.values(bounds).every(Number.isFinite) && bounds.width > 0 && bounds.height > 0
    ? bounds
    : null;
}

// Usable on-screen windows, frontmost first.
function visibleWindows(result) {
  return (result?.structuredContent?.windows ?? [])
    .filter((win) => win && win.is_on_screen !== false && win.on_current_space !== false)
    .map((win) => ({
      pid: Number(win.pid),
      window_id: Number(win.window_id ?? win.windowId ?? win.id),
      layer: Number(win.layer ?? 0),
      z: Number.isFinite(win.z_index) ? win.z_index : 0,
      bounds: readBounds(win.bounds ?? win.frame ?? win.rect),
    }))
    .filter(
      (win) =>
        win.bounds &&
        Number.isInteger(win.pid) &&
        win.pid > 0 &&
        Number.isInteger(win.window_id) &&
        win.window_id > 0,
    )
    .sort((a, b) => b.z - a.z);
}

// Window-local points, plus the size they are measured in. The engine scales
// them into its own screenshot, whatever size that has.
function localPoint(win, point) {
  return { x: point.x - win.bounds.x, y: point.y - win.bounds.y };
}
function pointSpace(win) {
  return { width: Math.round(win.bounds.width), height: Math.round(win.bounds.height) };
}

// An open menu belongs to the front app but is not one of its normal windows:
// press the item under the point instead of sending a click through the menu.
async function menuItemAt(call, front, point) {
  const own = visibleWindows(await call("computer_list_windows", { pid: front.pid }));
  if (!own.some((win) => win.layer >= MENU_LAYER && contains(win.bounds, point))) return null;
  const state = await call("computer_get_window_state", {
    pid: front.pid,
    window_id: front.window_id,
    include_screenshot: false,
    tree_format: "elements",
  });
  const items = (state.structuredContent?.elements ?? []).filter((element) => {
    const frame = readBounds(element.frame);
    return element.role === "AXMenuItem" && element.element_token && frame && contains(frame, point);
  });
  return { item: items.at(-1) ?? null };
}

/**
 * act({ call, front, windows, point, action }) sends one action.
 * `call` performs a computer_* tool and must throw on failure. `action` maps
 * (toLocal, common) to [tool, args]. Returns the tool's result.
 */
async function actInWindow({ call, windows, target, point, action, menus = false }) {
  const front = windows.find((win) => win.layer === 0);
  if (menus && front) {
    const menu = await menuItemAt(call, front, point);
    if (menu) {
      if (!menu.item) throw new Error("That spot in the menu cannot be pressed. Pick a menu item.");
      return call("computer_click", {
        pid: front.pid,
        window_id: front.window_id,
        element_token: menu.item.element_token,
      });
    }
  }
  if (front?.window_id !== target.window_id)
    await call("computer_bring_to_front", { pid: target.pid, window_id: target.window_id });
  // The engine maps points only onto a window this session has just seen.
  await call("computer_get_window_state", {
    pid: target.pid,
    window_id: target.window_id,
    include_accessibility_tree: false,
  });
  const [name, args] = action((at) => localPoint(target, at));
  return call(name, {
    pid: target.pid,
    window_id: target.window_id,
    coordinate_space: pointSpace(target),
    ...args,
  });
}

module.exports = { actInWindow, contains, visibleWindows };
