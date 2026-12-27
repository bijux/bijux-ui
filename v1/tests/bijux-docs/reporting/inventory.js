"use strict";
const fs = require("node:fs"), path = require("node:path"), cp = require("node:child_process");
function receipt(data, description) {
  let value;
  try { value = JSON.parse(data); } catch { throw new Error("Invalid " + description); }
  if (value?.schema !== 1 || value.kind !== "canonical_case_inventory"
      || !Array.isArray(value.cases) || value.cases.length === 0
      || !Array.isArray(value.canonical_projects) || value.canonical_projects.length === 0
      || typeof value.qualification_scope !== "string" || !value.qualification_scope
      || !/^[a-f0-9]{64}$/.test(value.source_identity?.tree_sha256 || "")
      || typeof value.fixture_identity?.kind !== "string" || !value.fixture_identity.kind) {
    throw new Error("Invalid " + description);
  }
  const projects = new Map();
  for (const project of value.canonical_projects) {
    if (!project || typeof project.name !== "string" || !project.name || projects.has(project.name)
        || !["chromium", "firefox", "webkit"].includes(project.engine)
        || !Number.isInteger(project.count) || project.count < 1) throw new Error("Invalid " + description);
    projects.set(project.name, 0);
  }
  const ids = new Set();
  for (const item of value.cases) {
    if (!item || typeof item.id !== "string" || !item.id || ids.has(item.id)
        || !projects.has(item.project) || typeof item.title !== "string" || !item.title
        || typeof item.file !== "string" || !item.file || !Number.isInteger(item.line) || item.line < 1) {
      throw new Error("Invalid " + description);
    }
    ids.add(item.id);
    projects.set(item.project, projects.get(item.project) + 1);
  }
  if (value.canonical_projects.some(project => projects.get(project.name) !== project.count)) throw new Error("Invalid " + description);
  return value;
}
function existing(file) {
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.nlink !== 1) throw new Error("Preserve existing inventory evidence: " + file);
    return fs.readFileSync(file);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}
function main(argv) {
  if (argv.length !== 4 || argv[0] !== "--config" || argv[2] !== "--output") throw new Error("Usage: inventory.js --config CONFIG --output ARTIFACT.json");
  if (process.env.BIJUX_UI_BROWSER_ENGINE || process.env.BIJUX_UI_PROJECTS) throw new Error("Canonical inventory must be produced before shard selection");
  const configPath = path.resolve(argv[1]), output = path.resolve(argv[3]);
  const config = require(configPath);
  const contract = config.reporter.find(entry => String(entry[0]).endsWith("strict-reporter.js"))?.[1];
  if (!contract || contract.assignedShard) throw new Error("Inventory requires a canonical strict reporter contract");
  fs.mkdirSync(path.dirname(output), { recursive: true });
  const contractPath = output + ".contract.json";
  const previous = existing(output), previousContract = existing(contractPath);
  if (previous) receipt(previous, "existing inventory receipt");
  const contractBytes = Buffer.from(JSON.stringify(contract, null, 2) + "\n");
  if (previousContract && !previousContract.equals(contractBytes)) throw new Error("Preserve existing inventory contract: " + contractPath);
  const staging = fs.mkdtempSync(path.join(path.dirname(output), ".inventory-"));
  const stagedContract = path.join(staging, "contract.json"), stagedOutput = path.join(staging, "inventory.json");
  fs.writeFileSync(stagedContract, contractBytes, { flag: "wx" });
  const result = cp.spawnSync(process.execPath, [require.resolve("@playwright/test/cli"), "test", "--config", configPath, "--list", "--reporter", path.join(__dirname, "inventory-reporter.js")], { stdio: "inherit", env: { ...process.env, BIJUX_UI_SUITE_CONTRACT: stagedContract, BIJUX_UI_INVENTORY: stagedOutput } });
  if (result.error) throw result.error;
  if (result.status !== 0) return result.status ?? 1;
  const current = existing(stagedOutput);
  if (!current) throw new Error("Missing inventory receipt: " + stagedOutput);
  receipt(current, "inventory receipt");
  if (previous && !previous.equals(current)) throw new Error("Preserve existing inventory receipt: " + output);
  if (previous && !existing(output)?.equals(previous)) throw new Error("Existing inventory changed during collection: " + output);
  if (previousContract && !existing(contractPath)?.equals(previousContract)) throw new Error("Existing inventory contract changed during collection: " + contractPath);
  if (!previousContract) fs.copyFileSync(stagedContract, contractPath, fs.constants.COPYFILE_EXCL);
  if (!previous) fs.copyFileSync(stagedOutput, output, fs.constants.COPYFILE_EXCL);
  return 0;
}
if (require.main === module) { try { process.exitCode = main(process.argv.slice(2)); } catch (error) { console.error(error.message); process.exitCode = 1; } }
module.exports = { main };
