const fs = require("node:fs"),
  path = require("node:path"),
  { execFileSync } = require("node:child_process");
for (const dir of ["src", "scripts"])
  for (const name of fs.readdirSync(dir))
    if (/\.(cjs|js)$/.test(name))
      execFileSync(process.execPath, ["--check", path.join(dir, name)], {
        stdio: "inherit",
      });
