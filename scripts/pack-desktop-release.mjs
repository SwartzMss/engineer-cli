import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const desktopDir = path.join(rootDir, "desktop");
const tauriConfPath = path.join(desktopDir, "src-tauri", "tauri.conf.json");
const releaseExePath = path.join(
  desktopDir,
  "src-tauri",
  "target",
  "release",
  "engineer-assistant.exe",
);
const outDir = path.join(desktopDir, "release-npm");

function parseArgs(argv) {
  const opts = { build: false, version: "", notes: "" };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--build") {
      opts.build = true;
    } else if (arg === "--version" && argv[i + 1]) {
      opts.version = argv[++i].trim();
    } else if (arg === "--notes" && argv[i + 1]) {
      opts.notes = argv[++i].trim();
    }
  }
  return opts;
}

function readDefaultNotes() {
  const changelogPath = path.join(rootDir, "CHANGELOG.md");
  if (!fs.existsSync(changelogPath)) return "";
  const text = fs.readFileSync(changelogPath, "utf8").replace(/\r\n?/g, "\n");
  const lines = text.split("\n");
  const collected = [];
  let inSection = false;
  for (const line of lines) {
    if (line.startsWith("## ")) {
      if (inSection) break;
      inSection = true;
      continue;
    }
    if (!inSection) continue;
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith("- ")) {
      collected.push(trimmed.slice(2).trim());
      if (collected.length >= 3) break;
    }
  }
  return collected.join("；").slice(0, 300);
}

const opts = parseArgs(process.argv.slice(2));
const tauriConf = JSON.parse(fs.readFileSync(tauriConfPath, "utf8"));
const version = opts.version || String(tauriConf.version || "0.1.0");
const notes = opts.notes || readDefaultNotes() || `Engineer Assistant v${version} 桌面端更新`;

function runNpm(args, options) {
  const npmExecPath = process.env.npm_execpath;
  if (npmExecPath && fs.existsSync(npmExecPath)) {
    return execFileSync(process.execPath, [npmExecPath, ...args], options);
  }
  return execFileSync(process.platform === "win32" ? "npm.cmd" : "npm", args, {
    shell: process.platform === "win32",
    ...options,
  });
}

if (opts.build) {
  console.log("[desktop:pack-release] Building Tauri Release binary...");
  runNpm(["run", "tauri", "--", "build", "--no-bundle"], {
    cwd: desktopDir,
    stdio: "inherit",
  });
}

if (!fs.existsSync(releaseExePath)) {
  console.error(
    `[desktop:pack-release] Missing Release binary: ${releaseExePath}\nRun with --build or run "cd desktop && npm run tauri -- build --no-bundle" first.`,
  );
  process.exit(1);
}

const exeBytes = fs.readFileSync(releaseExePath);
if (exeBytes.length < 2 || exeBytes[0] !== 0x4d || exeBytes[1] !== 0x5a) {
  console.error("[desktop:pack-release] Invalid Windows PE binary.");
  process.exit(1);
}
const sha256 = createHash("sha256").update(exeBytes).digest("hex");

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(path.join(outDir, "bin"), { recursive: true });
fs.copyFileSync(releaseExePath, path.join(outDir, "bin", "engineer-assistant.exe"));
fs.writeFileSync(path.join(outDir, "release-notes.txt"), `${notes}\n`, "utf8");

const pkg = {
  name: "@swartzmss/engineer-assistant-win32-x64",
  version,
  description: "Windows x64 desktop binary for Engineer Assistant",
  license: "MIT",
  os: ["win32"],
  cpu: ["x64"],
  files: ["bin/engineer-assistant.exe", "release-notes.txt"],
  engineerAssistant: {
    binary: "bin/engineer-assistant.exe",
    sha256,
    notes,
  },
};
fs.writeFileSync(
  path.join(outDir, "package.json"),
  `${JSON.stringify(pkg, null, 2)}\n`,
  "utf8",
);

const tgzName = runNpm(["pack", "--silent"], {
  cwd: outDir,
  encoding: "utf8",
}).trim();

const tgzPath = path.join(outDir, tgzName);
const tgzSizeMb = (fs.statSync(tgzPath).size / (1024 * 1024)).toFixed(2);
console.log(
  JSON.stringify(
    {
      packageName: pkg.name,
      version,
      sha256,
      tarball: tgzPath,
      tarballSizeMB: Number(tgzSizeMb),
      publishCommand: `npm publish "${outDir}" --registry <your-npm-registry>`,
    },
    null,
    2,
  ),
);
