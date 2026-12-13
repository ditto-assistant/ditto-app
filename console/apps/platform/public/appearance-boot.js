/*
 * Applies the stored console appearance before the bundle loads so a themed
 * page never flashes the baked default. Identical in apps/admin and
 * apps/platform; keep both copies and packages/core/src/appearance.ts in sync.
 * The baked defaults come from the <html> attributes in index.html.
 */
(function () {
  var root = document.documentElement;
  var themes = ["carbon", "parchment", "signal", "vermilion", "tide"];
  var preferences = ["system", "light", "dark"];
  var kind = root.getAttribute("data-console-kind") || "developer";
  var theme = root.getAttribute("data-ditto-theme") || "carbon";
  var preference = root.getAttribute("data-ditto-mode-preference") || "system";
  try {
    var raw = localStorage.getItem("ditto:console:" + kind + ":appearance");
    if (raw) {
      var stored = JSON.parse(raw);
      if (stored && themes.indexOf(stored.theme) !== -1) theme = stored.theme;
      if (stored && preferences.indexOf(stored.mode) !== -1) preference = stored.mode;
    }
  } catch {
    // Storage may be unavailable; the baked default still applies.
  }
  var dark =
    preference === "dark" ||
    (preference === "system" &&
      typeof matchMedia === "function" &&
      matchMedia("(prefers-color-scheme: dark)").matches);
  root.setAttribute("data-ditto-theme", theme);
  root.setAttribute("data-ditto-mode", dark ? "dark" : "light");
  root.setAttribute("data-ditto-mode-preference", preference);
  root.style.colorScheme = dark ? "dark" : "light";
})();
