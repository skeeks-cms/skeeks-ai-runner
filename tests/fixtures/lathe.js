document.querySelectorAll("[data-lathe]").forEach(box => {
  const view = box.querySelector("[data-view]");
  const controls = box.querySelector("[data-controls]");
  const buttons = [...box.querySelectorAll("[data-step]")];
  const notes = [...box.querySelectorAll("[data-note]")];
  const plates = [...box.querySelectorAll("[data-plate]")];
  if (!view || !controls || buttons.length !== 3 || notes.length !== 3 || plates.length !== 2) return;
  let current = 0;
  let start = null;
  const show = index => {
    current = (index + buttons.length) % buttons.length;
    notes.forEach((note, i) => { note.hidden = i !== current; });
    plates.forEach((plate, i) => { plate.hidden = i !== (current === 2 ? 1 : 0); });
    buttons.forEach((button, i) => button.setAttribute("aria-pressed", String(current === i)));
    view.classList.toggle("vh-closeup", current === 1);
  };
  buttons.forEach((button, i) => button.addEventListener("click", () => show(i)));
  box.addEventListener("keydown", event => {
    const keys = new Map([["ArrowLeft",current - 1],["ArrowRight",current + 1],["Home",0],["End",2]]);
    if (!keys.has(event.key)) return;
    event.preventDefault();
    show(keys.get(event.key));
  });
  view.addEventListener("pointerdown", event => {
    start = event.clientX;
    view.setPointerCapture(event.pointerId);
  });
  view.addEventListener("pointerup", event => {
    if (start !== null && Math.abs(start - event.clientX) > 36) show(current + (start > event.clientX ? 1 : -1));
    start = null;
  });
  view.addEventListener("pointercancel", () => { start = null; });
  box.classList.add("vh-ready");
  controls.hidden = false;
  show(0);
});
