#!/usr/bin/env node
// Checks ONLY the lines you added or changed (so legacy code never blocks you).
// Rules come from AGENTS.md. Settings live in ui-rules.config.json.
//
// Usage:
//   node scripts/check-ui-rules.mjs                 compare against baseRef (default origin/main)
//   node scripts/check-ui-rules.mjs --base main     compare against another ref
//   node scripts/check-ui-rules.mjs --staged        check staged changes only
//   node scripts/check-ui-rules.mjs --working       check uncommitted changes (staged and unstaged)
//
// Silence a single justified line with a comment containing: ui-rules-ignore

import { execSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";

const config = existsSync("ui-rules.config.json")
  ? JSON.parse(readFileSync("ui-rules.config.json", "utf8"))
  : {};

const exts = config.checkedExtensions ?? [".css", ".scss", ".js", ".jsx", ".ts", ".tsx", ".vue", ".svelte", ".html"];
const allowed = config.allowedPathPrefixes ?? [];
const classic = config.classicPaths ?? [];
const allowedPx = new Set(config.allowedPx ?? ["0px", "1px"]);

const args = process.argv.slice(2);
const argValue = (flag) => {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : undefined;
};

let diffCmd;
if (args.includes("--staged")) diffCmd = "git diff --cached --unified=0 --no-color";
else if (args.includes("--working")) diffCmd = "git diff HEAD --unified=0 --no-color";
else {
  const base = argValue("--base") ?? config.baseRef ?? "origin/main";
  diffCmd = `git diff ${base}...HEAD --unified=0 --no-color`;
}

let diff = "";
try {
  diff = execSync(diffCmd, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
} catch (err) {
  console.error(`Could not run: ${diffCmd}\n${err.message}`);
  process.exit(2);
}

const startsWithAny = (path, prefixes) => prefixes.some((p) => path.startsWith(p));
const findings = [];
const classicTouched = new Set();

const HEX = /#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/;
const PX = /(?<![\w.-])-?\d*\.?\d+px\b/g;
const SECRETS = [
  [/eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}/, "JWT-like key (move to env vars)"],
  [/https:\/\/[a-z0-9]{15,}\.supabase\.co/, "Supabase URL (use env var)"],
  [/\b(?:sk|pk)_(?:live|test)_[A-Za-z0-9]+/, "payment key (use env var)"],
];

let file = null;
let line = 0;

for (const raw of diff.split("\n")) {
  if (raw.startsWith("+++ ")) {
    file = raw === "+++ /dev/null" ? null : raw.slice(6);
    if (file && startsWithAny(file, classic)) classicTouched.add(file);
    continue;
  }
  const hunk = raw.match(/^@@ -\d+(?:,\d+)? \+(\d+)/);
  if (hunk) {
    line = Number(hunk[1]);
    continue;
  }
  if (!file || !raw.startsWith("+") || raw.startsWith("+++")) continue;

  const text = raw.slice(1);
  const currentLine = line++;
  const ext = file.slice(file.lastIndexOf("."));
  if (!exts.includes(ext)) continue;
  if (startsWithAny(file, allowed)) continue;
  if (text.includes("ui-rules-ignore")) continue;

  for (const [re, label] of SECRETS) {
    if (re.test(text)) findings.push({ file, line: currentLine, label, text });
  }

  if (HEX.test(text) && !/^\s*(\/\/|\/\*|\*)/.test(text)) {
    findings.push({ file, line: currentLine, label: "hardcoded colour (use a design token)", text });
  }

  const isMedia = /@media|matchMedia|breakpoint/i.test(text);
  if (!isMedia) {
    const bad = (text.match(PX) ?? []).filter((m) => !allowedPx.has(m));
    if (bad.length) {
      findings.push({ file, line: currentLine, label: `hardcoded size ${bad.join(", ")} (use spacing, size, or radius tokens)`, text });
    }
  }
}

let failed = false;

if (classicTouched.size) {
  failed = true;
  console.error("\nClassic files were modified (protected by AGENTS.md section 1):");
  for (const f of classicTouched) console.error(`  - ${f}`);
  console.error("Only change classic when the user explicitly asks. Otherwise revert these files.");
}

if (findings.length) {
  failed = true;
  console.error(`\nFound ${findings.length} rule violation(s) on changed lines:\n`);
  for (const f of findings) {
    console.error(`${f.file}:${f.line}  ${f.label}\n    ${f.text.trim().slice(0, 140)}`);
  }
  console.error("\nFix by moving the value into the tokens, config, or env files. See AGENTS.md section 0.");
  console.error("A single justified exception can carry a comment containing: ui-rules-ignore");
}

if (failed) process.exit(1);
console.log("UI rules check passed: no hardcoded values or classic edits on changed lines.");
