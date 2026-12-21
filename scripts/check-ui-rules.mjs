#!/usr/bin/env node
// Verifies central design token compliance across all stylesheets, JS syntax
// across all scripts and API routes, and absence of legacy/AI artifacts.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const syntaxOnly = process.argv.includes("--syntax");
const root = process.cwd();
const errors = [];

// 1. JS / ESM syntax checks for all scripts/*.js, scripts/*.mjs, api/*.js, sw.js
const jsFiles = [
  "sw.js",
  ...fs.readdirSync("scripts").filter((f) => f.endsWith(".js") || f.endsWith(".mjs")).map((f) => `scripts/${f}`),
  ...fs.readdirSync("api").filter((f) => f.endsWith(".js")).map((f) => `api/${f}`),
];

for (const file of jsFiles) {
  try {
    execFileSync(process.execPath, ["--check", path.join(root, file)], { stdio: "pipe" });
  } catch (err) {
    errors.push(`Syntax check failed in ${file}: ${err.stderr?.toString() || err.message}`);
  }
}

if (!syntaxOnly) {
  // 2. Design token audit across all CSS files outside styles/tokens.css
  const HEX = /#[0-9a-fA-F]{3,8}\b/;
  const RGB = /\brgba?\([^)]+\)/;
  const PX = /(?<![\w.-])-?\d*\.?\d+px\b/g;

  for (const file of fs.readdirSync("styles").sort()) {
    if (file === "tokens.css") continue;
    const rel = `styles/${file}`;
    const raw = fs.readFileSync(rel, "utf8");
    const noComments = raw.replace(/\/\*[\s\S]*?\*\//g, "");
    const lines = noComments.split(/\r?\n/);

    lines.forEach((line, idx) => {
      if (HEX.test(line)) errors.push(`${rel}:${idx + 1} hardcoded hex color outside tokens.css`);
      if (RGB.test(line)) errors.push(`${rel}:${idx + 1} hardcoded rgb/rgba color outside tokens.css`);
      if (!/@media\b/.test(line)) {
        const pxHits = (line.match(PX) || []).filter((v) => v !== "0px" && v !== "1px");
        if (pxHits.length) {
          errors.push(`${rel}:${idx + 1} hardcoded px (${pxHits.join(", ")}) outside tokens.css`);
        }
      }
      if (/enhanced-ui|quick-nav-toggle/.test(line)) {
        errors.push(`${rel}:${idx + 1} legacy removed-theme selector`);
      }
    });
  }

  // 3. Ensure no forbidden AI instruction files are present
  for (const forbidden of ["CLAUDE.md", "AGENTS.md", ".windsurfrules", ".cursor"]) {
    if (fs.existsSync(forbidden)) {
      errors.push(`AI instruction artifact present in workspace: ${forbidden}`);
    }
  }
}

if (errors.length) {
  console.error(`Found ${errors.length} check failure(s):`);
  errors.slice(0, 40).forEach((e) => console.error(`  - ${e}`));
  process.exit(1);
}

console.log(`All checks passed (${jsFiles.length} JS/ESM files checked${syntaxOnly ? "" : ", 100% token compliance verified across styles/"}).`);
