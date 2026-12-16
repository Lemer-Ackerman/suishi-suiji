if (process.platform === "darwin") {
  require("node:fs").mkdirSync("dist", { recursive: true });
  require("node:child_process").execFileSync("xcrun", [
    "clang",
    "-arch",
    "arm64",
    "-arch",
    "x86_64",
    "-mmacosx-version-min=12.0",
    "-fobjc-arc",
    "-framework",
    "AppKit",
    "scripts/file-clipboard.m",
    "-o",
    "dist/file-clipboard",
  ]);
}
