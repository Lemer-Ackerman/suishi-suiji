const path = require("node:path");
const { app } = require("electron");
const execFile = require("node:util").promisify(
  require("node:child_process").execFile,
);

// Only validated attachment paths reach here. Never interpolate filenames into code.
async function writeFiles(paths) {
  const options = { windowsHide: true, timeout: 15000 };
  try {
    if (process.platform === "darwin") {
      const root = app.isPackaged
        ? process.resourcesPath
        : path.join(__dirname, "../dist");
      await execFile(path.join(root, "file-clipboard"), paths, options);
    } else if (process.platform === "win32") {
      const command = `
        $ErrorActionPreference = 'Stop'
        Add-Type -AssemblyName System.Windows.Forms
        $files = New-Object System.Collections.Specialized.StringCollection
        foreach ($item in (ConvertFrom-Json $env:SUISHI_COPY_FILES)) {
          [void]$files.Add($item)
        }
        [System.Windows.Forms.Clipboard]::SetFileDropList($files)
      `;
      await execFile(
        path.join(
          process.env.SystemRoot,
          "System32/WindowsPowerShell/v1.0/powershell.exe",
        ),
        ["-NoProfile", "-NonInteractive", "-STA", "-Command", command],
        {
          ...options,
          env: { ...process.env, SUISHI_COPY_FILES: JSON.stringify(paths) },
        },
      );
    } else throw new Error();
  } catch {
    throw new Error("文件复制失败，请确认文件可用后重试。");
  }
}
module.exports = { writeFiles };
