const path = require("node:path");
const {
  BrowserWindow,
  ipcMain,
  clipboard,
  screen,
  utilityProcess,
} = require("electron");
const { isTrustedPage } = require("./security.cjs");
const { writeImage } = require("./image-clipboard.cjs");
const pinPage = path.join(__dirname, "pin.html");
const pins = new Map();
let recognizing = false;
async function recognize(image) {
  if (recognizing) throw new Error("已有图片正在识别，请稍候再试。");
  recognizing = true;
  const size = image.getSize();
  const factor = Math.min(1, 4096 / Math.max(size.width, size.height));
  const bytes = (
    factor < 1
      ? image.resize({
          width: Math.round(size.width * factor),
          height: Math.round(size.height * factor),
        })
      : image
  ).toPNG();
  try {
    return await new Promise((resolve, reject) => {
      const child = utilityProcess.fork(
        path.join(__dirname, "ocr-worker.cjs"),
        [],
        { stdio: "pipe", serviceName: "随记本地文字识别" },
      );
      let done = false;
      const finish = (error, text) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        child.kill();
        error ? reject(error) : resolve(text);
      };
      const timer = setTimeout(
        () => finish(new Error("识别超时，请裁剪较小的图片后重试。")),
        120000,
      );
      child.once("spawn", () => child.postMessage(bytes));
      child.once("error", () =>
        finish(new Error("文字识别进程无法启动，请重新安装完整版本。")),
      );
      child.once("exit", () => finish(new Error("文字识别意外结束，请重试。")));
      child.on("message", (result) =>
        result.ok
          ? finish(null, result.text)
          : finish(new Error("文字识别失败，请换一张清晰的图片重试。")),
      );
      // Drain diagnostics without writing screenshot content into logs.
      child.stdout?.resume();
      child.stderr?.resume();
    });
  } finally {
    recognizing = false;
  }
}
function createPin(image, name, text) {
  if (pins.size >= 12)
    throw new Error("最多同时显示 12 张贴图，请先关闭一张。");
  const area = screen.getDisplayNearestPoint(
    screen.getCursorScreenPoint(),
  ).workArea;
  const size = image?.getSize() ?? { width: 340, height: 190 },
    scale = Math.min(1, 640 / size.width, (area.height - 140) / size.height);
  const width = Math.min(
    area.width,
    Math.max(300, Math.round(size.width * scale)),
  );
  const height = Math.min(
    area.height,
    Math.max(160, Math.round(size.height * scale)),
  );
  const win = new BrowserWindow({
    width,
    height,
    minWidth: 240,
    minHeight: 140,
    show: false,
    frame: false,
    alwaysOnTop: true,
    transparent: true,
    hasShadow: false,
    roundedCorners: false,
    thickFrame: false,
    backgroundColor: "#00000000",
    title: `贴图 · ${name}`,
    webPreferences: {
      preload: path.join(__dirname, "pin-preload.cjs"),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  const id = win.webContents.id;
  pins.set(id, { win, image, name, text });
  win.setAlwaysOnTop(true, "floating");
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.on("closed", () => pins.delete(id));
  win.once("ready-to-show", () => {
    win.show();
    win.setAlwaysOnTop(true, "floating");
  });
  win.loadFile(pinPage);
}
function setupPins() {
  ipcMain.handle("suishi:pin", async (event, action, payload) => {
    const pin = pins.get(event.sender.id);
    if (
      !pin ||
      event.senderFrame !== pin.win.webContents.mainFrame ||
      !isTrustedPage(event.senderFrame.url, pinPage)
    )
      return { ok: false, error: "不允许的请求。" };
    try {
      if (action === "load")
        return {
          ok: true,
          name: pin.name,
          image: pin.image?.toDataURL(),
          text: pin.text,
        };
      if (action === "move") {
        const { dx, dy } = payload || {};
        if (
          !Number.isSafeInteger(dx) ||
          !Number.isSafeInteger(dy) ||
          Math.abs(dx) > 32768 ||
          Math.abs(dy) > 32768
        )
          throw new Error("移动位置无效。");
        const bounds = pin.win.getBounds();
        const area = screen.getDisplayNearestPoint(
          screen.getCursorScreenPoint(),
        ).workArea;
        const x = Math.max(
          area.x - bounds.width + 50,
          Math.min(area.x + area.width - 50, bounds.x + dx),
        );
        const y = Math.max(
          area.y,
          Math.min(area.y + area.height - 45, bounds.y + dy),
        );
        pin.win.setPosition(x, y);
        return { ok: true };
      }
      if (action === "close") {
        pin.win.close();
        return { ok: true };
      }
      if (action === "copy-image" && pin.image) await writeImage(pin.image);
      else if (action === "ocr" && pin.image)
        return { ok: true, text: await recognize(pin.image) };
      else if (
        action === "copy-text" &&
        typeof payload?.text === "string" &&
        payload.text.length <= 1024 * 1024
      )
        await clipboard.writeText(payload.text);
      else throw new Error("未知操作。");
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });
}
function closePins() {
  for (const { win } of pins.values()) win.destroy();
}
module.exports = { recognize, createPin, setupPins, closePins };
