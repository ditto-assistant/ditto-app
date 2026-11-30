(() => {
  const aura = document.getElementById("aura");
  let interactive = false;
  let dragging = null;

  // Transparent corners stay click-through; forwarded mouse moves tell us when
  // the cursor is over Pixel, the status/approval card, or the controls pill.
  const setInteractive = (next) => {
    aura.classList.toggle("hover", next);
    if (next === interactive) return;
    interactive = next;
    window.dittoLive?.setInteractive?.(next);
  };

  document.addEventListener("mousemove", (event) => {
    if (!dragging) setInteractive(Boolean(event.target?.closest?.(".aura-hit")));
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
