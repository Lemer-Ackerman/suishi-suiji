const {
  app,
  BrowserWindow,
  ipcMain,
  globalShortcut,
  Tray,
  Menu,
  nativeImage,
  shell,
  clipboard,
  powerMonitor,
  dialog,
  protocol,
} = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { isTrustedPage } = require("./security.cjs");
const {
  NoteStore,
  DraftStore,
  validId,
  noteDay,
  validDate,
  atomicWrite,
  MAX_BYTES,
  copyNotes,
} = require("./core.cjs");
const { parseEntries, serializeEntries, newEntry } = require("./entries.cjs");
const imageClipboard = require("./image-clipboard.cjs");
const {
  AttachmentStore,
  attachmentIds,
  MAX_ATTACHMENTS,
} = require("./attachments.cjs");
const {
  recognize,
  createPin,
  setupPins,
  closePins,
} = require("./image-tools.cjs");
protocol.registerSchemesAsPrivileged([
  {
    scheme: "suishi-asset",
    privileges: { standard: true, secure: true, supportFetchAPI: true },
  },
]);
const { setupCapture, startCapture, cancelCapture } = require("./capture.cjs");
const { createStartup } = require("./startup.cjs");
// Keep the original data directory when changing the display name.
const dataRoot = path.join(app.getPath("appData"), "Daynote");
fs.mkdirSync(dataRoot, { recursive: true });
app.setPath("userData", dataRoot);
app.setName("随时 · 随记");
if (process.platform === "win32") app.setAppUserModelId("com.lemer.daynote");
if (!app.isPackaged && process.env.DAYNOTE_TEST_DATA)
  app.setPath("userData", process.env.DAYNOTE_TEST_DATA);
const now = () =>
  new Date(
    !app.isPackaged && process.env.DAYNOTE_TEST_NOW
      ? process.env.DAYNOTE_TEST_NOW
      : Date.now(),
  );
let win,
  tray,
  store,
  draftStore,
  attachments,
  settingsFile,
  editDraftFile,
  activeDate,
  currentDay,
  rolloverTimer,
  startup;
const startHidden = process.argv.includes("--hidden");
let quitting = false;
let shortcutActive = false;
let settings = {
  shortcut: "Shift+Space",
  captureShortcut: "Control+Alt+A",
  pinCaptureShortcut: "Control+Alt+S",
};
const captureActive = {};
let lastError = "";
const pageFile = path.join(__dirname, "index.html");
function readEditDraft() {
  try {
    return JSON.parse(fs.readFileSync(editDraftFile, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") lastError = "编辑草稿无法读取，原记录仍保留。";
    return null;
  }
}
function clearEditDraft() {
  try {
    fs.unlinkSync(editDraftFile);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

function status(message, error = false) {
  lastError = error ? message : "";
  if (win && !win.isDestroyed())
    win.webContents.send("daynote:status", { message, error });
}
function snapshot() {
  const text = store.read(activeDate);
  return {
    date: activeDate,
    today: currentDay,
    entries: parseEntries(text).map((entry) => ({
      ...entry,
      files: (entry.attachments || []).map((id) => attachments.view(id)),
    })),
    draft: decorateDraft(readDraft(activeDate)),
    draftDates: draftStore.list().filter((date) => readDraft(date)),
    dates: store.list(),
    pinned: win.isAlwaysOnTop(),
    shortcut: settings.shortcut,
    shortcutActive,
    captureShortcut: settings.captureShortcut,
    pinCaptureShortcut: settings.pinCaptureShortcut,
    captureActive,
    startOnLogin: startup.enabled(),
    startupSupported: startup.supported,
    folder: store.root,
    error: lastError,
  };
}
function decorateDraft(draft) {
  return draft
    ? {
        ...draft,
        files: (draft.attachments || []).map((id) => attachments.view(id)),
      }
    : null;
}
function readDraft(date) {
  const draft = draftStore.read(date);
  // A message committed before a crash is authoritative over its leftover draft.
  if (
    draft &&
    parseEntries(store.read(date)).some((entry) => entry.id === draft.id)
  )
    return null;
  return draft;
}
function emitState() {
  if (win && !win.isDestroyed())
    win.webContents.send("daynote:state", snapshot());
}
function rollover() {
  const next = noteDay(now());
  if (next === currentDay) return;
  // Read first: if the destination is unreadable, preserve the existing editor.
  store.read(next);
  currentDay = next;
  activeDate = next;
  emitState();
}
function safeRollover() {
  try {
    rollover();
  } catch (e) {
    status(`无法打开新一天：${e.message}`, true);
  }
}
function show() {
  safeRollover();
  win.show();
  if (win.isMinimized()) win.restore();
  win.focus();
}
function hide() {
  win.hide();
}
function toggle() {
  if (win.isVisible() && !win.isMinimized()) hide();
  else show();
}
function registerShortcut(shortcut) {
  try {
    return globalShortcut.register(shortcut, toggle);
  } catch {
    return false;
  }
}
function setShortcut(shortcut) {
  if (
    typeof shortcut !== "string" ||
    shortcut.length > 100 ||
    !/^(?:(?:CommandOrControl|Command|Control|Alt|Shift|Super)\+)+(?:[A-Z0-9]|Space|F(?:[1-9]|1[0-9]|2[0-4])|Enter|Tab|Up|Down|Left|Right|Home|End|PageUp|PageDown|Backspace|Delete)$/.test(
      shortcut,
    )
  )
    throw new Error("请按下包含 Shift、Ctrl、Alt 或 Command 的组合键。");
  if (
    [settings.captureShortcut, settings.pinCaptureShortcut].includes(shortcut)
  )
    throw new Error("此组合键已用于截图，请使用不同的快捷键。");
  if (shortcut === settings.shortcut && shortcutActive) return;
  if (!registerShortcut(shortcut))
    throw new Error("此快捷键已被系统或其他程序占用，请换一个组合键。");
  const old = settings.shortcut;
  try {
    atomicWrite(
      settingsFile,
      JSON.stringify({ ...settings, shortcut }, null, 2),
    );
  } catch (e) {
    globalShortcut.unregister(shortcut);
    throw e;
  }
  if (old !== shortcut && shortcutActive) globalShortcut.unregister(old);
  settings.shortcut = shortcut;
  shortcutActive = true;
  updateTray();
}
function capture(mode) {
  return startCapture(mode, (message) => status(message));
}
function triggerCapture(mode) {
  capture(mode).catch((error) => {
    show();
    status(error.message, true);
  });
}
function registerCapture(key, value) {
  try {
    return globalShortcut.register(value, () =>
      triggerCapture(key === "captureShortcut" ? "copy" : "pin"),
    );
  } catch {
    return false;
  }
}
function setCaptureShortcut(key, value) {
  if (
    !["captureShortcut", "pinCaptureShortcut"].includes(key) ||
    typeof value !== "string" ||
    value.length > 100 ||
    !/^(?:(?:CommandOrControl|Command|Control|Alt|Shift|Super)\+)+(?:[A-Z0-9]|Space|F(?:[1-9]|1[0-9]|2[0-4])|Enter|Tab|Up|Down|Left|Right|Home|End|PageUp|PageDown|Backspace|Delete)$/.test(
      value,
    )
  )
    throw new Error("请按下带修饰键的组合键。");
  if (
    Object.entries(settings).some(
      ([k, v]) =>
        k !== key &&
        ["shortcut", "captureShortcut", "pinCaptureShortcut"].includes(k) &&
        v === value,
    )
  )
    throw new Error("不同功能不能使用相同的快捷键。");
  if (settings[key] === value && captureActive[key]) return;
  if (!registerCapture(key, value))
    throw new Error("快捷键被系统或其他程序占用，请更换组合键。");
  try {
    atomicWrite(
      settingsFile,
      JSON.stringify({ ...settings, [key]: value }, null, 2),
    );
  } catch (error) {
    globalShortcut.unregister(value);
    throw error;
  }
  if (captureActive[key]) globalShortcut.unregister(settings[key]);
  settings[key] = value;
  captureActive[key] = true;
}
function updateTray() {
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "显示 / 隐藏随时 · 随记", click: toggle },
      {
        label: "窗口置顶",
        type: "checkbox",
        checked: win.isAlwaysOnTop(),
        click: (item) => {
          win.setAlwaysOnTop(item.checked, "floating");
          emitState();
          updateTray();
        },
      },
      { label: "截图复制到剪贴板", click: () => triggerCapture("copy") },
      { label: "截图置顶到桌面", click: () => triggerCapture("pin") },
      { label: "打开笔记文件夹", click: () => shell.openPath(store.root) },
      { type: "separator" },
      { label: "退出随时 · 随记", click: () => app.quit() },
    ]),
  );
}
function createWindow() {
  win = new BrowserWindow({
    width: 390,
    height: 500,
    minWidth: 390,
    minHeight: 500,
    show: false,
    alwaysOnTop: true,
    frame: false,
    backgroundColor: "#f8f7f3",
    title: "随时 · 随记",
    icon: path.join(__dirname, "../build/icon.png"),
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  win.setAlwaysOnTop(true, "floating");
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (event) => event.preventDefault());
  win.webContents.session.setPermissionRequestHandler(
    (_contents, _permission, callback) => callback(false),
  );
  win.on("close", (event) => {
    if (!quitting) {
      event.preventDefault();
      hide();
    }
  });
  win.once("ready-to-show", () => {
    if (!startHidden) show();
  });
  win.loadFile(path.join(__dirname, "index.html"));
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", (_event, argv) => {
    if (win && !argv.includes("--hidden")) show();
  });
  app
    .whenReady()
    .then(async () => {
      startup = createStartup(app);
      settingsFile = path.join(app.getPath("userData"), "settings.json");
      editDraftFile = path.join(app.getPath("userData"), "edit-draft.json");
      try {
        const loaded = JSON.parse(fs.readFileSync(settingsFile, "utf8"));
        for (const key of ["captureShortcut", "pinCaptureShortcut"])
          if (typeof loaded[key] === "string") settings[key] = loaded[key];
        if (typeof loaded.shortcut === "string")
          settings.shortcut = loaded.shortcut;
        if (
          typeof loaded.notesDir === "string" &&
          path.isAbsolute(loaded.notesDir)
        )
          settings.notesDir = loaded.notesDir;
      } catch (e) {
        if (e.code !== "ENOENT")
          lastError = "快捷键设置无法读取，已使用默认快捷键。";
      }
      const defaultDir =
        !app.isPackaged && process.env.DAYNOTE_TEST_DATA
          ? path.join(app.getPath("userData"), "notes")
          : process.platform === "win32"
            ? "D:\\Daynote"
            : path.join(app.getPath("documents"), "Daynote");
      try {
        if (
          !settings.notesDir &&
          process.platform === "win32" &&
          !process.env.DAYNOTE_TEST_DATA &&
          !fs.existsSync("D:\\")
        )
          throw new Error("没有可用的 D 盘");
        store = new NoteStore(settings.notesDir || defaultDir);
        fs.accessSync(store.root, fs.constants.W_OK);
      } catch {
        const picked = await dialog.showOpenDialog({
          title: "默认笔记文件夹不可用，请选择保存位置",
          properties: ["openDirectory", "createDirectory"],
        });
        if (picked.canceled) {
          app.quit();
          return;
        }
        store = new NoteStore(picked.filePaths[0]);
      }
      settings.notesDir = store.root;
      // Let macOS finish folder-access prompts without blocking its UI thread.
      await fs.promises.readdir(store.root);
      atomicWrite(settingsFile, JSON.stringify(settings, null, 2));
      currentDay = activeDate = noteDay(now());
      draftStore = new DraftStore(store.root);
      if (!readDraft(activeDate)) {
        const recovery = draftStore
          .list()
          .map((date) => ({ date, draft: readDraft(date) }))
          .filter((item) => item.draft)
          .sort((a, b) => b.draft.updatedAt - a.draft.updatedAt)[0];
        if (recovery) activeDate = recovery.date;
      }
      attachments = new AttachmentStore(store.root, nativeImage);
      protocol.handle("suishi-asset", (request) => {
        try {
          const url = new URL(request.url);
          if (
            request.method !== "GET" ||
            url.pathname !== "/preview" ||
            url.search ||
            url.hash
          )
            return new Response(null, { status: 404 });
          if (!attachments.info(url.hostname).image)
            return new Response(null, { status: 404 });
          return new Response(
            fs.readFileSync(attachments.safeFile(url.hostname, "preview.png")),
            {
              headers: {
                "Content-Type": "image/png",
                "Cache-Control": "no-store",
              },
            },
          );
        } catch {
          return new Response(null, { status: 404 });
        }
      });
      setupPins();
      setupCapture();
      createWindow();
      shortcutActive = registerShortcut(settings.shortcut);
      for (const key of ["captureShortcut", "pinCaptureShortcut"])
        captureActive[key] = registerCapture(key, settings[key]);
      if (!shortcutActive)
        lastError = "快捷键被占用，请在设置中更换；也可从托盘打开窗口。";
      const icon = nativeImage
        .createFromPath(
          path.join(
            __dirname,
            process.platform === "win32"
              ? "../build/icon.png"
              : "../build/tray.png",
          ),
        )
        .resize({ width: 18, height: 18 });
      if (process.platform === "darwin") icon.setTemplateImage(true);
      tray = new Tray(icon);
      tray.setToolTip("随时 · 随记");
      tray.on("click", toggle);
      updateTray();
      const menu = [
        {
          label: "随时 · 随记",
          submenu: [
            { label: "显示随时 · 随记", click: show },
            {
              label: "退出随时 · 随记",
              accelerator: "CommandOrControl+Q",
              click: () => app.quit(),
            },
          ],
        },
        { role: "editMenu" },
      ];
      Menu.setApplicationMenu(
        process.platform === "darwin" ? Menu.buildFromTemplate(menu) : null,
      );
      ipcMain.handle("daynote:action", async (event, action, payload = {}) => {
        if (
          event.sender !== win.webContents ||
          event.senderFrame !== win.webContents.mainFrame ||
          !isTrustedPage(event.senderFrame.url, pageFile)
        )
          return { ok: false, error: "不允许的请求。" };
        try {
          switch (action) {
            case "load": {
              const editDraft = readEditDraft();
              return { ok: true, state: snapshot(), editDraft };
            }
            case "edit-draft": {
              if (
                !validDate(payload.date) ||
                !validId(payload.id) ||
                payload.folder !== store.root ||
                typeof payload.text !== "string" ||
                typeof payload.originalText !== "string" ||
                Buffer.byteLength(payload.text, "utf8") > MAX_BYTES ||
                Buffer.byteLength(payload.originalText, "utf8") > MAX_BYTES
              )
                throw new Error("编辑草稿格式不正确或超过 1 MB。");
              atomicWrite(
                editDraftFile,
                JSON.stringify({
                  date: payload.date,
                  id: payload.id,
                  folder: store.root,
                  originalText: payload.originalText,
                  hasAttachments: !!payload.hasAttachments,
                  text: payload.text,
                  time: typeof payload.time === "string" ? payload.time : null,
                }),
              );
              return { ok: true };
            }
            case "clear-edit-draft":
              clearEditDraft();
              return { ok: true };
            case "draft":
              draftStore.save(payload.date, {
                id: payload.id,
                text: payload.text,
                attachments: attachmentIds(payload.attachments),
              });
              return { ok: true };
            case "attach-pick":
            case "attach-drop":
            case "attach-clipboard": {
              if (
                !validDate(payload.date) ||
                !validId(payload.id) ||
                typeof payload.text !== "string"
              )
                throw new Error("附件草稿无效。");
              const ids = attachmentIds(payload.attachments);
              const currentAttachments = attachments;
              const currentDrafts = draftStore;
              let paths;
              if (action === "attach-pick") {
                const picked = await dialog.showOpenDialog(win, {
                  title: "添加图片或文件",
                  properties: ["openFile", "multiSelections"],
                });
                if (picked.canceled) return { ok: true, canceled: true };
                paths = picked.filePaths;
              } else if (action === "attach-drop") {
                if (
                  !Array.isArray(payload.paths) ||
                  payload.paths.some(
                    (p) => typeof p !== "string" || !path.isAbsolute(p),
                  )
                )
                  throw new Error("请选择本机文件。");
                paths = payload.paths;
              }
              if (ids.length + (paths ? paths.length : 1) > MAX_ATTACHMENTS)
                throw new Error("每条记录最多添加 10 个附件。");
              const imported = [];
              if (paths) {
                for (const source of paths)
                  imported.push(await currentAttachments.importFile(source));
              } else {
                const image = await imageClipboard.readImage();
                if (image.isEmpty())
                  throw new Error("剪贴板中没有图片，请先截图或复制图片。");
                imported.push(
                  await currentAttachments.importData(
                    image.toPNG(),
                    `截图-${Date.now()}.png`,
                  ),
                );
              }
              const next = { ...payload, attachments: [...ids, ...imported] };
              currentDrafts.save(payload.date, next);
              return {
                ok: true,
                date: payload.date,
                draft: {
                  ...next,
                  files: next.attachments.map((id) =>
                    currentAttachments.view(id),
                  ),
                },
              };
            }
            case "copy-attachments": {
              const ids = attachmentIds(payload.ids);
              if (!ids.length) throw new Error("没有可复制的附件。");
              if (ids.length === 1 && attachments.info(ids[0]).image) {
                await imageClipboard.writeImage(attachments.image(ids[0]));
              } else {
                await require("./file-clipboard.cjs").writeFiles(
                  ids.map((id) => attachments.file(id)),
                );
              }
              return { ok: true };
            }
            case "pin-text":
              if (
                typeof payload.text !== "string" ||
                !payload.text.trim() ||
                Buffer.byteLength(payload.text) > MAX_BYTES
              )
                throw new Error("文字为空或过长。");
              createPin(null, "文字便签", payload.text);
              return { ok: true };
            case "attachment-reveal":
              shell.showItemInFolder(attachments.file(payload.id));
              return { ok: true };
            case "attachment-copy":
              await imageClipboard.writeImage(attachments.image(payload.id));
              return { ok: true };
            case "attachment-pin":
              createPin(
                attachments.image(payload.id),
                attachments.info(payload.id).name,
              );
              return { ok: true };
            case "attachment-ocr":
              return {
                ok: true,
                text: await recognize(attachments.image(payload.id)),
              };
            case "send": {
              if (
                !validDate(payload.date) ||
                !validId(payload.id) ||
                typeof payload.text !== "string" ||
                (!payload.text.trim() &&
                  !attachmentIds(payload.attachments).length)
              )
                throw new Error("请先输入内容。");
              if (Buffer.byteLength(payload.text, "utf8") > MAX_BYTES)
                throw new Error("单日笔记请保持在 1 MB 以内。");
              const entries = parseEntries(store.read(payload.date));
              const existing = entries.find((entry) => entry.id === payload.id);
              const ids = attachmentIds(payload.attachments);
              for (const id of ids) attachments.file(id);
              if (
                existing &&
                (existing.text !== payload.text ||
                  JSON.stringify(existing.attachments || []) !==
                    JSON.stringify(ids))
              )
                throw new Error("记录已经发送，请重新打开该日期。");
              if (!existing) {
                const entry = newEntry(payload.text, now());
                entry.id = payload.id;
                if (ids.length) entry.attachments = ids;
                entries.push(entry);
                store.save(payload.date, serializeEntries(entries));
              }
              // Cleanup can be retried safely; never turn a committed message into a duplicate.
              try {
                if (draftStore.read(payload.date)?.id === payload.id)
                  draftStore.clear(payload.date);
              } catch {}
              lastError = "";
              break;
            }
            case "edit": {
              if (
                !validDate(payload.date) ||
                !validId(payload.id) ||
                typeof payload.text !== "string" ||
                typeof payload.originalText !== "string"
              )
                throw new Error("记录内容不能为空；如需删除，请使用删除按钮。");
              if (Buffer.byteLength(payload.text, "utf8") > MAX_BYTES)
                throw new Error("单日笔记请保持在 1 MB 以内。");
              const entries = parseEntries(store.read(payload.date));
              const entry = entries.find((item) => item.id === payload.id);
              if (!entry)
                throw new Error(
                  "这条记录已不存在，请关闭编辑后重新打开该日期。",
                );
              if (!payload.text.trim() && !entry.attachments?.length)
                throw new Error("记录内容不能为空；如需删除，请使用删除按钮。");
              // Do not overwrite a record changed on disk since the editor opened.
              // An already committed retry is safe to acknowledge.
              if (entry.text !== payload.text) {
                if (entry.text !== payload.originalText)
                  throw new Error(
                    "这条记录已在别处修改，请先复制你的修改，再重新打开该日期。",
                  );
                entry.text = payload.text;
                store.save(payload.date, serializeEntries(entries));
              }
              // The note is already committed. A failed cleanup can safely retry.
              try {
                clearEditDraft();
              } catch {}
              lastError = "";
              break;
            }
            case "select": {
              if (!validDate(payload.date)) throw new Error("日期格式不正确。");
              store.read(payload.date);
              activeDate = payload.date;
              break;
            }
            case "delete": {
              if (!validDate(payload.date)) throw new Error("日期格式不正确。");
              // The renderer asks for explicit confirmation before this command.
              if (payload.id) {
                const entries = parseEntries(store.read(payload.date));
                if (!entries.some((entry) => entry.id === payload.id))
                  throw new Error("这条记录已经变更，请重新打开该日期。");
                store.save(
                  payload.date,
                  serializeEntries(
                    entries.filter((entry) => entry.id !== payload.id),
                  ),
                );
              } else store.save(payload.date, "");
              lastError = "";
              break;
            }
            case "copy":
              await clipboard.writeText(
                payload.text === undefined
                  ? snapshot()
                      .entries.map((entry) => entry.text)
                      .join("\n\n")
                  : String(payload.text),
              );
              return { ok: true };
            case "pin":
              win.setAlwaysOnTop(!win.isAlwaysOnTop(), "floating");
              updateTray();
              break;
            case "shortcut":
              setShortcut(payload.shortcut);
              break;
            case "capture":
              await capture(payload.mode);
              return { ok: true };
            case "capture-shortcut":
              setCaptureShortcut(payload.key, payload.shortcut);
              break;
            case "startup":
              startup.set(payload.enabled);
              break;
            case "change-folder": {
              const picked = await dialog.showOpenDialog(win, {
                title: "选择笔记保存文件夹",
                defaultPath: store.root,
                properties: ["openDirectory", "createDirectory"],
              });
              if (picked.canceled) return { ok: true };
              const target = new NoteStore(picked.filePaths[0]);
              fs.accessSync(target.root, fs.constants.W_OK);
              copyNotes(store, target);
              const nextSettings = { ...settings, notesDir: target.root };
              atomicWrite(settingsFile, JSON.stringify(nextSettings, null, 2));
              settings = nextSettings;
              store = target;
              draftStore = new DraftStore(store.root);
              attachments = new AttachmentStore(store.root, nativeImage);
              break;
            }
            case "folder": {
              const error = await shell.openPath(store.root);
              if (error) throw new Error(error);
              return { ok: true };
            }
            case "hide":
              hide();
              return { ok: true };
            case "quit":
              app.quit();
              return { ok: true };
            default:
              throw new Error("未知操作。");
          }
          return { ok: true, state: snapshot() };
        } catch (e) {
          return { ok: false, error: e.message };
        }
      });
      rolloverTimer = setInterval(safeRollover, 1000);
      powerMonitor.on("resume", safeRollover);
      app.on("activate", show);
    })
    .catch((error) => {
      dialog.showErrorBox("随时 · 随记无法启动", error.message);
      app.exit(1);
    });
  app.on("before-quit", (event) => {
    quitting = true;
    cancelCapture();
    closePins();
  });
  app.on("will-quit", () => {
    clearInterval(rolloverTimer);
    globalShortcut.unregisterAll();
  });
}
