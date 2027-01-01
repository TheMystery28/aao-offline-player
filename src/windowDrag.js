// A window drag has to begin only once the pointer moves: asking for it on a
// plain click can leave the window manager in move mode after the button is
// already up, with the window following the mouse and counted as unfocused.
const DRAG_THRESHOLD_PX = 4;

export function onDragGesture(element, startDrag, ignoredTarget) {
  let origin = null;
  element.addEventListener("mousedown", (e) => {
    origin = e.buttons === 1 && (!ignoredTarget || e.target !== ignoredTarget) ? e : null;
  });
  element.addEventListener("mouseup", () => { origin = null; });
  element.addEventListener("mousemove", (e) => {
    if (!origin) return;
    if (e.buttons !== 1) { origin = null; return; }
    if (Math.hypot(e.clientX - origin.clientX, e.clientY - origin.clientY) < DRAG_THRESHOLD_PX) return;
    origin = null;
    startDrag();
  });
}
