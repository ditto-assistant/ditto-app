// Reads the text of one app window for Live. Screen frames are small, so a
// normal document is not legible in them.

const MAX_TEXT = 8000;
const MAX_WINDOWS = 12;
const MAX_TITLE = 120;
// Browsers describe their pages only after being asked, and then take a moment.
const PAGE_WAIT_MS = 1200;

const TEXT_ENTRY = new Set(["AXTextArea", "AXTextField", "AXComboBox"]);
const CHROME = /^AX(Menu|MenuBar|MenuBarItem|MenuItem|ScrollBar|ValueIndicator|Splitter)$/;

const str = (value) => (typeof value === "string" ? value.trim() : "");
const clip = (value) => str(value).replace(/\s+/g, " ").slice(0, MAX_TITLE);

// The words in a window, top to bottom, without anything typed in a password box.
function readableText(elements) {
  const lines = [];
  const recent = [];
  for (const item of Array.isArray(elements) ? elements : []) {
    if (!item || typeof item !== "object") continue;
    const role = str(item.role);
    if (CHROME.test(role) || /secure|password/i.test(`${role} ${str(item.subrole)}`)) continue;
    const name = str(item.label) || str(item.title) || str(item.description);
    const value = str(item.value);
    const line =
      TEXT_ENTRY.has(role) && name && value && name !== value ? `${name}: ${value}` : value || name;
    // A link or button repeats the words of the text inside it.
    if (!line || recent.includes(line)) continue;
    recent.push(line);
    if (recent.length > 4) recent.shift();
    lines.push(line);
  }
  return lines.join("\n");
}

// Ordinary windows other than Ditto's own, frontmost first.
function appWindows(result, ownPid) {
  return (result?.structuredContent?.windows ?? [])
    .filter(
      (win) =>
        win &&
        win.pid !== ownPid &&
        !win.kind &&
        [0, 8].includes(win.layer ?? 0) &&
        Number.isInteger(win.pid) &&
        Number.isInteger(win.window_id) &&
        win.is_on_screen !== false &&
        win.on_current_space !== false,
    )
    .sort((a, b) => (b.z_index ?? -Infinity) - (a.z_index ?? -Infinity) || 0);
}

/**
 * Reads the front window, or the first one whose app or title contains `wanted`.
 * `call` performs a computer_* tool, so the Mac's own app rules apply. Never
 * throws for a window that cannot be read: the caller still has the rest.
 */
async function readWindow({ call, ownPid, wanted, describePage, wait }) {
  const windows = appWindows(await call("computer_list_windows", { on_screen_only: true }), ownPid);
  const listed = windows
    .slice(0, MAX_WINDOWS)
    .map((win) => ({ app: clip(win.app_name), title: clip(win.title) }));
  const name = str(wanted).toLowerCase();
  const target = name
    ? windows.find((win) =>
        [win.app_name, win.title].some((text) => str(text).toLowerCase().includes(name)),
      )
    : // Without a stacking order the list says nothing about which one is in front.
      windows.length === 1 || Number.isInteger(windows[0]?.z_index)
      ? windows[0]
      : undefined;
  if (!target)
    return {
      windows: listed,
      textError: name
        ? "No open window matches that name."
        : windows.length
          ? "macOS did not say which window is in front. Name one of these windows."
          : "No app window is open.",
    };
  const found = {
    windows: listed,
    window: { app: clip(target.app_name), title: clip(target.title) },
  };
  const look = async () =>
    (
      await call("computer_get_window_state", {
        pid: target.pid,
        window_id: target.window_id,
        include_screenshot: false,
        // Without this the engine shortens long text.
        full_output: true,
        max_elements: 2000,
        max_depth: 100,
        timeout_ms: 3000,
      })
    ).structuredContent;
  let state = await look();
  const has = (role) => (state?.elements ?? []).some((item) => item?.role === role);
  if (!has("AXWebArea") && !has("AXTextArea") && (await describePage?.(target.pid))) {
    await wait(PAGE_WAIT_MS);
    state = await look();
  }
  const text = readableText(state?.elements);
  if (!text) return { ...found, textError: "This window has no readable text." };
  return {
    ...found,
    text: text.slice(0, MAX_TEXT),
    ...(text.length > MAX_TEXT || state?.truncated === true ? { textTruncated: true } : {}),
  };
}

module.exports = { readWindow, readableText, appWindows };
