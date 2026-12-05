// Syntax-checks every frontend ES module without executing it.
// The app has no bundler, so this is the cheapest guard against typos.
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const files = [
  "src/js/app.js",
  "src/js/api.js",
  "src/js/memory.js",
  "src/js/ui.js",
  "src/theme-init.js",
];

let failed = false;
for (const file of files) {
  const source = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
  const result = spawnSync(
    process.execPath,
    ["--input-type=module", "--check"],
    { input: source, encoding: "utf8" },
  );
  if (result.status === 0) {
    console.log(`ok   ${file}`);
  } else {
    failed = true;
    console.error(`fail ${file}`);
    console.error(result.stderr.trim());
  }
}

process.exit(failed ? 1 : 0);
