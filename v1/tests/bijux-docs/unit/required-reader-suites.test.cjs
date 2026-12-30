"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const { test } = require("node:test");

for (const [suite, count] of [["content-reflow", 32], ["mermaid-init", 6], ["theme-persistence", 14]]) {
  test(`required ${suite} suite executes without skips`, () => {
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT;
    const result = spawnSync(process.execPath, ["--test", "--test-reporter=tap", path.join(__dirname, `${suite}.test.cjs`)], {
      encoding: "utf8",
      env,
      timeout: 20_000,
    });
    assert.equal(result.error, undefined, result.error?.message);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stdout, new RegExp(`^# tests ${count}$`, "m"));
    assert.match(result.stdout, /^# skipped 0$/m);
    assert.match(result.stdout, /^# cancelled 0$/m);
  });
}
