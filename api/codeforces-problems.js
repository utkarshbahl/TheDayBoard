import { CODING, EXTERNAL_URLS, LIMITS, TIMEOUTS } from "../scripts/config.js";
import { checkRateLimit } from "./_rate-limit.js";

// Codeforces problem browser. The public API has no problem
// statements, so statement mode (?contestId=&index=) reads the
// problem page server-side (primary + mirrors), sanitises it, and
// the Coding page renders it in the site theme — problems open
// inside TheDayBoard, not on Codeforces.
// Server-side filtering keeps the 2MB+ problemset off phones and
// lets us space Codeforces calls (their ~1 request / 2s limit is
// what left KR01's solved count as a dash when the browser fired
// user.info and user.status back to back).
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// Warm-instance caches: filtering used to refetch the 2MB problemset
// plus the handle's whole submission history on every change (3s+).
// Now the set is fetched once, presorted once, and solved sets are
// reused briefly, so filter changes answer from memory.
let problemsetCache = null;
const solvedCache = new Map();
async function problemset() {
  if (problemsetCache && Date.now() - problemsetCache.at < CODING.problems.problemsetCacheMs) return problemsetCache;
  const set = await cf("problemset.problems");
  const stats = new Map((set.problemStatistics || []).map((s) => [`${s.contestId}:${s.index}`, s.solvedCount || 0]));
  const all = (set.problems || []).map((p) => ({
    contestId: p.contestId, index: p.index, name: p.name,
    rating: p.rating || null, tags: p.tags || [],
    solvedCount: stats.get(`${p.contestId}:${p.index}`) || 0,
    nameLower: p.name.toLowerCase(),
    codeLower: `${p.contestId}${p.index}`.toLowerCase(),
    tagsLower: (p.tags || []).map((tag) => tag.toLowerCase()),
  }));
  const byRating = (dir) => (a, b) =>
    dir * ((a.rating ?? Number.MAX_SAFE_INTEGER) - (b.rating ?? Number.MAX_SAFE_INTEGER))
    || b.solvedCount - a.solvedCount || a.name.localeCompare(b.name);
  problemsetCache = {
    at: Date.now(), all,
    tags: [...new Set(all.flatMap((p) => p.tags))].sort(),
    ratings: [...new Set(all.map((p) => p.rating).filter(Boolean))].sort((a, b) => a - b),
    sorted: {
      ratingAsc: [...all].sort(byRating(1)),
      ratingDesc: [...all].sort(byRating(-1)),
      solved: [...all].sort((a, b) => b.solvedCount - a.solvedCount || byRating(1)(a, b)),
      name: [...all].sort((a, b) => a.name.localeCompare(b.name)),
    },
  };
  return problemsetCache;
}
async function solvedFor(handle) {
  const hit = solvedCache.get(handle.toLowerCase());
  if (hit && Date.now() - hit.at < CODING.problems.solvedCacheMs) return hit.set;
  const solved = new Set();
  for (let from = 1; ; from += CODING.codeforcesStatusPageSize) {
    const page = await cf(`user.status?handle=${encodeURIComponent(handle)}&from=${from}&count=${CODING.codeforcesStatusPageSize}`);
    for (const item of page) {
      if (item.verdict !== "OK") continue;
      const p = item.problem || {};
      solved.add(`${p.contestId ?? item.contestId ?? ""}:${p.index || ""}`);
    }
    if (page.length < CODING.codeforcesStatusPageSize) break;
    await pause(CODING.codeforcesStatusGapMs);
  }
  solvedCache.set(handle.toLowerCase(), { at: Date.now(), set: solved });
  return solved;
}
async function cf(path) {
  const upstream = await fetch(`${EXTERNAL_URLS.codeforcesApi}${path}`, {
    headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json" },
    signal: AbortSignal.timeout(TIMEOUTS.leetcodeUpstreamMs * 3),
  });
  if (!upstream.ok) throw new Error("upstream");
  const data = await upstream.json();
  if (data.status !== "OK") throw new Error("upstream");
  return data.result;
}

// --- Statement mode: extract + sanitise .problem-statement ---
function extractStatement(html) {
  const start = html.search(/<div[^>]*class="[^"]*problem-statement[^"]*"[^>]*>/i);
  if (start < 0) return null;
  const tagRe = /<\/?div\b[^>]*>/gi;
  tagRe.lastIndex = start;
  let depth = 0, match;
  while ((match = tagRe.exec(html))) {
    if (match[0].startsWith("</")) { depth -= 1; if (depth === 0) return html.slice(start, tagRe.lastIndex); }
    else if (!match[0].endsWith("/>")) depth += 1;
  }
  return null;
}
function cleanTex(tex) {
  let out = tex.trim();
  for (let i = 0; i < 4; i += 1) {
    out = out.replace(/\\d?frac\{([^{}]+)\}\{([^{}]+)\}/g, "($1)/($2)");
  }
  return out
    .replace(/\\le\b/g, "≤").replace(/\\ge\b/g, "≥").replace(/\\neq?\b/g, "≠")
    .replace(/\\times\b/g, "×").replace(/\\cdot\b/g, "·").replace(/\\ldots\b/g, "…")
    .replace(/\\dots\b/g, "…").replace(/\\infty\b/g, "∞").replace(/\\sum\b/g, "Σ")
    .replace(/\\sqrt\{([^{}]+)\}/g, "√($1)")
    .replace(/\\(?:text|mathrm|mathbf|mathit|operatorname)\{([^{}]+)\}/g, "$1")
    .replace(/\\[,;:! ]/g, " ").replace(/[{}]/g, "");
}
function sanitiseStatement(raw) {
  let html = raw
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<(iframe|object|embed|form|input|button|link|meta|noscript)[\s\S]*?(?:<\/\1>|\/?>)/gi, "");
  // Header (title + limits) is rendered by our own sheet header.
  const limits = [];
  const headerStart = html.search(/<div[^>]*class="[^"]*\bheader\b[^"]*"[^>]*>/i);
  if (headerStart >= 0) {
    const tagRe = /<\/?div\b[^>]*>/gi;
    tagRe.lastIndex = headerStart;
    let depth = 0, match, headerEnd = -1;
    while ((match = tagRe.exec(html))) {
      if (match[0].startsWith("</")) { depth -= 1; if (depth === 0) { headerEnd = tagRe.lastIndex; break; } }
      else if (!match[0].endsWith("/>")) depth += 1;
    }
    if (headerEnd > headerStart) {
      const header = html.slice(headerStart, headerEnd);
      for (const part of header.matchAll(/<div[^>]*class="[^"]*(?:time-limit|memory-limit)[^"]*"[^>]*>([\s\S]*?)<\/div>\s*(?=<div|<\/div>)/gi)) {
        const text = part[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
        if (text) limits.push(text);
      }
      html = html.slice(0, headerStart) + html.slice(headerEnd);
    }
  }
  // Maths: $$$...$$$ / $$...$$ -> readable styled text, no MathJax.
  html = html.replace(/\$\$\$([\s\S]*?)\$\$\$/g, (_, tex) => `<span class="cf-math">${cleanTex(tex)}</span>`)
    .replace(/\$\$([\s\S]*?)\$\$/g, (_, tex) => `<span class="cf-math cf-math-block">${cleanTex(tex)}</span>`);
  // Keep only safe attributes; resolve relative links/images.
  html = html.replace(/<([a-zA-Z][\w-]*)\b([^>]*)>/g, (whole, tag, attrs) => {
    const name = tag.toLowerCase();
    const keep = [];
    for (const attr of attrs.matchAll(/([a-zA-Z-]+)\s*=\s*"([^"]*)"|([a-zA-Z-]+)\s*=\s*'([^']*)'/g)) {
      const key = (attr[1] || attr[3]).toLowerCase();
      const value = attr[2] ?? attr[4] ?? "";
      if (key === "class" && /^(sample-tests|sample-test|input|output|title|note|section-title|tex-font-style-\w+|epigraph|problem-statement|cf-math|cf-math cf-math-block|input-specification|output-specification)$/.test(value.trim())) keep.push(`class="${value.trim()}"`);
      else if (name === "a" && key === "href" && !/^javascript:/i.test(value)) {
        const href = value.startsWith("//") ? `https:${value}` : value.startsWith("/") ? `https://codeforces.com${value}` : value;
        if (/^https?:\/\//i.test(href)) keep.push(`href="${href}" target="_blank" rel="noopener noreferrer"`);
      } else if (name === "img" && key === "src") {
        const src = value.startsWith("//") ? `https:${value}` : value.startsWith("/") ? `https://codeforces.com${value}` : value;
        if (/^https?:\/\//i.test(src)) keep.push(`src="${src}" loading="lazy"`);
      } else if (name === "img" && key === "alt") keep.push(`alt="${value.replace(/"/g, "")}"`);
      else if ((key === "colspan" || key === "rowspan") && /^\d{1,2}$/.test(value)) keep.push(`${key}="${value}"`);
    }
    return `<${name}${keep.length ? ` ${keep.join(" ")}` : ""}>`;
  });
  return { html: html.trim(), limits };
}

// Reader fallback may return markdown instead of HTML: convert the
// statement part to the same safe markup the sheet styles.
function escapeText(value) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
function markdownStatement(text) {
  if (!text.includes("Markdown Content:") && !/^#{1,3}\s/m.test(text)) return null;
  let body = text.split("Markdown Content:").pop().trim();
  const cut = body.search(/\n#{1,3}\s*(?:Problem|Statement)\b/i);
  if (cut > 0) body = body.slice(cut);
  if (body.length < 80 || /just a moment|cloudflare|attention required/i.test(body.slice(0, 400))) return null;
  const html = [];
  let inCode = false;
  for (const line of body.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.startsWith("```")) { html.push(inCode ? "</pre>" : "<pre>"); inCode = !inCode; continue; }
    if (inCode) { html.push(`${escapeText(line)}\n`); continue; }
    if (!trimmed) continue;
    const heading = trimmed.match(/^#{1,4}\s+(.*)$/);
    if (heading) { html.push(`<div class="section-title">${escapeText(heading[1])}</div>`); continue; }
    const clean = escapeText(trimmed)
      .replace(/!\[([^\]]*)\]\((https?:[^)\s]+)\)/g, '<img src="$2" alt="$1" loading="lazy">')
      .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
      .replace(/\$\$\$([\s\S]*?)\$\$\$/g, (_, tex) => `<span class="cf-math">${cleanTex(tex)}</span>`)
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    html.push(`<p>${clean}</p>`);
  }
  if (inCode) html.push("</pre>");
  const joined = html.join("");
  return joined.length > 80 ? joined : null;
}

async function fetchStatement(url, timeoutMs, extraHeaders = {}) {
  const upstream = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36", Accept: "text/html,application/xhtml+xml", "Accept-Language": "en-US,en;q=0.9", ...extraHeaders },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!upstream.ok) throw new Error(`http ${upstream.status}`);
  const text = await upstream.text();
  const raw = extractStatement(text) || markdownStatement(text);
  if (!raw) throw new Error("no statement");
  const { html, limits } = sanitiseStatement(raw);
  if (!html || html.length < 40) throw new Error("empty statement");
  return { html, limits };
}

// Dataset source (open-r1/codeforces): structured statement fields
// for most of the archive, used when every page mirror is blocked.
function datasetSection(title, text) {
  if (!text) return "";
  const paragraphs = String(text).split(/\n{2,}/).map((part) => {
    const clean = escapeText(part.trim())
      .replace(/\$\$\$([\s\S]*?)\$\$\$/g, (_, tex) => `<span class="cf-math">${cleanTex(tex)}</span>`)
      .replace(/\n/g, "<br>");
    return clean ? `<p>${clean}</p>` : "";
  }).join("");
  return paragraphs ? `${title ? `<div class="section-title">${escapeText(title)}</div>` : ""}${paragraphs}` : "";
}
async function datasetStatement(contestId, index) {
  const where = encodeURIComponent(`"id"='${contestId}/${index}'`);
  const upstream = await fetch(`${EXTERNAL_URLS.codeforcesStatementDataset}${where}`, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(CODING.problems.readerTimeoutMs),
  });
  if (!upstream.ok) throw new Error(`http ${upstream.status}`);
  const data = await upstream.json();
  const row = data.rows?.[0]?.row;
  if (!row?.description) throw new Error("not in dataset");
  const examples = (row.examples || []).map((example) =>
    `<div class="sample-test"><div class="input"><div class="title">Input</div><pre>${escapeText(String(example.input || ""))}</pre></div>`
    + `<div class="output"><div class="title">Output</div><pre>${escapeText(String(example.output || ""))}</pre></div></div>`).join("");
  const html = datasetSection("", row.description)
    + datasetSection("Input", row.input_format)
    + datasetSection("Output", row.output_format)
    + datasetSection("Interaction", row.interaction_format)
    + (examples ? `<div class="section-title">Examples</div><div class="sample-tests">${examples}</div>` : "")
    + datasetSection("Note", row.note);
  const limits = [
    row.time_limit ? `time limit per test ${row.time_limit} seconds` : "",
    row.memory_limit ? `memory limit per test ${row.memory_limit} megabytes` : "",
  ].filter(Boolean);
  return { html, limits };
}

async function statement(request, response, contestId, index) {
  const path = `${contestId}/${encodeURIComponent(index)}`;
  // Mirrors in parallel, first real statement wins: Codeforces
  // 403s some hosts, so sequential tries made opens hang.
  const sources = EXTERNAL_URLS.codeforcesProblemMirrors.map((base) => ({
    host: new URL(base).host,
    run: () => fetchStatement(`${base}${path}`, CODING.problems.mirrorTimeoutMs),
  }));
  sources.push({
    host: new URL(EXTERNAL_URLS.codeforcesProblemArchive).host,
    run: () => fetchStatement(`${EXTERNAL_URLS.codeforcesProblemArchive}${path}`, CODING.problems.readerTimeoutMs),
  });
  sources.push({
    host: new URL(EXTERNAL_URLS.codeforcesStatementDataset).host,
    run: () => datasetStatement(contestId, index),
  });
  sources.push({
    host: new URL(EXTERNAL_URLS.codeforcesProblemReader).host,
    run: () => fetchStatement(
      `${EXTERNAL_URLS.codeforcesProblemReader}${EXTERNAL_URLS.codeforcesProblem}${path}`,
      CODING.problems.readerTimeoutMs,
      { "X-Respond-With": "html", "X-Target-Selector": ".problem-statement" }),
  });
  const diagnostics = [];
  const attempts = sources.map(({ host, run }) => run().catch((error) => {
    diagnostics.push(`${host}: ${error.message}`);
    throw error;
  }));
  try {
    const { html, limits } = await Promise.any(attempts);
    response.setHeader("Cache-Control", `s-maxage=${CODING.problems.statementCacheSeconds}, stale-while-revalidate=${CODING.problems.statementStaleSeconds}`);
    return response.status(200).json({ contestId: Number(contestId), index, limits, html });
  } catch {
    console.error("statement unavailable", contestId, index, diagnostics.join("; "));
    return response.status(502).json({ error: "unavailable", diagnostics });
  }
}
export default async function handler(request, response) {
  if (request.method !== "GET") { response.setHeader("Allow", "GET"); return response.status(405).json({ error: "Method not allowed" }); }
  if (!checkRateLimit(request, response, "codeforcesProblems")) return;
  const origin = request.headers.origin;
  if (origin) { try { if (new URL(origin).host !== request.headers.host) return response.status(403).json({ error: "Forbidden" }); } catch { return response.status(403).json({ error: "Forbidden" }); } }
  const q = request.query || {};
  if (q.contestId || q.index) {
    const contestId = String(q.contestId || "").trim();
    const index = String(q.index || "").trim();
    if (!/^\d{1,7}$/.test(contestId) || !/^[A-Za-z0-9]{1,4}$/.test(index)) {
      return response.status(400).json({ error: "Invalid problem" });
    }
    return statement(request, response, contestId, index);
  }
  const handle = String(q.handle || "").trim();
  if (handle && !/^[\w.-]{1,40}$/.test(handle)) return response.status(400).json({ error: "Invalid handle" });
  const rating = Number(q.rating) || null;
  const tag = String(q.tag || "").trim().toLowerCase();
  const search = String(q.search || "").trim().toLowerCase();
  const sort = ["ratingAsc", "ratingDesc", "solved", "name"].includes(q.sort) ? q.sort : "ratingAsc";
  const showSolved = q.showSolved === "true";
  const offset = Math.max(0, Number(q.offset) || 0);
  const limit = Math.min(CODING.problems.maxPageSize, Math.max(1, Number(q.limit) || CODING.problems.pageSize));
  try {
    const solved = handle ? await solvedFor(handle) : new Set();
    if (handle && !(problemsetCache && Date.now() - problemsetCache.at < CODING.problems.problemsetCacheMs))
      await pause(CODING.codeforcesStatusGapMs);
    const { tags, ratings, sorted } = await problemset();
    const filtered = sorted[sort].filter((p) => {
      p.solved = solved.has(`${p.contestId}:${p.index}`);
      return (showSolved || !p.solved)
        && (!rating || p.rating === rating)
        && (!tag || p.tagsLower.includes(tag))
        && (!search || p.nameLower.includes(search) || p.codeLower.includes(search));
    });
    response.setHeader("Cache-Control", `s-maxage=${LIMITS.leetcodeCacheSeconds}, stale-while-revalidate=${LIMITS.leetcodeStaleSeconds}`);
    return response.status(200).json({
      total: filtered.length, offset, limit, tags, ratings,
      solvedTotal: solved.size, handle: handle || null,
      problems: filtered.slice(offset, offset + limit)
        .map(({ nameLower, codeLower, tagsLower, ...problem }) => problem),
    });
  } catch {
    return response.status(502).json({ error: "unavailable" });
  }
}
