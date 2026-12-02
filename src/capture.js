const selection = document.getElementById("selection"),
  hint = document.getElementById("hint");
let start,
  box,
  ready = false,
  busy = false;
window.capture.call("load").then((r) => {
  if (r.ok) {
    document.getElementById("screen").src = r.image;
    hint.textContent = `拖动框选 · 松开${r.mode === "pin" ? "置顶到桌面" : "复制到剪贴板"} · Esc 取消`;
    ready = true;
  }
});
function point(event) {
  return {
    x: Math.max(0, Math.min(innerWidth, event.clientX)),
    y: Math.max(0, Math.min(innerHeight, event.clientY)),
  };
}
document.addEventListener("pointerdown", (event) => {
  if (!ready || busy || event.button !== 0) return;
  start = point(event);
  box = null;
  document.body.setPointerCapture(event.pointerId);
});
function updateBox(event) {
  if (!start || busy) return;
  const end = point(event);
  box = {
    x: Math.min(start.x, end.x),
    y: Math.min(start.y, end.y),
    width: Math.abs(start.x - end.x),
    height: Math.abs(start.y - end.y),
  };
  Object.assign(selection.style, {
    display: "block",
    left: box.x + "px",
    top: box.y + "px",
    width: box.width + "px",
    height: box.height + "px",
  });
}
document.addEventListener("pointermove", updateBox);
document.addEventListener("pointerup", async (event) => {
  if (!start || busy) return;
  updateBox(event);
  start = null;
  if (!box || box.width < 2 || box.height < 2) return;
  busy = true;
  hint.textContent = "正在保存截图…";
  try {
    const r = await window.capture.call("select", box);
    if (!r.ok) {
      hint.textContent = r.error || "截图失败，请重试";
      busy = false;
    }
  } catch {
    busy = false;
    hint.textContent = "截图失败，按 Esc 取消后重试";
  }
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !busy) window.capture.call("cancel");
});
document.addEventListener("contextmenu", (event) => {
  event.preventDefault();
  if (!busy) window.capture.call("cancel");
});
