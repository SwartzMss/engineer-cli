import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
function cli(...args) {
  return spawnSync(process.execPath, ["dist/cli.js","--json",...args],
    {encoding:"utf8",env:{...process.env,CI:"1"}});
}
test("capabilities uses live access metadata and Skill lookup accepts packaged names only", () => {
  const catalog = cli("system","capabilities");
  assert.equal(catalog.status,0,catalog.stderr);
  const commands = JSON.parse(catalog.stdout).data.commands;
  const access = Object.fromEntries(commands.map(c => [c.name,c.access]));
  assert.equal(Object.keys(access).length,commands.length);
  assert.equal(access["skills show"],"read");
  assert.equal(access["skills install"],"write");
  assert.equal(access["ppt qa"],"local");
  assert.equal(access["ppt preview"],"local");
  assert.equal(access["ppt mockup"],"local");
  assert.equal(access["ppt template-inspect"],"read");
  const result = cli("skills","show","pptx");
  assert.equal(result.status,0,result.stderr);
  assert.match(JSON.parse(result.stdout).data.content,/name:.*pptx/);
  const bad = cli("skills","show","../pptx");
  assert.equal(bad.status,2);
  assert.equal(JSON.parse(bad.stdout).error.code,"SKILL_NOT_FOUND");
});
