"use strict";
const path = require("node:path");
const base = require("./playwright.config.js");

// A focused reader journey is diagnostic evidence, not the complete browser matrix.
module.exports = {
  ...base,
  projects: base.projects.filter(project => project.name === "chromium-desktop"),
  grep: /search initialization yields a real known-answer result/,
  reporter: [
    ["list"],
    ["junit", { outputFile: path.join(process.env.BIJUX_UI_ARTIFACT_ROOT, "junit.xml") }],
  ],
};
