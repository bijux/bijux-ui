"use strict";
const assert = require("node:assert/strict");
const child = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { mock, test } = require("node:test");
const { main } = require("../reporting/inventory");

function fixture() {
  const parent = path.resolve(__dirname, "../../../../artifacts/v1/inventory-tests");
  fs.mkdirSync(parent, { recursive: true });
  const root = fs.mkdtempSync(path.join(parent, "case-"));
  const config = path.join(root, "config.cjs");
  fs.writeFileSync(config, 'module.exports = { reporter: [["strict-reporter.js", {}]] };\n');
  return { config, output: path.join(root, "inventory.json") };
}

function validReceipt(id = "case") {
  return { schema: 1, kind: "canonical_case_inventory", qualification_scope: "fixture",
    source_identity: { tree_sha256: "a".repeat(64) }, fixture_identity: { kind: "generated_fixture" },
    canonical_projects: [{ name: "chromium-phone", engine: "chromium", count: 1 }],
    cases: [{ id, project: "chromium-phone", title: "fixture", file: "fixture.spec.js", line: 1 }] };
}

test("a successful runner without a receipt does not qualify an inventory", () => {
  const { config, output } = fixture();
  const spawn = mock.method(child, "spawnSync", () => ({ status: 0 }));
  try {
    assert.throws(() => main(["--config", config, "--output", output]), /inventory receipt/);
  } finally {
    spawn.mock.restore();
  }
});

test("an existing inventory is preserved instead of being accepted as a fresh run", () => {
  const { config, output } = fixture();
  fs.writeFileSync(output, "preserve previous evidence\n");
  const spawn = mock.method(child, "spawnSync", () => ({ status: 0 }));
  try {
    assert.throws(() => main(["--config", config, "--output", output]), /existing inventory/);
    assert.equal(fs.readFileSync(output, "utf8"), "preserve previous evidence\n");
    assert.equal(spawn.mock.calls.length, 0);
  } finally {
    spawn.mock.restore();
  }
});

test("a fresh complete receipt is accepted", () => {
  const { config, output } = fixture();
  const spawn = mock.method(child, "spawnSync", (_program, _args, options) => {
    fs.writeFileSync(options.env.BIJUX_UI_INVENTORY, JSON.stringify(validReceipt()));
    return { status: 0 };
  });
  try {
    assert.equal(main(["--config", config, "--output", output]), 0);
    assert.equal(main(["--config", config, "--output", output]), 0);
  } finally {
    spawn.mock.restore();
  }
});

test("a previous valid receipt cannot hide a missing new receipt", () => {
  const { config, output } = fixture();
  const previous = JSON.stringify(validReceipt());
  fs.writeFileSync(output, previous);
  const spawn = mock.method(child, "spawnSync", () => ({ status: 0 }));
  try {
    assert.throws(() => main(["--config", config, "--output", output]), /Missing inventory receipt/);
    assert.equal(fs.readFileSync(output, "utf8"), previous);
  } finally {
    spawn.mock.restore();
  }
});

test("a different new receipt cannot replace previous evidence", () => {
  const { config, output } = fixture();
  const previous = JSON.stringify(validReceipt("before"));
  fs.writeFileSync(output, previous);
  const spawn = mock.method(child, "spawnSync", (_program, _args, options) => {
    fs.writeFileSync(options.env.BIJUX_UI_INVENTORY, JSON.stringify(validReceipt("after")));
    return { status: 0 };
  });
  try {
    assert.throws(() => main(["--config", config, "--output", output]), /Preserve existing inventory receipt/);
    assert.equal(fs.readFileSync(output, "utf8"), previous);
  } finally {
    spawn.mock.restore();
  }
});

test("a malformed receipt cannot qualify an inventory", () => {
  const { config, output } = fixture();
  const spawn = mock.method(child, "spawnSync", (_program, _args, options) => {
    const invalid = validReceipt();
    invalid.cases[0].project = "unknown";
    fs.writeFileSync(options.env.BIJUX_UI_INVENTORY, JSON.stringify(invalid));
    return { status: 0 };
  });
  try {
    assert.throws(() => main(["--config", config, "--output", output]), /Invalid inventory receipt/);
    assert.equal(fs.existsSync(output), false);
  } finally {
    spawn.mock.restore();
  }
});
