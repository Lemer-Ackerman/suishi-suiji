const $ = (id) => document.getElementById(id);
let state, month, pendingShortcut, deletion, toastTimer;
let sending = false,
  navigating = false;
let composerId = null;
let pendingFiles = [],
  attaching = false,
  selectedImage = null,
  imageRequest = 0;
let editing = null,
  savingEdit = false;
async function rememberEdit() {
  const text = $("edit-text").value;
  try {
    await call("edit-draft", { ...editing, text });
    if (editing && $("edit-text").value === text && !savingEdit)
      $("edit-status").textContent = "编辑草稿已保存";
  } catch {
    $("edit-status").textContent =
      "编辑草稿暂时无法保存，请点击“保存修改”后再退出。";
  }
}
const toolPaths = {
  pin: "m16 3 5 5-2 1-4 4v4l-2 2-8-8 2-2h4l4-4z M9 15l-6 6",
  copy: "M9 9h11v11H9z M5 15H4V4h11v1",
  edit: "m15 5 4 4 M4 20l4-1L20 7a2.8 2.8 0 0 0-4-4L4 15z",
  delete: "M3 6h18 M9 6V3h6v3 M5 6l1 15h12l1-15 M10 10v7 M14 10v7",
};
function toolIcon(icon) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", toolPaths[icon]);
  svg.append(path);
  return svg;
}
function toolButton(icon, label, onClick) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "icon-button";
  button.title = label;
  button.setAttribute("aria-label", label);
  button.append(toolIcon(icon));
  button.onclick = onClick;
  return button;
}
function startEdit(entry) {
  editing = {
    date: state.date,
    id: entry.id,
    originalText: entry.text,
    folder: state.folder,
    time: entry.time,
    hasAttachments: !!entry.attachments?.length,
  };
  $("edit-text").value = entry.text;
  $("edit-time").textContent = entry.time || `${state.date} · 未标注时间`;
  $("edit-status").textContent = "";
  $("save-edit").disabled = false;
  $("edit-dialog").showModal();
  $("edit-text").focus();
  $("edit-text").setSelectionRange(entry.text.length, entry.text.length);
}
function restoreEdit(draft) {
  try {
    if (
      !draft ||
      draft.folder !== state.folder ||
      typeof draft.text !== "string" ||
      typeof draft.originalText !== "string" ||
      typeof draft.id !== "string" ||
      !/^\d{4}-\d{2}-\d{2}$/.test(draft.date)
    )
      return;
    editing = draft;
    $("edit-text").value = draft.text;
    $("edit-time").textContent = draft.time || `${draft.date} · 未标注时间`;
    $("edit-status").textContent = "已恢复上次未保存的修改";
    $("save-edit").disabled = !draft.text.trim() && !draft.hasAttachments;
    $("edit-dialog").showModal();
    $("edit-text").focus();
  } catch {
    toast("编辑草稿无法读取，原记录仍保留。", true);
  }
}
function key(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
function parse(date) {
  return new Date(`${date}T12:00:00`);
}
function shortcutLabel(value) {
  return value
    .replaceAll(
      "CommandOrControl",
      navigator.platform.includes("Mac") ? "⌘" : "Ctrl",
    )
    .replaceAll("Command", "⌘")
    .replaceAll("Control", "Ctrl")
    .replaceAll("Super", navigator.platform.includes("Mac") ? "⌘" : "Win")
    .replaceAll("+", " + ");
}
function toast(message, error = false) {
  $("toast").textContent = message;
  $("toast").hidden = false;
  clearTimeout(toastTimer);
  if (!error) toastTimer = setTimeout(() => ($("toast").hidden = true), 2800);
}
async function call(action, payload) {
  try {
    const result = await window.daynote.call(action, payload);
    if (!result.ok) throw new Error(result.error || "操作未完成。");
    return result;
  } catch (e) {
    toast(e.message, true);
    throw e;
  }
}
function closeMenu() {
  $("menu").hidden = true;
  $("more").setAttribute("aria-expanded", "false");
}
function resizeComposer() {
  $("editor").style.height = "auto";
  $("editor").style.height = Math.min($("editor").scrollHeight, 140) + "px";
  $("send").disabled =
    sending || attaching || (!$("editor").value.trim() && !pendingFiles.length);
  $("attach-file").disabled = $("paste-image").disabled = sending || attaching;
}
function renderCalendar() {
  $("month-label").textContent =
    `${month.getFullYear()} 年 ${month.getMonth() + 1} 月`;
  $("calendar-days").replaceChildren();
  const first = new Date(month.getFullYear(), month.getMonth(), 1, 12);
  first.setDate(first.getDate() - ((first.getDay() + 6) % 7));
  for (let i = 0; i < 42; i++) {
    const date = new Date(first);
    date.setDate(first.getDate() + i);
    const dateKey = key(date);
    const button = document.createElement("button");
    button.textContent = date.getDate();
    button.dataset.date = dateKey;
    button.setAttribute(
      "aria-label",
      `${dateKey}${state.dates.includes(dateKey) ? " 有记录" : ""}${state.draftDates.includes(dateKey) ? " 有未发送草稿" : ""}`,
    );
    button.setAttribute("aria-pressed", String(dateKey === state.date));
    if (date.getMonth() !== month.getMonth()) button.classList.add("outside");
    if (dateKey === state.date) button.classList.add("selected");
    if (dateKey === state.today) button.classList.add("today");
    if (state.dates.includes(dateKey)) button.classList.add("has-note");
    if (state.draftDates.includes(dateKey)) button.classList.add("has-draft");
    button.onclick = () => select(dateKey);
    $("calendar-days").append(button);
  }
}
function askDelete(entry) {
  closeMenu();
  deletion = { date: state.date, ...(entry ? { id: entry.id } : {}) };
  $("delete-title").textContent = entry
    ? "删除这条记录？"
    : "删除当天全部记录？";
  $("delete-description").textContent = entry
    ? entry.text
    : `即将删除 ${state.date} 的全部 ${state.entries.length} 条记录及对应文本文件。`;
  $("delete-dialog").showModal();
  $("cancel-delete").focus();
}
function pinButton(action, payload, label) {
  const button = toolButton("pin", label, () =>
    call(action, payload).catch(() => {}),
  );
  button.classList.add("quick-pin");
  return button;
}
function renderMessages() {
  const list = $("messages");
  list.replaceChildren();
  for (const entry of state.entries) {
    const article = document.createElement("article");
    article.className = "message";
    article.dataset.id = entry.id;
    if (entry.time) {
      const time = document.createElement("time");
      time.className = "message-time";
      time.textContent = entry.time.slice(11, 19);
      time.dateTime = entry.time.replace(" ", "T");
      time.title = entry.time;
      article.append(time);
    }
    const bubble = document.createElement("div");
    bubble.className = "bubble";
    renderNote(bubble, entry.text);
    if (entry.text) article.append(bubble);
    const soloImage =
      !entry.text.trim() &&
      entry.files?.length === 1 &&
      entry.files[0].image &&
      !entry.files[0].missing;
    if (entry.files?.length) {
      const files = document.createElement("div");
      files.className = "entry-files";
      for (const file of entry.files)
        files.append(fileCard(file, false, !soloImage));
      article.append(files);
    }
    const controls = document.createElement("div");
    controls.className = "message-tools";
    const copy = toolButton("copy", "复制这条记录", () =>
      (entry.text.trim() || !entry.files?.length
        ? call("copy", { text: entry.text })
        : call("copy-attachments", { ids: entry.files.map((file) => file.id) })
      )
        .then(() => toast("已复制"))
        .catch(() => {}),
    );
    const edit = toolButton("edit", "编辑这条记录", () => startEdit(entry));
    const remove = toolButton("delete", "删除这条记录", () => askDelete(entry));
    remove.classList.add("danger");
    controls.append(copy, edit);
    if (entry.text.trim())
      controls.append(
        pinButton("pin-text", { text: entry.text }, "文字贴到屏幕"),
      );
    else if (soloImage)
      controls.append(
        pinButton("attachment-pin", { id: entry.files[0].id }, "图片贴到屏幕"),
      );
    controls.append(remove);
    article.append(controls);
    list.append(article);
  }
  $("empty-state").hidden = state.entries.length > 0;
  $("copy-all").disabled = $("delete-all").disabled = !state.entries.length;
  list.scrollTop = list.scrollHeight;
}
function apply(next) {
  const changed = state && state.date !== next.date;
  if (!state || changed) {
    $("editor").value = next.draft?.text || "";
    composerId = next.draft?.id || null;
    pendingFiles = next.draft?.files || [];
  }
  if (changed) {
    $("delete-dialog").close();
  }
  state = next;
  const date = parse(state.date);
  month = new Date(date.getFullYear(), date.getMonth(), 1, 12);
  $("page-title").textContent =
    state.date === state.today
      ? "随时 · 随记"
      : `${date.getMonth() + 1}月${date.getDate()}日 · 往日记录`;
  $("menu-date").textContent =
    `${state.date}${state.date === state.today ? " · 今天" : ""}`;
  $("pin").setAttribute("aria-pressed", String(state.pinned));
  $("pin-label").textContent = state.pinned ? "取消窗口置顶" : "窗口置顶";
  $("capture-copy-hint").textContent = shortcutLabel(state.captureShortcut);
  $("capture-pin-hint").textContent = shortcutLabel(state.pinCaptureShortcut);
  $("shortcut-hint").textContent = state.shortcutActive
    ? shortcutLabel(state.shortcut)
    : "快捷键待设置";
  $("folder-path").textContent = state.folder;
  $("start-on-login").checked = state.startOnLogin;
  $("start-on-login").disabled = !state.startupSupported;
  $("startup-help").textContent = state.startupSupported
    ? "登录电脑后在后台待命，按快捷键随时唤出。"
    : "安装正式版本后可设置开机启动。";
  renderMessages();
  renderCalendar();
  renderPendingFiles();
  resizeComposer();
  $("compose-help").textContent =
    $("editor").value.trim() || pendingFiles.length
      ? "草稿已保存 · Enter 发送 · Shift + Enter 换行"
      : "Enter 发送 · Shift + Enter 换行";
  if (state.error) toast(state.error, true);
}
async function select(date) {
  if (navigating || sending || attaching) return;
  navigating = true;
  try {
    const result = await call("select", { date });
    apply(result.state);
    $("calendar-dialog").close();
    $("editor").focus();
  } catch {
  } finally {
    navigating = false;
  }
}
function run(action, payload) {
  return call(action, payload)
    .then((result) => {
      if (result.state) apply(result.state);
    })
    .catch(() => {});
}
$("composer").onsubmit = async (event) => {
  event.preventDefault();
  if (
    sending ||
    attaching ||
    !state ||
    (!$("editor").value.trim() && !pendingFiles.length)
  )
    return;
  const text = $("editor").value,
    date = state.date,
    id = composerId || crypto.randomUUID();
  composerId = id;
  sending = true;
  $("editor").readOnly = true;
  resizeComposer();
  try {
    const result = await call("send", {
      date,
      text,
      id,
      attachments: pendingFiles.map((file) => file.id),
    });
    if (state.date === date && $("editor").value === text) {
      $("editor").value = "";
      composerId = null;
      pendingFiles = [];
    }
    apply(result.state);
    toast(`已保存到 ${date}`);
  } catch {
  } finally {
    sending = false;
    $("editor").readOnly = false;
    resizeComposer();
    $("editor").focus();
  }
};
async function saveComposer() {
  resizeComposer();
  if (!state) return;
  composerId ||= crypto.randomUUID();
  const date = state.date,
    text = $("editor").value,
    id = composerId;
  $("compose-help").textContent = "正在保存草稿…";
  return call("draft", {
    date,
    text,
    id,
    attachments: pendingFiles.map((file) => file.id),
  })
    .then(() => {
      const dates = new Set(state.draftDates);
      if (text.trim() || pendingFiles.length) dates.add(date);
      else dates.delete(date);
      state.draftDates = [...dates];
      if (state.date === date && $("editor").value === text)
        $("compose-help").textContent =
          text.trim() || pendingFiles.length
            ? "草稿已保存 · Enter 发送 · Shift + Enter 换行"
            : "Enter 发送 · Shift + Enter 换行";
    })
    .catch(() => {
      $("compose-help").textContent = "草稿保存失败，请暂时不要退出";
    });
}
$("editor").addEventListener("input", saveComposer);
$("editor").addEventListener("keydown", (event) => {
  if (
    event.key === "Enter" &&
    !event.shiftKey &&
    !event.isComposing &&
    event.keyCode !== 229
  ) {
    event.preventDefault();
    $("composer").requestSubmit();
  }
});
$("more").onclick = () => {
  $("menu").hidden = !$("menu").hidden;
  $("more").setAttribute("aria-expanded", String(!$("menu").hidden));
};
document.addEventListener("click", (event) => {
  if (!event.target.closest("#menu") && !event.target.closest("#more"))
    closeMenu();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") closeMenu();
});
$("calendar-toggle").onclick = () => {
  closeMenu();
  renderCalendar();
  $("calendar-dialog").showModal();
};
$("close-calendar").onclick = () => $("calendar-dialog").close();
$("prev-month").onclick = () => {
  month.setMonth(month.getMonth() - 1);
  renderCalendar();
};
$("next-month").onclick = () => {
  month.setMonth(month.getMonth() + 1);
  renderCalendar();
};
$("today").onclick = () => select(state.today);
$("pin").onclick = () => {
  closeMenu();
  run("pin");
};
$("hide").onclick = () => {
  closeMenu();
  run("hide");
};
$("copy-all").onclick = () => {
  closeMenu();
  call("copy", { text: state.entries.map((e) => e.text).join("\n\n") })
    .then(() => toast("已复制当天全部记录"))
    .catch(() => {});
};
$("delete-all").onclick = () => askDelete();
$("edit-text").oninput = () => {
  $("save-edit").disabled =
    savingEdit || (!$("edit-text").value.trim() && !editing?.hasAttachments);
  rememberEdit();
};
async function cancelEdit() {
  if (savingEdit) return;
  try {
    await call("clear-edit-draft");
    $("edit-dialog").close();
  } catch (error) {
    $("edit-status").textContent = error.message;
  }
}
$("cancel-edit").onclick = cancelEdit;
$("edit-dialog").addEventListener("cancel", (event) => {
  event.preventDefault();
  cancelEdit();
});
$("edit-dialog").addEventListener("close", () => {
  editing = null;
  $("edit-text").value = "";
});
$("edit-text").onkeydown = (event) => {
  if (
    event.key === "Enter" &&
    (event.ctrlKey || event.metaKey) &&
    !event.isComposing &&
    event.keyCode !== 229
  ) {
    event.preventDefault();
    $("edit-form").requestSubmit();
  }
};
$("edit-form").onsubmit = async (event) => {
  event.preventDefault();
  if (
    !editing ||
    savingEdit ||
    (!$("edit-text").value.trim() && !editing?.hasAttachments)
  )
    return;
  savingEdit = true;
  $("save-edit").disabled = $("cancel-edit").disabled = true;
  $("edit-text").readOnly = true;
  $("edit-status").textContent = "正在保存…";
  const scrollTop = $("messages").scrollTop;
  try {
    const result = await call("edit", {
      ...editing,
      text: $("edit-text").value,
    });
    apply(result.state);
    $("messages").scrollTop = scrollTop;
    $("edit-dialog").close();
    toast("修改已保存");
  } catch (error) {
    $("edit-status").textContent = error.message;
  } finally {
    savingEdit = false;
    $("edit-text").readOnly = false;
    $("cancel-edit").disabled = false;
    $("save-edit").disabled =
      !$("edit-text").value.trim() && !editing?.hasAttachments;
  }
};
$("cancel-delete").onclick = () => $("delete-dialog").close();
$("confirm-delete").onclick = async () => {
  $("confirm-delete").disabled = true;
  try {
    const result = await call("delete", deletion);
    apply(result.state);
    $("delete-dialog").close();
    toast("记录已删除");
  } catch {
  } finally {
    $("confirm-delete").disabled = false;
  }
};
$("settings").onclick = () => {
  closeMenu();
  pendingShortcut = state.shortcut;
  for (const [id, key] of [
    ["capture-shortcut-input", "captureShortcut"],
    ["pin-capture-shortcut-input", "pinCaptureShortcut"],
  ]) {
    $(id).dataset.value = state[key];
    $(id).value = shortcutLabel(state[key]);
  }
  $("shortcut-input").value = shortcutLabel(pendingShortcut);
  $("settings-status").textContent =
    state.shortcutActive &&
    Object.values(state.captureActive || {}).every(Boolean)
      ? ""
      : "当前快捷键不可用，请重新设置。";
  $("settings-dialog").showModal();
};
$("close-settings").onclick = () => $("settings-dialog").close();
function recordShortcut(event) {
  if (
    event.key === "Tab" &&
    !event.ctrlKey &&
    !event.altKey &&
    !event.metaKey &&
    !event.shiftKey
  )
    return;
  if (event.key === "Escape") return;
  event.preventDefault();
  const parts = [];
  if (event.ctrlKey) parts.push("Control");
  if (event.altKey) parts.push("Alt");
  if (event.shiftKey) parts.push("Shift");
  if (event.metaKey)
    parts.push(navigator.platform.includes("Mac") ? "Command" : "Super");
  if (!parts.length || ["Control", "Alt", "Shift", "Meta"].includes(event.key))
    return;
  const aliases = {
    Space: "Space",
    ArrowUp: "Up",
    ArrowDown: "Down",
    ArrowLeft: "Left",
    ArrowRight: "Right",
  };
  const pressed =
    aliases[event.code] || event.code.replace(/^Key/, "").replace(/^Digit/, "");
  if (
    !/^(?:[A-Z0-9]|Space|F(?:[1-9]|1[0-9]|2[0-4])|Enter|Tab|Up|Down|Left|Right|Home|End|PageUp|PageDown|Backspace|Delete)$/.test(
      pressed,
    )
  )
    return;
  parts.push(pressed);
  const value = parts.join("+");
  if (event.currentTarget.id === "shortcut-input") pendingShortcut = value;
  event.currentTarget.dataset.value = value;
  event.currentTarget.value = shortcutLabel(value);
}
for (const id of [
  "shortcut-input",
  "capture-shortcut-input",
  "pin-capture-shortcut-input",
])
  $(id).addEventListener("keydown", recordShortcut);
$("reset-shortcut").onclick = () => {
  pendingShortcut = "Shift+Space";
  $("shortcut-input").value = shortcutLabel(pendingShortcut);
};
$("save-shortcut").onclick = async () => {
  try {
    const result = await call("shortcut", { shortcut: pendingShortcut });
    apply(result.state);
    $("settings-status").textContent = "快捷键已保存";
  } catch (e) {
    $("settings-status").textContent = e.message;
  }
};
$("open-folder").onclick = () => run("folder");
$("start-on-login").onchange = async () => {
  const enabled = $("start-on-login").checked;
  $("start-on-login").disabled = true;
  try {
    const result = await call("startup", { enabled });
    apply(result.state);
    $("settings-status").textContent = enabled
      ? "已开启，下次登录电脑时生效"
      : "已关闭开机自动启动";
  } catch (e) {
    $("start-on-login").checked = state.startOnLogin;
    $("settings-status").textContent = e.message;
  } finally {
    $("start-on-login").disabled = !state.startupSupported;
  }
};
$("change-folder").onclick = async () => {
  $("change-folder").disabled = true;
  try {
    const result = await call("change-folder");
    if (result.state) {
      apply(result.state);
      $("settings-status").textContent = "保存位置已更换，已有记录已复制。";
    }
  } catch (e) {
    $("settings-status").textContent = e.message;
  } finally {
    $("change-folder").disabled = false;
  }
};
$("quit").onclick = () => run("quit");
window.daynote.onState((next) => {
  const flipped = state && next.today !== state.today;
  apply(next);
  if (flipped) {
    $("calendar-dialog").close();
    toast("凌晨 4 点，已翻开新的一页");
  }
});
window.daynote.onStatus((status) => toast(status.message, status.error));
call("load")
  .then((result) => {
    apply(result.state);
    $("editor").disabled = false;
    if (result.state.draft) toast("已恢复上次未发送的内容");
    $("editor").focus();
    restoreEdit(result.editDraft);
  })
  .catch(() => {});

function fileSize(bytes) {
  if (!Number.isFinite(bytes)) return "";
  return bytes < 1024 * 1024
    ? `${Math.ceil(bytes / 1024)} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
function fileCard(file, pending = false, inlinePin = false) {
  const card = document.createElement("div");
  card.className = "file-card";
  const button = document.createElement("button");
  button.type = "button";
  button.className = "file-open";
  button.setAttribute(
    "aria-label",
    `${file.image ? "查看图片" : "显示文件"}：${file.name}`,
  );
  if (file.image && !file.missing) {
    const image = document.createElement("img");
    image.src = file.preview;
    image.alt = file.name;
    image.loading = "lazy";
    button.append(image);
  } else {
    const icon = document.createElement("span");
    icon.className = "file-symbol";
    icon.textContent = "▤";
    button.append(icon);
  }
  const label = document.createElement("span");
  label.className = "file-name";
  label.textContent = file.name;
  const detail = document.createElement("small");
  detail.textContent = file.missing ? "文件缺失" : fileSize(file.size);
  button.append(label, detail);
  button.disabled = !!file.missing;
  button.onclick = () =>
    file.image ? openImage(file) : run("attachment-reveal", { id: file.id });
  card.append(button);
  if (inlinePin && file.image && !file.missing)
    card.append(pinButton("attachment-pin", { id: file.id }, "图片贴到屏幕"));
  if (pending) {
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "remove-file";
    remove.textContent = "×";
    remove.title = "移除附件";
    remove.setAttribute("aria-label", `移除附件：${file.name}`);
    remove.disabled = attaching || sending;
    remove.onclick = async () => {
      pendingFiles = pendingFiles.filter((item) => item.id !== file.id);
      renderPendingFiles();
      resizeComposer();
      await saveComposer();
    };
    card.append(remove);
  }
  return card;
}
function renderPendingFiles() {
  $("attachment-drafts").replaceChildren(
    ...pendingFiles.map((file) => fileCard(file, true)),
  );
  $("attachment-drafts").hidden = !pendingFiles.length;
}
async function attach(action, files) {
  if (!state || attaching || sending) return;
  attaching = true;
  composerId ||= crypto.randomUUID();
  const payload = {
    date: state.date,
    id: composerId,
    text: $("editor").value,
    attachments: pendingFiles.map((file) => file.id),
  };
  $("editor").readOnly = true;
  resizeComposer();
  renderPendingFiles();
  $("attachment-hint").textContent = "正在保存附件…";
  try {
    const result = files
      ? await window.daynote.importFiles(files, payload)
      : await call(action, payload);
    if (!result.ok) throw new Error(result.error);
    if (result.canceled) return;
    if (state.date === payload.date) {
      pendingFiles = result.draft.files;
      $("compose-help").textContent =
        "草稿已保存 · Enter 发送 · Shift + Enter 换行";
      state.draftDates = [...new Set([...state.draftDates, payload.date])];
      renderCalendar();
    } else toast(`附件已保存到 ${payload.date} 的草稿，请在日历中查看。`);
  } catch (error) {
    toast(error.message, true);
  } finally {
    attaching = false;
    $("editor").readOnly = false;
    $("attachment-hint").textContent = "可拖入文件，或粘贴截图";
    renderPendingFiles();
    resizeComposer();
  }
}
$("attach-file").onclick = () => attach("attach-pick");
$("paste-image").onclick = () => attach("attach-clipboard");
$("editor").addEventListener("paste", (event) => {
  if (
    [...event.clipboardData.items].some((item) =>
      item.type.startsWith("image/"),
    )
  ) {
    event.preventDefault();
    attach("attach-clipboard");
  }
});
document.addEventListener("dragover", (event) => {
  if ([...event.dataTransfer.types].includes("Files")) event.preventDefault();
});
document.addEventListener("drop", (event) => {
  if (!event.dataTransfer.files.length) return;
  event.preventDefault();
  if (document.querySelector("dialog[open]")) {
    toast("请先关闭弹窗，再添加文件。");
    return;
  }
  attach("attach-drop", [...event.dataTransfer.files]);
});
function openImage(file) {
  selectedImage = file;
  imageRequest++;
  $("image-title").textContent = file.name;
  $("image-preview").src = file.preview;
  $("image-status").textContent = "";
  $("ocr-result").hidden = true;
  $("ocr-text").value = "";
  $("image-ocr").disabled = false;
  $("image-dialog").showModal();
}
$("close-image").onclick = () => $("image-dialog").close();
$("image-dialog").addEventListener("close", () => {
  imageRequest++;
});
$("image-pin").append(toolIcon("pin"));
$("image-pin").onclick = () =>
  call("attachment-pin", { id: selectedImage.id })
    .then(() => {
      $("image-status").textContent =
        "拖动图片可移动，右键可复制、提取文字或关闭。";
    })
    .catch((e) => {
      $("image-status").textContent = e.message;
    });
$("image-copy").onclick = () =>
  call("attachment-copy", { id: selectedImage.id })
    .then(() => {
      $("image-status").textContent = "图片已复制";
    })
    .catch((e) => {
      $("image-status").textContent = e.message;
    });
$("image-ocr").onclick = async () => {
  const request = ++imageRequest,
    id = selectedImage.id;
  $("image-ocr").disabled = true;
  $("image-status").textContent = "正在本地识别中英文，请稍候…";
  try {
    const result = await call("attachment-ocr", { id });
    if (request !== imageRequest) return;
    $("ocr-text").value = result.text;
    $("ocr-result").hidden = false;
    $("image-status").textContent = result.text
      ? "识别完成"
      : "没有识别到文字，请换一张更清晰的图片。";
  } catch (error) {
    if (request === imageRequest) $("image-status").textContent = error.message;
  } finally {
    if (request === imageRequest) $("image-ocr").disabled = false;
  }
};
$("ocr-copy").onclick = () =>
  call("copy", { text: $("ocr-text").value })
    .then(() => {
      $("image-status").textContent = "文字已复制";
    })
    .catch(() => {});
$("ocr-insert").onclick = async () => {
  if (!state || sending || attaching || !$("ocr-text").value.trim()) return;
  $("editor").value += ($("editor").value ? "\n" : "") + $("ocr-text").value;
  $("image-dialog").close();
  await saveComposer();
  resizeComposer();
  $("editor").focus();
};

$("reset-capture-shortcuts").onclick = () => {
  for (const [id, value] of [
    ["capture-shortcut-input", "Control+Alt+A"],
    ["pin-capture-shortcut-input", "Control+Alt+S"],
  ]) {
    $(id).dataset.value = value;
    $(id).value = shortcutLabel(value);
  }
};
$("save-capture-shortcuts").onclick = async () => {
  try {
    for (const [id, key] of [
      ["capture-shortcut-input", "captureShortcut"],
      ["pin-capture-shortcut-input", "pinCaptureShortcut"],
    ]) {
      const result = await call("capture-shortcut", {
        key,
        shortcut: $(id).dataset.value,
      });
      apply(result.state);
    }
    $("settings-status").textContent = "截图快捷键已保存";
  } catch (error) {
    $("settings-status").textContent = error.message;
  }
};
$("capture-copy").onclick = () => {
  closeMenu();
  run("capture", { mode: "copy" });
};
$("capture-pin").onclick = () => {
  closeMenu();
  run("capture", { mode: "pin" });
};
