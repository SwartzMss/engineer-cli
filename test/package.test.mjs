import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import test from "node:test";

const packagePath = fileURLToPath(new URL("../package.json", import.meta.url));
const packageInfo = JSON.parse(await readFile(packagePath, "utf8"));

test("npm exposes the compiled entrypoint as the engineer-cli command", () => {
  assert.equal(packageInfo.name, "@swartzmss/engineer-cli");
  assert.deepEqual(packageInfo.bin, {
    "engineer-cli": "dist/cli.js",
  });
});

test("npm manifest declares public registry publishing and the MIT license", async () => {
  assert.equal(packageInfo.license, "MIT");
  const license = await readFile(new URL("../LICENSE", import.meta.url), "utf8");
  assert.match(license, /^MIT License\r?\n/);
  assert.deepEqual(packageInfo.publishConfig, {
    access: "public",
    registry: "https://registry.npmjs.org/",
  });
});

test("npm package publishes the changelog, CLI runtime, personality art and bundled Skills", () => {
  assert.deepEqual(packageInfo.files, [
    "CHANGELOG.md",
    "assets/personality.webp",
    "dist/**/*.js",
    "skills/code-review",
    "skills/dev-wrapped",
    "skills/engineer-cli",
    "skills/pptx",
  ]);
  assert.equal(packageInfo.scripts.postinstall, undefined);
});
