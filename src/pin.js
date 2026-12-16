const $ = (id) => document.getElementById(id);
let source,
  selection = "",
  drag,
  statusTimer,
  zoom = 1;
function status(text, persistent = false) {
  clearTimeout(statusTimer);
  $("status").textContent = text;
  $("status").hidden = !text;
  if (text && !persistent) statusTimer = setTimeout(() => ($("status").hidden = true), 2200);
}
async function call(action, payload) {
  const r = await window.pin.call(action, payload);
  if (!r.ok) throw new Error(r.error);
  return r;
}
const menu = $("menu");
function hideMenu() {
  menu.hidden = true;
}
document.addEventListener("contextmenu", (event) => {
  if ($("result").open) return;
  event.preventDefault();
  selection = window.getSelection().toString();
  $("copy").textContent = selection ? "复制选中文字" : "复制";
  menu.hidden = false;
  menu.style.left =
    Math.max(0, Math.min(event.clientX, innerWidth - menu.offsetWidth - 4)) +
    "px";
  menu.style.top =
    Math.max(0, Math.min(event.clientY, innerHeight - menu.offsetHeight - 4)) +
    "px";
});
menu.addEventListener("mousedown", (event) => event.preventDefault());
menu.addEventListener("click", hideMenu);
window.addEventListener("blur", hideMenu);
document.addEventListener("pointerdown", (event) => {
  if (menu.contains(event.target) || $("result").open) return;
  hideMenu();
  if (event.button !== 0) return;
  // Preserve normal text selection. Drag a picture or Alt-drag anywhere.
  if (
    event.target.id !== "picture" &&
    !event.altKey &&
    event.target.tagName !== "MAIN"
  )
    return;
  event.preventDefault();
  document.body.setPointerCapture(event.pointerId);
  drag = { x: event.screenX, y: event.screenY };
});
document.addEventListener("pointermove", (event) => {
  if (!drag) return;
  const dx = Math.round(event.screenX - drag.x),
    dy = Math.round(event.screenY - drag.y);
  drag = { x: event.screenX, y: event.screenY };
  if (dx || dy)
    call("move", { dx, dy }).catch(() => {
      drag = null;
    });
});
document.addEventListener("lostpointercapture", () => {
  drag = null;
});
$("picture").addEventListener(
  "wheel",
  (event) => {
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    zoom = Math.max(
      0.25,
      Math.min(4, zoom + (event.deltaY < 0 ? 0.25 : -0.25)),
    );
    $("picture").style.width = zoom * 100 + "%";
    $("picture").style.height = zoom * 100 + "%";
  },
  { passive: false },
);
$("close").onclick = () => call("close");
$("copy").onclick = () =>
  (source === undefined
    ? call("copy-image")
    : call("copy-text", { text: selection || source })
  )
    .then(() => status("已复制"))
    .catch((e) => status(e.message));
$("ocr").onclick = async () => {
  $("ocr").disabled = true;
  status("正在本地识别文字…", true);
  try {
    const r = await call("ocr");
    $("text").value = r.text;
    status(r.text ? "" : "没有识别到文字，请使用更清晰的截图。");
    $("result").showModal();
  } catch (e) {
    status(e.message);
  } finally {
    $("ocr").disabled = false;
  }
};
$("copy-text").onclick = () =>
  call("copy-text", { text: $("text").value })
    .then(() => status("文字已复制"))
    .catch((e) => status(e.message));
$("dismiss").onclick = () => $("result").close();

document.onkeydown = (e) => {
  if (e.key !== "Escape" || $("result").open) return;
  if (!menu.hidden) hideMenu();
  else call("close");
};
call("load")
  .then((r) => {
    document.title = "贴图 · " + r.name;
    if (r.image) {
      $("picture").src = r.image;
      return;
    }
    source = r.text;
    $("picture").remove();
    $("ocr").hidden = true;
    $("note").hidden = false;
    renderNote($("note"), source);
  })
  .catch((e) => status(e.message));
