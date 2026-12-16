const path = require("node:path");
const {
  BrowserWindow,
  desktopCapturer,
  screen,
  ipcMain,
  systemPreferences,
} = require("electron");
const { isTrustedPage } = require("./security.cjs");
const { writeImage } = require("./image-clipboard.cjs");
const { createPin } = require("./image-tools.cjs");
const page = path.join(__dirname, "capture.html");
let session;
function restore(current) {
  for (const { win } of current.overlays.values())
    if (!win.isDestroyed()) win.destroy();
  for (const win of current.visible) if (!win.isDestroyed()) win.showInactive();
  if (session === current) session = null;
}
function setupCapture() {
  ipcMain.handle("suishi:capture", async (event, action, box) => {
    const current = session,
      entry = current?.overlays.get(event.sender.id);
    if (
      !entry ||
      event.senderFrame !== entry.win.webContents.mainFrame ||
      !isTrustedPage(event.senderFrame.url, page)
    )
      return { ok: false, error: "不允许的请求。" };
    if (action === "load")
      return { ok: true, image: entry.image.toDataURL(), mode: current.mode };
    if (action === "cancel") {
      restore(current);
      return { ok: true };
    }
    if (action !== "select" || current.saving) return { ok: false };
    try {
      if (
        !box ||
        !["x", "y", "width", "height"].every((k) => Number.isFinite(box[k])) ||
        box.width < 2 ||
        box.height < 2
      )
        throw new Error("请拖动选择截图区域。");
      const bounds = entry.win.getBounds(),
        size = entry.image.getSize();
      if (
        box.x < 0 ||
        box.y < 0 ||
        box.x + box.width > bounds.width + 1 ||
        box.y + box.height > bounds.height + 1
      )
        throw new Error("截图区域超出屏幕。");
      current.saving = true;
      const x = Math.round((box.x * size.width) / bounds.width),
        y = Math.round((box.y * size.height) / bounds.height);
      const image = entry.image.crop({
        x,
        y,
        width: Math.min(
          size.width - x,
          Math.max(1, Math.round((box.width * size.width) / bounds.width)),
        ),
        height: Math.min(
          size.height - y,
          Math.max(1, Math.round((box.height * size.height) / bounds.height)),
        ),
      });
      if (current.mode === "copy") await writeImage(image);
      restore(current);
      if (current.mode === "pin") createPin(image, "截图");
      current.onResult(
        current.mode === "copy"
          ? "截图已复制到剪贴板"
          : "截图已置顶，拖动图片可移动，右键查看操作",
      );
      return { ok: true };
    } catch (error) {
      current.saving = false;
      return { ok: false, error: error.message };
    }
  });
}
async function startCapture(mode, onResult = () => {}) {
  if (!["copy", "pin"].includes(mode)) throw new Error("未知截图方式。");
  if (session) return;
  if (
    process.platform === "darwin" &&
    systemPreferences.getMediaAccessStatus("screen") === "denied"
  )
    throw new Error(
      "请在系统设置 → 隐私与安全性 → 屏幕与系统音频录制中允许「随时 · 随记」，然后退出并重新打开程序。",
    );
  const current = {
    mode,
    onResult,
    visible: BrowserWindow.getAllWindows().filter((w) => w.isVisible()),
    overlays: new Map(),
    saving: false,
  };
  session = current;
  try {
    for (const win of current.visible) win.hide();
    await new Promise((resolve) => setTimeout(resolve, 220));
    const displays = screen.getAllDisplays();
    const sources = await desktopCapturer.getSources({
      types: ["screen"],
      thumbnailSize: {
        width: Math.max(
          ...displays.map((d) => Math.ceil(d.size.width * d.scaleFactor)),
        ),
        height: Math.max(
          ...displays.map((d) => Math.ceil(d.size.height * d.scaleFactor)),
        ),
      },
    });
    if (session !== current) return;
    for (const display of displays) {
      const source =
        sources.find((s) => s.display_id === String(display.id)) ||
        (displays.length === 1 ? sources[0] : null);
      if (!source || source.thumbnail.isEmpty())
        throw new Error("无法读取屏幕，请检查系统的屏幕录制权限。");
      const win = new BrowserWindow({
        ...display.bounds,
        frame: false,
        show: false,
        alwaysOnTop: true,
        skipTaskbar: true,
        resizable: false,
        movable: false,
        enableLargerThanScreen: true,
        backgroundColor: "#151515",
        webPreferences: {
          preload: path.join(__dirname, "capture-preload.cjs"),
          contextIsolation: true,
          sandbox: true,
          nodeIntegration: false,
        },
      });
      current.overlays.set(win.webContents.id, {
        win,
        image: source.thumbnail,
      });
      win.setAlwaysOnTop(true, "screen-saver");
      win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
      win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      win.webContents.on("will-navigate", (e) => e.preventDefault());
      win.once("ready-to-show", () => {
        if (!win.isDestroyed()) {
          win.setBounds(display.bounds);
          win.show();
        }
      });
      await win.loadFile(page);
    }
    const active = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const target = [...current.overlays.values()][
      displays.findIndex((d) => d.id === active.id)
    ];
    target?.win.focus();
  } catch (error) {
    restore(current);
    throw new Error(`截图失败：${error.message}`);
  }
}
function cancelCapture() {
  if (session) restore(session);
}
module.exports = { setupCapture, startCapture, cancelCapture };
