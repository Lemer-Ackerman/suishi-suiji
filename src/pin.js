const $ = (id) => document.getElementById(id);
let zoom = 1;
function status(text) {
  $("status").textContent = text;
  $("status").hidden = !text;
}
async function call(action, payload) {
  const r = await window.pin.call(action, payload);
  if (!r.ok) throw new Error(r.error);
  return r;
}
$("close").onclick = () => call("close");
$("copy").onclick = () =>
  call("copy-image")
    .then(() => status("图片已复制"))
    .catch((e) => status(e.message));
function resize() {
  const p = $("picture");
  p.style.maxWidth = zoom === 1 ? "100%" : "none";
  p.style.maxHeight = zoom === 1 ? "100%" : "none";
  p.style.width = zoom === 1 ? "" : `${p.naturalWidth * zoom}px`;
}
$("plus").onclick = () => {
  zoom = Math.min(4, zoom + 0.25);
  resize();
};
$("minus").onclick = () => {
  zoom = Math.max(0.25, zoom - 0.25);
  resize();
};
$("ocr").onclick = async () => {
  $("ocr").disabled = true;
  status("正在本地识别文字…");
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
  if (e.key === "Escape" && !$("result").open) call("close");
};
call("load")
  .then((r) => {
    document.title = "贴图 · " + r.name;
    $("name").textContent = r.name;
    if (r.image) {
      $("picture").src = r.image;
      return;
    }
    $("picture").remove();
    for (const id of ["ocr", "minus", "plus"]) $(id).hidden = true;
    $("note").hidden = false;
    $("note").textContent = r.text;
    $("copy").title = "复制文字";
    $("copy").setAttribute("aria-label", "复制文字");
    $("copy").onclick = () =>
      call("copy-text", { text: r.text })
        .then(() => status("文字已复制"))
        .catch((e) => status(e.message));
    $("close").setAttribute("aria-label", "关闭便签");
  })
  .catch((e) => status(e.message));
