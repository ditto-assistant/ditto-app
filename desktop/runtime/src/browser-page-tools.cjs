"use strict";

/**
 * How Ditto finds and describes things on a web page. The check before a call
 * and the call itself must agree on which element is meant, or a person approves
 * one button and Ditto clicks another, so both use this one copy.
 *
 * `pageTools` is sent to the page as source text: it can use only page globals.
 */
function pageTools() {
  const CONTROLS =
    'a,button,input,textarea,select,summary,[role="button"],[role="link"],[role="textbox"],[role="checkbox"],[role="radio"],[role="switch"],[role="tab"],[role="combobox"],[role="option"],[role="menuitem"],[role="menuitemcheckbox"],[role="menuitemradio"],[contenteditable=""],[contenteditable="true"]';
  const REF = /^(?:g\d+)?e\d+$/;

  /** Null for a frame from another site: the browser keeps its content private. */
  const frameDocument = (el) => {
    if (!/^i?frame$/i.test(el.tagName || "")) return null;
    try {
      return el.contentDocument || null;
    } catch {
      return null;
    }
  };

  let cachedRoots = null;
  /** The document, then every open shadow root and same-site frame inside it. */
  const roots = () => {
    if (cachedRoots) return cachedRoots;
    const found = [document];
    for (let i = 0; i < found.length; i += 1) {
      for (const el of found[i].querySelectorAll?.("*") || []) {
        const inner = el.shadowRoot || frameDocument(el);
        if (inner) found.push(inner);
      }
    }
    cachedRoots = found;
    return found;
  };

  const queryAll = (selector) => roots().flatMap((root) => [...root.querySelectorAll(selector)]);
  const query = (selector) => {
    for (const root of roots()) {
      const el = root.querySelector(selector);
      if (el) return el;
    }
    return null;
  };

  /** An element's box in the top window, which is where clicks are aimed. */
  const box = (el) => {
    const rect = el.getBoundingClientRect();
    let { left, top } = rect;
    let win = el.ownerDocument?.defaultView;
    while (win && win !== window && win.frameElement) {
      const frame = win.frameElement;
      const outer = frame.getBoundingClientRect();
      left += outer.left + frame.clientLeft;
      top += outer.top + frame.clientTop;
      win = win.parent;
    }
    return { left, top, width: rect.width, height: rect.height };
  };

  const isVisible = (el) => {
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return (
      style.visibility !== "hidden" &&
      style.display !== "none" &&
      (rect.width > 0 || rect.height > 0)
    );
  };

  const roleOf = (el) => {
    const explicit = (el.getAttribute("role") || "").trim().toLowerCase();
    if (explicit) return explicit;
    const tag = el.tagName.toLowerCase();
    if (tag === "a" && el.hasAttribute("href")) return "link";
    if (tag === "textarea") return "textbox";
    if (tag === "select") return "combobox";
    if (tag === "input") {
      const type = (el.getAttribute("type") || "text").toLowerCase();
      if (type === "button" || type === "submit" || type === "reset") return "button";
      if (type === "checkbox" || type === "radio") return type;
      return "textbox";
    }
    if (el.isContentEditable) return "textbox";
    return tag;
  };

  /** What a person would call the element. Never what they typed into it. */
  const nameOf = (el) => {
    const aria = (el.getAttribute("aria-label") || "").trim();
    if (aria) return aria;
    const label =
      (el.id && el.getRootNode?.().querySelector?.(`label[for="${CSS.escape(el.id)}"]`)) ||
      el.closest?.("label");
    const labelText = (label?.innerText || "").trim();
    if (labelText) return labelText;
    const type = (el.getAttribute("type") || "").toLowerCase();
    const caption =
      el.tagName === "INPUT" && /^(button|submit|reset)$/.test(type) ? el.getAttribute("value") : "";
    return (
      el.innerText ||
      caption ||
      el.getAttribute("placeholder") ||
      el.getAttribute("title") ||
      el.getAttribute("name") ||
      ""
    ).trim();
  };

  const isSecure = (el) => {
    if (!/^(input|textarea)$/i.test(el?.tagName || "")) return false;
    const type = (el.getAttribute("type") || "").toLowerCase();
    const autocomplete = (el.getAttribute("autocomplete") || "").toLowerCase();
    const name = `${el.getAttribute("name") || ""} ${el.getAttribute("id") || ""}`.toLowerCase();
    return (
      type === "password" ||
      /(current-password|new-password|one-time-code|cc-number|cc-csc|cc-exp)/.test(autocomplete) ||
      /(password|passwd|passcode|otp|2fa|cvv|cvc|card.?number|ssn)/.test(name)
    );
  };

  const sensitiveKind = () => {
    if (
      query(
        'input[autocomplete^="cc-"], input[name*="cardnumber" i], input[name*="cvv" i], input[name*="cvc" i]',
      )
    ) {
      return "payment";
    }
    if (
      query(
        'input[autocomplete="one-time-code"], input[name*="otp" i], input[name*="2fa" i], input[name*="totp" i]',
      )
    ) {
      return "2fa";
    }
    return query('input[type="password"]') ? "login" : "";
  };

  const byRef = (ref) => (ref ? query(`[data-ditto-ref="${CSS.escape(ref)}"]`) : null);

  /** The element whose name is the text, or else the first that contains it. */
  const byName = (elements, wanted, exact) => {
    const text = wanted.toLowerCase();
    const names = elements.map((el) => nameOf(el).toLowerCase());
    const index = names.indexOf(text);
    if (index >= 0) return elements[index];
    return (!exact && elements.find((_el, i) => names[i].includes(text))) || null;
  };

  /** Finds the element a call names: ref, then selector, then role and name, then text. */
  const find = ({ ref, selector, role, name, exact, text }) => {
    let el = byRef(ref);
    if (!el && selector) {
      try {
        el = query(selector);
      } catch {
        // Not a valid selector.
      }
    }
    if (!el && (role || name)) {
      const matches = queryAll(`${CONTROLS},[role],[aria-label]`)
        .filter(isVisible)
        .filter((candidate) => !role || roleOf(candidate) === role);
      el = name ? byName(matches, name, exact) : matches[0] || null;
    }
    if (!el && text && REF.test(text)) el = byRef(text);
    if (!el && text) el = byName(queryAll(CONTROLS).filter(isVisible), text, false);
    return el;
  };

  /** The innermost element at a point, inside shadow roots and same-site frames too. */
  const atPoint = (x, y) => {
    let root = document;
    let left = x;
    let top = y;
    let found = null;
    while (typeof root?.elementFromPoint === "function") {
      const el = root.elementFromPoint(left, top);
      if (!el || el === found) break;
      found = el;
      const inner = frameDocument(el);
      if (inner) {
        const rect = el.getBoundingClientRect();
        left -= rect.left + el.clientLeft;
        top -= rect.top + el.clientTop;
      }
      root = inner || el.shadowRoot;
    }
    return found && !/^(body|html)$/i.test(found.tagName || "") ? found : null;
  };

  /** The element with keyboard focus, inside shadow roots and same-site frames too. */
  const active = () => {
    let el = document.activeElement;
    while (el) {
      const inner = (el.shadowRoot || frameDocument(el))?.activeElement;
      if (!inner) break;
      el = inner;
    }
    return el && !/^(body|html)$/i.test(el.tagName || "") ? el : null;
  };

  /** The page's visible text, then the text of each shadow root and same-site frame. */
  const visibleText = () => {
    const parts = [String(document.body?.innerText || "")];
    const isShown = (el) => Boolean(el) && (!el.checkVisibility || el.checkVisibility());
    for (const root of roots().slice(1)) {
      if (root.body) {
        if (isShown(root.defaultView?.frameElement)) parts.push(root.body.innerText);
      } else if (isShown(root.host)) {
        for (const child of root.children) {
          if (!/^(style|script|template)$/i.test(child.tagName) && isShown(child)) {
            parts.push(child.innerText);
          }
        }
      }
    }
    return parts.filter((part) => part && part.trim()).join("\n");
  };

  /**
   * Every visible control, or on a long page the ones on screen, then those
   * below, then those above. Scrolling brings the rest into the list.
   */
  const controls = (limit) => {
    const all = queryAll(CONTROLS).filter(isVisible);
    if (all.length <= limit) return { listed: all, total: all.length };
    const distance = (el) => {
      const { top, height } = box(el);
      if (top >= window.innerHeight) return top - window.innerHeight + 1;
      return top + height <= 0 ? 1e9 - top : 0;
    };
    const nearest = all
      .map((el, index) => ({ el, index, distance: distance(el) }))
      .sort((a, b) => a.distance - b.distance || a.index - b.index)
      .slice(0, limit)
      .sort((a, b) => a.index - b.index);
    return { listed: nearest.map(({ el }) => el), total: all.length };
  };

  return {
    active,
    atPoint,
    box,
    controls,
    find,
    isSecure,
    nameOf,
    queryAll,
    roleOf,
    sensitiveKind,
    visibleText,
  };
}

/** Wraps a function body that uses `page`, the tools above, for the browser to run. */
function pageScript(body) {
  return `(() => {\nconst page = (${pageTools.toString()})();\n${body}\n})()`;
}

/** What a call's arguments say about the element it means. */
function elementQuery(args = {}) {
  const clean = (value) => (typeof value === "string" ? value.trim() : "");
  return {
    ref: clean(args.ref),
    selector: clean(args.selector),
    role: clean(args.role).toLowerCase(),
    name: typeof args.name === "string" ? args.name.trim() : clean(args.label),
    exact: args.exact === true,
    text: clean(args.target),
  };
}

module.exports = { elementQuery, pageScript };
