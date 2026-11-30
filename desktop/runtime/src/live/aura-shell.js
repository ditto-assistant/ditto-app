(() => {
  const aura = document.getElementById("aura");
  let interactive = false;
  let dragging = null;

  // Slack around the hover zone, wider than the 6px gap between Pixel and the
  // controls pill, so a cursor crossing it keeps the pill open.
  const HOVER_ZONE_SLOP = 12;

  const shown = (el) => !el.closest("[hidden]") && el.getClientRects().length > 0;

  // One box around Pixel, the status card and the controls pill (laid out even
  // while the pill is transparent). Leaving Pixel for the pill crosses empty
  // space that hits nothing; without this zone that drop hid the pill, and a
  // hidden pill takes no pointer events, so it could never be reached.
  const inHoverZone = (x, y) => {
    let left = Infinity;
    let top = Infinity;
    let right = -Infinity;
    let bottom = -Infinity;
    for (const el of aura.querySelectorAll(".aura-hit")) {
      if (!shown(el)) continue;
      const rect = el.getBoundingClientRect();
      left = Math.min(left, rect.left);
      top = Math.min(top, rect.top);
      right = Math.max(right, rect.right);
      bottom = Math.max(bottom, rect.bottom);
    }
    return (
      x >= left - HOVER_ZONE_SLOP &&
      x <= right + HOVER_ZONE_SLOP &&
      y >= top - HOVER_ZONE_SLOP &&
      y <= bottom + HOVER_ZONE_SLOP
    );
  };

  // Transparent corners stay click-through; forwarded mouse moves tell us when
  // the cursor is over Pixel, the status/approval card, or the controls pill.
  const setInteractive = (next) => {
    aura.classList.toggle("hover", next);
    if (next === interactive) return;
    interactive = next;
    window.dittoLive?.setInteractive?.(next);
  };

  document.addEventListener("mousemove", (event) => {
    if (dragging) return;
    // Entering takes a visible target; staying only needs the zone.
    const onTarget = Boolean(event.target?.closest?.(".aura-hit"));
    setInteractive(onTarget || (interactive && inHoverZone(event.clientX, event.clientY)));
  });
  document.addEventListener("mouseleave", () => {
    if (!dragging) setInteractive(false);
  });

  aura.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    const handle = event.target?.closest?.("[data-drag-handle='true']");
    if (!handle) return;
    dragging = { pointerId: event.pointerId, target: handle };
    handle.setPointerCapture?.(event.pointerId);
    window.dittoAura?.drag?.("start");
  });

  aura.addEventListener("pointermove", (event) => {
    if (dragging?.pointerId === event.pointerId) {
      window.dittoAura?.drag?.("move");
    }
  });

  const endDrag = (event) => {
    if (dragging?.pointerId !== event.pointerId) return;
    dragging = null;
    window.dittoAura?.drag?.("end");
  };
  aura.addEventListener("pointerup", endDrag);
  aura.addEventListener("pointercancel", endDrag);

  aura.addEventListener("dblclick", (event) => {
    if (event.target?.closest?.("[data-drag-handle='true']")) {
      window.dittoAura?.action?.("focus-app");
    }
  });
})();
