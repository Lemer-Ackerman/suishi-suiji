const { test, expect, _electron: electron } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { execFileSync } = require("node:child_process");
const { parseEntries } = require("../src/entries.cjs");
let app, page, root;
async function launch() {
  app = await electron.launch({
    args: [path.join(__dirname, "..")],
    env: {
      ...process.env,
      DAYNOTE_TEST_DATA: root,
      DAYNOTE_TEST_NOW: "2026-11-19T03:59:30",
    },
  });
  page = await app.firstWindow();
  await expect(page.locator("#page-title")).toHaveText("随时 · 随记");
  await expect(page.locator("#editor")).toBeEnabled();
}
async function menu(item) {
  await page.locator("#more").click();
  await page.locator(`#${item}`).click();
}
async function send(text) {
  await page.locator("#editor").fill(text);
  await page.locator("#send").click();
  await expect(page.locator("#editor")).toHaveValue("");
}
function readEntries(file) {
  return fs.existsSync(file)
    ? parseEntries(fs.readFileSync(file, "utf8")).map((e) => e.text)
    : [];
}
test.beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "daynote-e2e-"));
  await launch();
});
test.afterEach(async () => {
  if (app) await app.close();
  fs.rmSync(root, {
    recursive: true,
    force: true,
    maxRetries: 20,
    retryDelay: 100,
  });
});
test("chat recording, calendar, clipboard, confirm deletion, rollover, hide and restart", async () => {
  const notes = path.join(root, "notes"),
    file = path.join(notes, "2026-11-18.txt");
  expect(fs.readdirSync(notes)).toEqual([]);
  expect(
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].isAlwaysOnTop(),
    ),
  ).toBe(true);
  await page.locator("#editor").fill("只是草稿");
  expect(fs.readdirSync(notes).filter((name) => name.endsWith(".txt"))).toEqual(
    [],
  );
  await send("一个值得记住的想法 🌱\n明天继续。");
  await send("第二条独立记录");
  expect(readEntries(file)).toEqual([
    "一个值得记住的想法 🌱\n明天继续。",
    "第二条独立记录",
  ]);
  await expect(page.locator(".bubble")).toHaveCount(2);
  await expect(page.locator(".message-time").first()).toHaveText("03:59:30");
  await page.locator(".message").first().hover();
  await page.getByLabel("复制这条记录", { exact: true }).first().click();
  expect(await app.evaluate(({ clipboard }) => clipboard.readText())).toBe(
    "一个值得记住的想法 🌱\n明天继续。",
  );
  await menu("calendar-toggle");
  await expect(page.locator('[data-date="2026-11-18"]')).toHaveClass(
    /has-note/,
  );
  await page.locator('[data-date="2026-11-17"]').click();
  await expect(page.locator(".bubble")).toHaveCount(0);
  expect(fs.existsSync(path.join(notes, "2026-11-17.txt"))).toBe(false);
  await menu("calendar-toggle");
  await page.locator('[data-date="2026-11-18"]').click();
  await expect(page.locator(".bubble")).toHaveCount(2);
  await page.locator(".message").first().hover();
  await page.getByLabel("删除这条记录", { exact: true }).first().click();
  await expect(page.locator("#delete-dialog")).toBeVisible();
  await page.locator("#cancel-delete").click();
  expect(readEntries(file)).toHaveLength(2);
  await page.locator(".message").first().hover();
  await page.getByLabel("删除这条记录", { exact: true }).first().click();
  await page.locator("#confirm-delete").click();
  await expect(page.locator(".bubble")).toHaveCount(1);
  expect(readEntries(file)).toEqual(["第二条独立记录"]);
  await app.evaluate(() => {
    process.env.DAYNOTE_TEST_NOW = "2026-11-19T04:00:01";
  });
  await expect(page.locator("#menu-date")).toHaveText("2026-11-19 · 今天");
  await expect(page.locator(".bubble")).toHaveCount(0);
  expect(fs.existsSync(path.join(notes, "2026-11-19.txt"))).toBe(false);
  await send("新的一天");
  await menu("hide");
  await expect
    .poll(() =>
      app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0].isVisible(),
      ),
    )
    .toBe(false);
  expect(readEntries(path.join(notes, "2026-11-19.txt"))).toEqual(["新的一天"]);
  await app.evaluate(({ app }) => app.emit("activate"));
  await expect
    .poll(() =>
      app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0].isVisible(),
      ),
    )
    .toBe(true);
  await app.close();
  app = null;
  await launch();
  await expect(page.locator(".bubble")).toHaveText(["第二条独立记录"]);
  await menu("delete-all");
  await page.locator("#confirm-delete").click();
  await expect(page.locator(".bubble")).toHaveCount(0);
  expect(fs.existsSync(file)).toBe(false);
});
test("shortcut settings persist, conflict preserves old shortcut, folder migration", async () => {
  await send("保存位置测试");
  await menu("settings");
  await page.locator("#shortcut-input").focus();
  await page.keyboard.press("Control+Alt+K");
  await page.locator("#save-shortcut").click();
  await expect(page.locator("#settings-status")).toHaveText("快捷键已保存");
  expect(
    await app.evaluate(({ globalShortcut }) =>
      globalShortcut.isRegistered("Control+Alt+K"),
    ),
  ).toBe(true);
  await app.evaluate(({ globalShortcut }) => {
    globalShortcut.register("Control+Alt+J", () => {});
  });
  await page.locator("#shortcut-input").focus();
  await page.keyboard.press("Control+Alt+J");
  await page.locator("#save-shortcut").click();
  await expect(page.locator("#settings-status")).toContainText(
    "已被系统或其他程序占用",
  );
  expect(
    await app.evaluate(({ globalShortcut }) =>
      globalShortcut.isRegistered("Control+Alt+K"),
    ),
  ).toBe(true);
  const target = path.join(root, "custom-folder");
  fs.mkdirSync(target);
  // Substitute only the OS folder picker. All migration and persistence use real disk IO.
  await app.evaluate(({ dialog }, target) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [target],
    });
  }, target);
  await page.locator("#change-folder").click();
  await expect(page.locator("#folder-path")).toHaveText(target);
  expect(readEntries(path.join(target, "2026-11-18.txt"))).toEqual([
    "保存位置测试",
  ]);
  await page.locator("#close-settings").click();
  await send("新路径继续记录");
  expect(readEntries(path.join(target, "2026-11-18.txt"))).toEqual([
    "保存位置测试",
    "新路径继续记录",
  ]);
  expect(readEntries(path.join(root, "notes", "2026-11-18.txt"))).toEqual([
    "保存位置测试",
  ]);
  await app.close();
  app = null;
  await launch();
  await expect(page.locator(".bubble")).toHaveText([
    "保存位置测试",
    "新路径继续记录",
  ]);
  await expect(page.locator("#shortcut-hint")).toHaveText("Ctrl + Alt + K");
});
test("failed send retains draft and previous records, retry works after storage recovery", async () => {
  await send("不能丢失");
  const notes = path.join(root, "notes");
  fs.renameSync(notes, notes + "-backup");
  fs.writeFileSync(notes, "not a directory");
  await page.locator("#editor").fill("保存失败时仍保留");
  await page.locator("#send").click();
  await expect(page.locator("#toast")).toBeVisible();
  await expect(page.locator("#editor")).toHaveValue("保存失败时仍保留");
  await expect(page.locator(".bubble")).toHaveText(["不能丢失"]);
  fs.unlinkSync(notes);
  fs.renameSync(notes + "-backup", notes);
  await page.locator("#send").click();
  await expect(page.locator("#editor")).toHaveValue("");
  expect(readEntries(path.join(notes, "2026-11-18.txt"))).toEqual([
    "不能丢失",
    "保存失败时仍保留",
  ]);
});
test("Enter sends, Shift+Enter preserves multiline, whitespace creates no file", async () => {
  await page.locator("#editor").fill("  \n");
  await expect(page.locator("#send")).toBeDisabled();
  expect(fs.readdirSync(path.join(root, "notes"))).toEqual([]);
  await page.locator("#editor").fill("第一行");
  await page.locator("#editor").press("Shift+Enter");
  await page.keyboard.insertText("第二行");
  await page.locator("#editor").press("Enter");
  await expect(page.locator(".bubble")).toHaveText(["第一行\n第二行"]);
  await expect(page.locator("#editor")).toHaveValue("");
});

test("login launch remains hidden until explicitly summoned", async () => {
  await app.close();
  app = await electron.launch({
    args: [path.join(__dirname, ".."), "--hidden"],
    env: {
      ...process.env,
      DAYNOTE_TEST_DATA: root,
      DAYNOTE_TEST_NOW: "2026-11-19T03:59:30",
    },
  });
  page = await app.firstWindow();
  await expect(page.locator("#menu-date")).toHaveText("2026-11-18 · 今天");
  expect(
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].isVisible(),
    ),
  ).toBe(false);
  await app.evaluate(({ app }) => app.emit("activate"));
  await expect
    .poll(() =>
      app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0].isVisible(),
      ),
    )
    .toBe(true);
  await menu("settings");
  await expect(page.locator("#start-on-login")).toBeDisabled();
});

test("force-kill recovery restores unsent draft without creating a daily text file", async () => {
  await page.locator("#editor").fill("紧急退出也要留下的文字\n多行内容 🌱");
  await expect(page.locator("#compose-help")).toContainText("草稿已保存");
  expect(fs.existsSync(path.join(root, "notes", "2026-11-18.txt"))).toBe(false);
  const child = app.process();
  const exited = new Promise((resolve) => child.once("exit", resolve));
  // Windows Electron uses a launcher process. End its entire tree, as Task Manager does.
  if (process.platform === "win32")
    execFileSync("taskkill.exe", ["/pid", String(child.pid), "/t", "/f"]);
  else child.kill("SIGKILL");
  await exited;
  app = null;
  await launch();
  await expect(page.locator("#editor")).toHaveValue(
    "紧急退出也要留下的文字\n多行内容 🌱",
  );
  await expect(page.locator(".bubble")).toHaveCount(0);
  await page.locator("#send").click();
  await expect(page.locator("#editor")).toHaveValue("");
  expect(readEntries(path.join(root, "notes", "2026-11-18.txt"))).toEqual([
    "紧急退出也要留下的文字\n多行内容 🌱",
  ]);
  expect(
    fs.existsSync(path.join(root, "notes", ".drafts", "2026-11-18.json")),
  ).toBe(false);
});
test("crash after message commit cannot restore a sent draft or duplicate retries", async () => {
  await send("只保存一次");
  const file = path.join(root, "notes", "2026-11-18.txt");
  const entry = parseEntries(fs.readFileSync(file, "utf8"))[0];
  const draftFile = path.join(root, "notes", ".drafts", "2026-11-18.json");
  fs.mkdirSync(path.dirname(draftFile), { recursive: true });
  fs.writeFileSync(
    draftFile,
    JSON.stringify({ ...entry, updatedAt: Date.now() }),
  );
  await app.close();
  app = null;
  await launch();
  await expect(page.locator("#editor")).toHaveValue("");
  await expect(page.locator(".bubble")).toHaveText(["只保存一次"]);
  const result = await page.evaluate(
    (entry) =>
      window.daynote.call("send", {
        date: "2026-11-18",
        id: entry.id,
        text: entry.text,
      }),
    entry,
  );
  expect(result.ok).toBe(true);
  expect(readEntries(file)).toEqual(["只保存一次"]);
});

test("icon actions edit in place, cancel safely, preserve time and composer, survive restart", async () => {
  await send("需要修改的原文");
  await send("另一条记录保持不变");
  const file = path.join(root, "notes", "2026-11-18.txt");
  const before = parseEntries(fs.readFileSync(file, "utf8"));
  await page.locator("#editor").fill("还没发送的草稿");
  await expect(page.locator("#compose-help")).toContainText("草稿已保存");
  const first = page.locator(".message").first();
  for (const label of ["复制这条记录", "编辑这条记录", "删除这条记录"]) {
    const button = first.getByRole("button", { name: label, exact: true });
    await expect(button).toHaveText("");
    await expect(button.locator("svg")).toHaveCount(1);
    await expect(button).toHaveAttribute("title", label);
  }
  await first.getByRole("button", { name: "编辑这条记录" }).click();
  await page.locator("#edit-text").fill("取消这次修改");
  await page.locator("#cancel-edit").click();
  expect(parseEntries(fs.readFileSync(file, "utf8"))).toEqual(before);
  expect(fs.existsSync(path.join(root, "edit-draft.json"))).toBe(false);
  await first.getByRole("button", { name: "编辑这条记录" }).click();
  await page.locator("#edit-text").fill(" \n ");
  await expect(page.locator("#save-edit")).toBeDisabled();
  const text = "修改后的文字 🌱\n第二行 <script>只是文本</script>";
  await page.locator("#edit-text").fill(text);
  await page.locator("#save-edit").click();
  await expect(page.locator("#edit-dialog")).not.toBeVisible();
  await expect(page.locator(".bubble")).toHaveText([text, before[1].text]);
  expect(parseEntries(fs.readFileSync(file, "utf8"))).toEqual([
    { ...before[0], text },
    before[1],
  ]);
  await expect(page.locator("#editor")).toHaveValue("还没发送的草稿");
  await first.getByRole("button", { name: "复制这条记录" }).click();
  expect(await app.evaluate(({ clipboard }) => clipboard.readText())).toBe(
    text,
  );
  await app.close();
  app = null;
  await launch();
  await expect(page.locator(".bubble")).toHaveText([text, before[1].text]);
  await expect(page.locator("#editor")).toHaveValue("还没发送的草稿");
  await expect(page.locator("#edit-dialog")).not.toBeVisible();
});

test("editing survives force kill, storage failures preserve both versions, retry succeeds", async () => {
  await send("原记录不能丢失");
  await page.getByRole("button", { name: "编辑这条记录" }).click();
  await page.locator("#edit-text").fill("意外退出之前的修改\n继续编辑");
  await expect(page.locator("#edit-status")).toHaveText("编辑草稿已保存");
  const child = app.process();
  const exited = new Promise((resolve) => child.once("exit", resolve));
  if (process.platform === "win32")
    execFileSync("taskkill.exe", ["/pid", String(child.pid), "/t", "/f"]);
  else child.kill("SIGKILL");
  await exited;
  app = null;
  await launch();
  await expect(page.locator("#edit-dialog")).toBeVisible();
  await expect(page.locator("#edit-text")).toHaveValue(
    "意外退出之前的修改\n继续编辑",
  );
  const notes = path.join(root, "notes"),
    file = path.join(notes, "2026-11-18.txt");
  expect(readEntries(file)).toEqual(["原记录不能丢失"]);
  fs.renameSync(notes, notes + "-backup");
  fs.writeFileSync(notes, "not a directory");
  await page.locator("#save-edit").click();
  await expect(page.locator("#edit-status")).not.toHaveText("正在保存…");
  await expect(page.locator("#edit-dialog")).toBeVisible();
  await expect(page.locator("#edit-text")).toHaveValue(
    "意外退出之前的修改\n继续编辑",
  );
  expect(readEntries(path.join(notes + "-backup", "2026-11-18.txt"))).toEqual([
    "原记录不能丢失",
  ]);
  fs.unlinkSync(notes);
  fs.renameSync(notes + "-backup", notes);
  await page.locator("#save-edit").click();
  await expect(page.locator("#edit-dialog")).not.toBeVisible();
  expect(readEntries(file)).toEqual(["意外退出之前的修改\n继续编辑"]);
  expect(fs.existsSync(path.join(root, "edit-draft.json"))).toBe(false);
});

test("edit remains tied to its original date across rollover and refuses stale overwrites", async () => {
  await send("昨天的记录");
  const file = path.join(root, "notes", "2026-11-18.txt");
  const entry = parseEntries(fs.readFileSync(file, "utf8"))[0];
  await page.getByRole("button", { name: "编辑这条记录" }).click();
  await page.locator("#edit-text").fill("凌晨后改昨天的记录");
  await app.evaluate(() => {
    process.env.DAYNOTE_TEST_NOW = "2026-11-19T04:00:01";
  });
  await expect(page.locator("#menu-date")).toHaveText("2026-11-19 · 今天");
  await expect(page.locator("#edit-dialog")).toBeVisible();
  await page.locator("#save-edit").click();
  await expect(page.locator("#edit-dialog")).not.toBeVisible();
  expect(readEntries(file)).toEqual(["凌晨后改昨天的记录"]);
  expect(fs.existsSync(path.join(root, "notes", "2026-11-19.txt"))).toBe(false);
  const result = await page.evaluate(
    (entry) =>
      window.daynote.call("edit", {
        date: "2026-11-18",
        id: entry.id,
        originalText: entry.text,
        text: "过期编辑覆盖",
      }),
    entry,
  );
  expect(result.ok).toBe(false);
  expect(result.error).toContain("已在别处修改");
  expect(readEntries(file)).toEqual(["凌晨后改昨天的记录"]);
});

test("image and file attachments survive source removal, drafts, restart and folder migration", async () => {
  const imagePath = path.join(root, "测试图片.png"),
    filePath = path.join(root, "测试文件.txt");
  const imageData = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 600;
    c.height = 180;
    const x = c.getContext("2d");
    x.fillStyle = "white";
    x.fillRect(0, 0, c.width, c.height);
    x.fillStyle = "black";
    x.font = "36px sans-serif";
    x.fillText("Hello screenshot 123", 20, 70);
    return c.toDataURL();
  });
  fs.writeFileSync(imagePath, Buffer.from(imageData.split(",")[1], "base64"));
  fs.writeFileSync(filePath, "附件内容不能丢失");
  await app.evaluate(
    ({ dialog }, files) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: files,
      });
    },
    [imagePath, filePath],
  );
  await page
    .getByRole("button", { name: "添加图片或文件", exact: true })
    .click();
  await expect(page.locator("#attachment-drafts .file-card")).toHaveCount(2);
  await expect(page.locator("#send")).toBeEnabled();
  expect(fs.existsSync(path.join(root, "notes", "2026-11-18.txt"))).toBe(false);
  fs.unlinkSync(imagePath);
  fs.unlinkSync(filePath);
  await app.close();
  app = null;
  await launch();
  await expect(page.locator("#attachment-drafts .file-card")).toHaveCount(2);
  await page.locator("#send").click();
  await expect(page.locator("#attachment-drafts")).toBeHidden();
  await expect(page.locator(".entry-files .file-card")).toHaveCount(2);
  await expect(page.locator(".entry-files img")).toHaveJSProperty(
    "naturalWidth",
    600,
  );
  const entry = parseEntries(
    fs.readFileSync(path.join(root, "notes", "2026-11-18.txt"), "utf8"),
  )[0];
  expect(entry.text).toBe("");
  expect(entry.attachments).toHaveLength(2);
  await page.getByRole("button", { name: "编辑这条记录", exact: true }).click();
  await page.locator("#edit-text").fill("补充说明");
  await page.locator("#save-edit").click();
  await expect(page.locator("#edit-dialog")).toBeHidden();
  const target = path.join(root, "relocated");
  fs.mkdirSync(target);
  await app.evaluate(({ dialog }, dir) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
  }, target);
  await menu("settings");
  await page.locator("#change-folder").click();
  await expect(page.locator("#folder-path")).toHaveText(target);
  await page.locator("#close-settings").click();
  const { AttachmentStore } = require("../src/attachments.cjs");
  const assets = new AttachmentStore(target);
  expect(fs.readFileSync(assets.file(entry.attachments[1]), "utf8")).toBe(
    "附件内容不能丢失",
  );
  await app.close();
  app = null;
  await launch();
  await expect(page.locator(".entry-files .file-card")).toHaveCount(2);
  await expect(page.locator(".entry-files img")).toHaveJSProperty(
    "naturalWidth",
    600,
  );
});

test("pasted screenshot pins above other windows and extracts real text offline", async () => {
  test.setTimeout(120000);
  const image = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 1000;
    c.height = 300;
    const x = c.getContext("2d");
    x.fillStyle = "white";
    x.fillRect(0, 0, 1000, 300);
    x.fillStyle = "black";
    x.font = "bold 48px sans-serif";
    x.fillText("Hello Screenshot 12345", 40, 90);
    x.font = "48px sans-serif";
    x.fillText("随时记录 保存图片", 40, 190);
    return c.toDataURL();
  });
  await app.evaluate(
    async ({ clipboard, ClipboardItem, nativeImage }, data) => {
      await clipboard.write([
        new ClipboardItem({
          "image/png": new Blob(
            [new Uint8Array(nativeImage.createFromDataURL(data).toPNG())],
            { type: "image/png" },
          ),
        }),
      ]);
    },
    image,
  );
  await page.getByRole("button", { name: "粘贴截图", exact: true }).click();
  await expect(page.locator("#attachment-drafts img")).toHaveCount(1);
  await page.locator("#send").click();
  await expect(page.locator(".entry-files img")).toHaveCount(1);
  await page.locator(".file-open").click();
  await expect(page.locator("#image-dialog")).toBeVisible();
  const pinPromise = app.waitForEvent("window");
  await page.locator("#image-pin").click();
  const pin = await pinPromise;
  await expect(pin.locator("#picture")).toHaveJSProperty("naturalWidth", 1000);
  expect(
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().every((w) => w.isAlwaysOnTop()),
    ),
  ).toBe(true);
  await page.locator("#close-image").click();
  await menu("hide");
  expect(
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((w) => w.getTitle().startsWith("贴图"))
        .isVisible(),
    ),
  ).toBe(true);
  await pin.locator("main").click({ button: "right" });
  await pin.locator("#ocr").click();
  await expect(pin.locator("#status")).not.toContainText("正在", {
    timeout: 90000,
  });
  await expect(pin.locator("#result")).toBeVisible({ timeout: 90000 });
  const text = await pin.locator("#text").inputValue();
  expect(text).toMatch(/Hello\s+Screenshot\s+12345/i);
  await pin.locator("#copy-text").click();
  expect(await app.evaluate(({ clipboard }) => clipboard.readText())).toBe(
    text,
  );
  await pin.locator("#dismiss").click();
  await pin.locator("main").click({ button: "right" });
  await pin.locator("#close").click();
  await app.evaluate(({ app }) => app.emit("activate"));
  await page.locator(".file-open").click();
  await page.locator("#image-ocr").click();
  await expect(page.locator("#ocr-result")).toBeVisible({ timeout: 90000 });
  expect(await page.locator("#ocr-text").inputValue()).toMatch(
    /Hello\s+Screenshot\s+12345/i,
  );
  await page.locator("#ocr-insert").click();
  await expect(page.locator("#editor")).toHaveValue(/Hello/);
  await expect(page.locator("#compose-help")).toContainText("草稿已保存");
});

test("capture shortcuts persist, crop to clipboard, pin and cancel without changing notes", async () => {
  const screenshot = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 1200;
    c.height = 800;
    const x = c.getContext("2d");
    x.fillStyle = "#25a68a";
    x.fillRect(0, 0, c.width, c.height);
    return c.toDataURL();
  });
  // Only screen acquisition is simulated; real overlay, selection, clipboard and pin are exercised.
  await app.evaluate(
    (
      {
        desktopCapturer,
        screen,
        nativeImage,
        systemPreferences,
        globalShortcut,
      },
      data,
    ) => {
      const display = screen.getPrimaryDisplay();
      screen.getAllDisplays = () => [display];
      desktopCapturer.getSources = async () => [
        {
          display_id: String(display.id),
          thumbnail: nativeImage.createFromDataURL(data),
        },
      ];
      systemPreferences.getMediaAccessStatus = () => "granted";
      global.__captureCallbacks = {};
      const register = globalShortcut.register.bind(globalShortcut);
      globalShortcut.register = (key, callback) => {
        global.__captureCallbacks[key] = callback;
        return register(key, callback);
      };
    },
    screenshot,
  );
  await menu("settings");
  await page.locator("#capture-shortcut-input").press("Control+Alt+K");
  await page.locator("#pin-capture-shortcut-input").press("Control+Alt+J");
  await page.locator("#save-capture-shortcuts").click();
  await expect(page.locator("#settings-status")).toHaveText("截图快捷键已保存");
  const settings = JSON.parse(
    fs.readFileSync(path.join(root, "settings.json"), "utf8"),
  );
  expect(settings.captureShortcut).toBe("Control+Alt+K");
  expect(settings.pinCaptureShortcut).toBe("Control+Alt+J");
  expect(
    await app.evaluate(({ globalShortcut }) =>
      globalShortcut.isRegistered("Control+Alt+K"),
    ),
  ).toBe(true);
  const conflict = await page.evaluate(() =>
    window.daynote.call("capture-shortcut", {
      key: "captureShortcut",
      shortcut: "Shift+Space",
    }),
  );
  expect(conflict.ok).toBe(false);
  await page.locator("#close-settings").click();
  async function start(key) {
    const opened = app.waitForEvent("window");
    await app.evaluate((_, key) => global.__captureCallbacks[key](), key);
    const overlay = await opened;
    await expect(overlay.locator("#hint")).toContainText("拖动框选");
    return overlay;
  }
  async function select(overlay) {
    await overlay.mouse.move(100, 100);
    await overlay.mouse.down();
    await overlay.mouse.move(300, 250);
    await overlay.mouse.up();
  }
  let overlay = await start("Control+Alt+K");
  const closed = overlay.waitForEvent("close");
  await select(overlay);
  await closed;
  const size = await app.evaluate(async ({ clipboard, nativeImage }) => {
    for (const item of await clipboard.read())
      if (item.types.includes("image/png"))
        return nativeImage
          .createFromBuffer(
            Buffer.from(await (await item.getType("image/png")).arrayBuffer()),
          )
          .getSize();
  });
  const bounds = await app.evaluate(
    ({ screen }) => screen.getPrimaryDisplay().bounds,
  );
  expect(size.width).toBe(Math.round((200 * 1200) / bounds.width));
  expect(size.height).toBe(Math.round((150 * 800) / bounds.height));
  overlay = await start("Control+Alt+J");
  const pinned = app.waitForEvent("window");
  await select(overlay);
  const pin = await pinned;
  await expect(pin.locator("#picture")).toHaveJSProperty(
    "naturalWidth",
    size.width,
  );
  expect(
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((w) => w.getTitle().startsWith("贴图"))
        .isAlwaysOnTop(),
    ),
  ).toBe(true);
  await pin.locator("main").click({ button: "right" });
  await pin.locator("#close").click();
  await app.evaluate(({ clipboard }) =>
    clipboard.writeText("取消截图不要改变剪贴板"),
  );
  overlay = await start("Control+Alt+K");
  const canceled = overlay.waitForEvent("close");
  await overlay.keyboard.down("Escape").catch((error) => {
    if (!overlay.isClosed()) throw error;
  });
  await canceled;
  await page.keyboard.up("Escape");
  expect(await app.evaluate(({ clipboard }) => clipboard.readText())).toBe(
    "取消截图不要改变剪贴板",
  );
  expect(
    fs.readdirSync(path.join(root, "notes")).filter((n) => n.endsWith(".txt")),
  ).toEqual([]);
  await app.close();
  app = null;
  await launch();
  await menu("settings");
  await expect(page.locator("#capture-shortcut-input")).toHaveValue(
    "Ctrl + Alt + K",
  );
});

test("minimum startup size and direct text and image pins with native attachment copy", async () => {
  expect(
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].getSize(),
    ),
  ).toEqual([390, 500]);
  const text = "第一行\n第二行 <tag>";
  await send(text);
  async function pin(label) {
    const opened = app.waitForEvent("window");
    const button = page.getByRole("button", { name: label, exact: true });
    await expect(button.locator("svg path")).toHaveCount(1);
    expect(
      await button.evaluate((el) => [
        el.previousElementSibling.title,
        el.nextElementSibling.title,
      ]),
    ).toEqual(["编辑这条记录", "删除这条记录"]);
    await button.click();
    const floating = await opened;
    await expect
      .poll(() =>
        app.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows().every(
            (w) => w.isAlwaysOnTop() && w.isVisible(),
          ),
        ),
      )
      .toBe(true);
    return floating;
  }
  const note = await pin("文字贴到屏幕");
  await expect(note.locator("#note")).toHaveText(text);
  await note.locator("main").click({ button: "right" });
  await note.locator("#copy").click();
  await expect
    .poll(() => app.evaluate(({ clipboard }) => clipboard.readText()))
    .toBe(text);
  await expect(note.locator("header")).toHaveCount(0);
  await expect(note.locator("#menu")).toBeHidden();
  await expect(note.locator("body")).toHaveCSS(
    "background-color",
    "rgba(0, 0, 0, 0)",
  );
  await note.locator("#note").evaluate((el) => {
    const range = document.createRange();
    range.setStart(el.firstChild, 0);
    range.setEnd(el.firstChild, 3);
    window.getSelection().removeAllRanges();
    window.getSelection().addRange(range);
  });
  await note
    .locator("#note")
    .click({ button: "right", position: { x: 20, y: 20 } });
  await expect(note.locator("#ocr")).toBeHidden();
  await note.locator("#copy").click();
  await expect
    .poll(() => app.evaluate(({ clipboard }) => clipboard.readText()))
    .toBe("第一行");
  await note.locator("main").click({ button: "right" });
  await note.locator("#close").click();
  const png = path.resolve("build/icon.png");
  async function sendFiles(files) {
    await app.evaluate(({ dialog }, paths) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: paths,
      });
    }, files);
    await page.locator("#attach-file").click();
    await expect(page.locator("#attachment-drafts .file-card")).toHaveCount(
      files.length,
    );
    await page.locator("#send").click();
    await expect(page.locator("#attachment-drafts")).toBeHidden();
  }
  await sendFiles([png]);
  const picture = await pin("图片贴到屏幕");
  await expect(picture.locator("#picture")).toHaveJSProperty("complete", true);
  await expect
    .poll(() => picture.locator("#picture").evaluate((el) => el.naturalWidth))
    .toBeGreaterThan(0);
  await picture.locator("main").click({ button: "right" });
  await picture.locator("#close").click();
  const copy = page
    .getByRole("button", { name: "复制这条记录", exact: true })
    .last();
  await app.evaluate(({ clipboard }) => clipboard.writeText("before"));
  await copy.click();
  await expect
    .poll(() =>
      app.evaluate(async ({ clipboard }) =>
        (await clipboard.read()).some((item) =>
          item.types.includes("image/png"),
        ),
      ),
    )
    .toBe(true);
  const file = path.join(root, "测试 $'文件.txt");
  fs.writeFileSync(file, "document bytes");
  await sendFiles([file, png]);
  await copy.click();
  await expect(page.locator("#toast")).toHaveText("已复制", { timeout: 15000 });
  const paths =
    process.platform === "darwin"
      ? execFileSync(
          "swift",
          [
            "-e",
            "import AppKit; for case let url as URL in NSPasteboard.general.readObjects(forClasses:[NSURL.self]) ?? [] { print(url.path) }",
          ],
          { encoding: "utf8" },
        )
          .trim()
          .split("\n")
      : JSON.parse(
          execFileSync(
            "powershell.exe",
            [
              "-NoProfile",
              "-STA",
              "-Command",
              "[Console]::OutputEncoding=[Text.UTF8Encoding]::new(); Add-Type -AssemblyName System.Windows.Forms; ConvertTo-Json -InputObject @([System.Windows.Forms.Clipboard]::GetFileDropList())",
            ],
            { encoding: "utf8" },
          ),
        );
  const notes = path.join(root, "notes");
  const ids = parseEntries(
    fs.readFileSync(path.join(notes, "2026-11-18.txt"), "utf8"),
  ).at(-1).attachments;
  const store = new (require("../src/attachments.cjs").AttachmentStore)(notes);
  const expected = ids.map((id) => store.file(id));
  expect(paths.map((p) => fs.realpathSync(p))).toEqual(expected);
  expect(paths).toHaveLength(2);
  expect(fs.readFileSync(paths[0], "utf8")).toBe("document bytes");
  expect(fs.readFileSync(paths[1]).equals(fs.readFileSync(png))).toBe(true);
  fs.unlinkSync(expected[0]);
  await app.evaluate(({ clipboard }) => clipboard.writeText("keep"));
  await copy.click();
  await expect(page.locator("#toast")).not.toHaveText("已复制");
  expect(await app.evaluate(({ clipboard }) => clipboard.readText())).toBe(
    "keep",
  );
});

test("Markdown renders safely in chat and pins while editing, copying and restarting preserve source", async () => {
  const source = [
    "# 今日计划",
    "## 会议",
    "### 行动项",
    "[资料]: https://example.org",
    "",
    "请**务必确认**",
    "- 第一项",
    "- 第二项",
    "",
    "<img src=x onerror=alert(1)>",
    "![图片](file:///secret.png)",
  ].join("\n");
  await send(source);
  const bubble = page.locator(".bubble");
  await expect(bubble.locator("h1")).toHaveText("今日计划");
  await expect(bubble.locator("h2")).toHaveText("会议");
  await expect(bubble.locator("h3")).toHaveText("行动项");
  await expect(bubble.locator("strong")).toHaveText("务必确认");
  await expect(bubble.locator("li")).toHaveCount(2);
  await expect(bubble.locator("img,script,a")).toHaveCount(0);
  await expect(bubble).toContainText("<img src=x");
  await expect(bubble).toContainText("[资料]: https://example.org");
  await page.getByLabel("复制这条记录", { exact: true }).click();
  expect(await app.evaluate(({ clipboard }) => clipboard.readText())).toBe(
    source,
  );
  const opened = app.waitForEvent("window");
  await page.getByLabel("文字贴到屏幕").click();
  const pin = await opened;
  await expect(pin.locator("#note h2")).toHaveText("会议");
  await pin.locator("main").click({ button: "right" });
  await pin.locator("#close").click();
  await page.getByLabel("编辑这条记录", { exact: true }).click();
  await expect(page.locator("#edit-text")).toHaveValue(source);
  await page.locator("#edit-text").fill(source + "\n\n**完成**");
  await page.locator("#save-edit").click();
  await expect(bubble.locator("strong").last()).toHaveText("完成");
  await app.close();
  app = null;
  await launch();
  await expect(page.locator(".bubble strong")).toHaveCount(2);
  expect(readEntries(path.join(root, "notes", "2026-11-18.txt"))).toEqual([
    source + "\n\n**完成**",
  ]);
});
