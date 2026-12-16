const closeTestPin = require("../scripts/close-test-pin.cjs");
// Run only on disposable GitHub-hosted runners; never writes personal notes.
if (!process.env.CI)
  throw new Error("Packaged smoke test requires a disposable CI runner.");
const { _electron: electron, expect } = require("@playwright/test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { execFileSync } = require("node:child_process");
const { noteDay } = require("../src/core.cjs");
const { parseEntries } = require("../src/entries.cjs");
(async () => {
  let executablePath;
  if (process.platform === "win32") {
    const setup = fs
      .readdirSync("dist")
      .find((name) => name.endsWith("-setup.exe"));
    const portable = fs
      .readdirSync("dist")
      .find((name) => name.endsWith("-portable.exe"));
    const install = path.join(os.tmpdir(), "DaynoteInstalledSmoke");
    execFileSync(path.resolve("dist", setup), ["/S", `/D=${install}`], {
      timeout: 120000,
    });
    executablePath = path.join(install, "随时 · 随记.exe");
    assert.ok(
      fs.existsSync(executablePath),
      "Installer must produce the executable",
    );
    // Compare real embedded icon data with the notebook artwork, not the file name.
    const ico = fs.readFileSync("build/icon.ico");
    const images = [];
    for (let i = 0; i < ico.readUInt16LE(4); i++) {
      const entry = 6 + 16 * i,
        offset = ico.readUInt32LE(entry + 12);
      images.push(ico.subarray(offset, offset + ico.readUInt32LE(entry + 8)));
    }
    for (const exe of [
      executablePath,
      path.resolve("dist", setup),
      path.resolve("dist", portable),
    ]) {
      const bytes = fs.readFileSync(exe);
      assert.ok(
        images.some((image) => bytes.includes(image)),
        "Missing notebook icon in " + path.basename(exe),
      );
    }
  } else {
    const folder = process.arch === "arm64" ? "mac-arm64" : "mac";
    executablePath = path.resolve(
      "dist",
      folder,
      "随时 · 随记.app/Contents/MacOS/随时 · 随记",
    );
    execFileSync("/usr/bin/codesign", [
      "--verify",
      "--deep",
      "--strict",
      path.resolve("dist", folder, "随时 · 随记.app"),
    ]);
  }
  const app = await electron.launch({ executablePath });
  try {
    const page = await app.firstWindow();
    if (process.platform === "win32") {
      // Ask Windows for the associated icon outside the app's Chromium icon cache.
      const script = `
        $ErrorActionPreference = 'Stop'
        Add-Type -AssemblyName System.Drawing
        $actual = [System.Drawing.Icon]::ExtractAssociatedIcon($env:NOTE_EXE).ToBitmap()
        $expected = [System.Drawing.Icon]::new($env:NOTE_ICO, $actual.Width, $actual.Height).ToBitmap()
        Write-Output "Icon samples: $($actual.GetPixel(5,10)) / $($expected.GetPixel(5,10)); center $($actual.GetPixel([int]($actual.Width/2),[int]($actual.Height/2))) / $($expected.GetPixel([int]($actual.Width/2),[int]($actual.Height/2)))"
        $total = 0
        for ($x=0; $x -lt $actual.Width; $x++) {
          for ($y=0; $y -lt $actual.Height; $y++) {
            $pixel=$actual.GetPixel($x,$y)
            $ref=$expected.GetPixel($x,$y)
            $total += [Math]::Abs([int]$pixel.A - [int]$ref.A)
            foreach ($channel in 'R','G','B') {
              $total += [Math]::Abs(($pixel.$channel * $pixel.A - $ref.$channel * $ref.A) / 255.0)
            }
          }
        }
        $mean = $total / (4 * $actual.Width * $actual.Height)
        Write-Output "Windows associated icon size $($actual.Width), mean channel difference $mean"
        if ($mean -ge 25) { throw 'Installed diary icon mismatch' }
      `;
      execFileSync(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-Command", script],
        {
          stdio: "inherit",
          env: {
            ...process.env,
            NOTE_EXE: executablePath,
            NOTE_ICO: path.resolve("build/icon.ico"),
          },
        },
      );
    }
    try {
      await page.waitForFunction(
        () =>
          window.daynote &&
          document.querySelector("#menu-date").textContent.includes("今天"),
      );
    } catch (error) {
      console.error(
        "PACKAGED_UI",
        await page.evaluate(() => ({
          url: location.href,
          bridge: typeof window.daynote,
          text: document.body.innerText,
        })),
      );
      console.error(
        "PACKAGED_MAIN",
        await app.evaluate(({ app, BrowserWindow }) => ({
          appPath: app.getAppPath(),
          page: BrowserWindow.getAllWindows()[0].webContents.getURL(),
        })),
      );
      throw error;
    }
    assert.equal(await app.evaluate(({ app }) => app.isPackaged), true);
    assert.equal(
      await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0].isAlwaysOnTop(),
      ),
      true,
    );
    await page.locator("#editor").fill("Packaged smoke test: UTF-8 记事 🌱");
    await page.locator("#send").click();
    await page.waitForFunction(() =>
      document
        .querySelector(".bubble")
        ?.textContent.includes("Packaged smoke test"),
    );
    const folder = await page.locator("#folder-path").textContent();
    if (process.platform === "win32") assert.equal(folder, "D:\\Daynote");
    const file = path.join(folder, `${noteDay()}.txt`);
    assert.equal(
      parseEntries(fs.readFileSync(file, "utf8"))[0].text,
      "Packaged smoke test: UTF-8 记事 🌱",
    );
    assert.match(
      await page.locator(".message-time").textContent(),
      /^\d{2}:\d{2}:\d{2}$/,
    );
    const original = parseEntries(fs.readFileSync(file, "utf8"))[0];
    await page.getByRole("button", { name: "编辑这条记录" }).click();
    await page.locator("#edit-text").fill("安装后的编辑也能保存 🌱");
    await page.locator("#save-edit").click();
    await page.waitForFunction(
      () => !document.querySelector("#edit-dialog").open,
    );
    assert.deepEqual(parseEntries(fs.readFileSync(file, "utf8")), [
      { ...original, text: "安装后的编辑也能保存 🌱" },
    ]);
    await page.locator("#more").click();
    await page.locator("#settings").click();
    await page.locator("#start-on-login").check();
    await page.waitForFunction(() =>
      document
        .querySelector("#settings-status")
        .textContent.includes("下次登录"),
    );
    if (process.platform === "darwin") {
      const agent = path.join(
        os.homedir(),
        "Library/LaunchAgents/com.lemer.daynote.plist",
      );
      execFileSync("/usr/bin/plutil", ["-lint", agent]);
      assert.ok(fs.readFileSync(agent, "utf8").includes("--hidden"));
    } else {
      assert.equal(
        await app.evaluate(
          ({ app }) =>
            app.getLoginItemSettings({
              path: process.execPath,
              args: ["--hidden"],
            }).executableWillLaunchAtLogin,
        ),
        true,
      );
    }
    await page.locator("#start-on-login").uncheck();
    await page.waitForFunction(() =>
      document.querySelector("#settings-status").textContent.includes("已关闭"),
    );
    await page.locator("#close-settings").click();
    await page.locator("#editor").fill("# 标题\n**加粗**");
    await page.locator("#send").click();
    await expect(page.locator(".bubble h1")).toHaveText("标题");
    await expect(page.locator(".bubble strong")).toHaveText("加粗");
    const imageData = await page.evaluate(() => {
      const c = document.createElement("canvas");
      c.width = 900;
      c.height = 180;
      const ctx = c.getContext("2d");
      ctx.fillStyle = "white";
      ctx.fillRect(0, 0, 900, 180);
      ctx.fillStyle = "black";
      ctx.font = "48px sans-serif";
      ctx.fillText("Offline screenshot 12345", 30, 100);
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
      imageData,
    );
    await page.locator("#paste-image").click();
    await expect(page.locator("#attachment-drafts img")).toHaveCount(1);
    await page.locator("#send").click();
    await expect(page.locator(".entry-files img")).toHaveJSProperty(
      "naturalWidth",
      900,
    );
    await page.locator(".file-open").click();
    await page.locator("#image-ocr").click();
    await expect(page.locator("#ocr-result")).toBeVisible({ timeout: 90000 });
    assert.match(
      await page.locator("#ocr-text").inputValue(),
      /Offline\s+screenshot\s+12345/i,
    );
    const pinReady = app.waitForEvent("window");
    await page.locator("#image-pin").click();
    const pin = await pinReady;
    await expect(pin.locator("#picture")).toHaveJSProperty("naturalWidth", 900);
    await closeTestPin(pin);
    console.log(
      "Installed app saved/edited notes, toggled startup, pasted/pinned images and recognized text with bundled offline OCR.",
    );
  } finally {
    await app.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
