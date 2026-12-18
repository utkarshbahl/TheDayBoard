import { supabase } from "./supabase.js";

const panel = document.querySelector("#instagramAnalyzerPanel");
const disabledNotice = document.querySelector("#instagramAnalyzerDisabled");
const form = document.querySelector("#instagramExportForm");
const fileInput = document.querySelector("#instagramExportFile");
const analyzeButton = document.querySelector("#analyzeInstagramExport");
const clearButton = document.querySelector("#clearInstagramAnalysis");
const status = document.querySelector("#instagramAnalyzerStatus");
const results = document.querySelector("#instagramAnalyzerResults");
const summary = document.querySelector("#instagramSummary");
const relationshipFilter = document.querySelector("#instagramRelationshipFilter");
const relationshipSearch = document.querySelector("#instagramRelationshipSearch");
const relationshipList = document.querySelector("#instagramRelationshipList");
const listDescription = document.querySelector("#instagramListDescription");
const snapshotLabel = document.querySelector("#instagramSnapshotLabel");
const MAX_ARCHIVE_BYTES = 100 * 1024 * 1024;
const MAX_JSON_BYTES = 50 * 1024 * 1024;
const MAX_TOTAL_JSON_BYTES = 100 * 1024 * 1024;
let relationshipData = null;

const settingResult = await supabase.from("site_settings").select("value").eq("key", "instagram_analyzer_enabled").maybeSingle();
if (!settingResult.error && settingResult.data?.value === "false") {
  panel.hidden = true;
  disabledNotice.hidden = false;
}

const classifyFilename = (filename) => {
  const basename = filename.replaceAll("\\", "/").split("/").pop().toLowerCase();
  if (/^followers(?:_\d+)?\.json$/.test(basename)) return "followers";
  if (/^following(?:_\d+)?\.json$/.test(basename)) return "following";
  return null;
};

const zipEntriesForRelationships = async (buffer) => {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const searchStart = Math.max(0, bytes.length - 22 - 65535);
  let endOffset = -1;
  for (let offset = bytes.length - 22; offset >= searchStart; offset -= 1) {
    if (view.getUint32(offset, true) === 0x06054b50) { endOffset = offset; break; }
  }
  if (endOffset < 0) throw new Error("This ZIP file is incomplete or invalid.");
  const diskNumber = view.getUint16(endOffset + 4, true);
  const directoryDisk = view.getUint16(endOffset + 6, true);
  const entriesOnDisk = view.getUint16(endOffset + 8, true);
  const entryCount = view.getUint16(endOffset + 10, true);
  const directorySize = view.getUint32(endOffset + 12, true);
  const directoryOffset = view.getUint32(endOffset + 16, true);
  if (diskNumber !== 0 || directoryDisk !== 0 || entriesOnDisk !== entryCount
    || entryCount === 0xffff || directorySize === 0xffffffff || directoryOffset === 0xffffffff) {
    throw new Error("This ZIP uses a format that this browser analyzer cannot read. Download the Followers and following export by itself.");
  }
  if (directoryOffset + directorySize > endOffset) throw new Error("The ZIP directory is invalid.");
  const decoder = new TextDecoder("utf-8");
  const targets = [];
  let totalUncompressed = 0;
  let offset = directoryOffset;
  let inflateRawSync = null;
  for (let index = 0; index < entryCount; index += 1) {
    if (offset + 46 > bytes.length || view.getUint32(offset, true) !== 0x02014b50) throw new Error("The ZIP directory contains an invalid entry.");
    const flags = view.getUint16(offset + 8, true);
    const method = view.getUint16(offset + 10, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const uncompressedSize = view.getUint32(offset + 24, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const localHeaderOffset = view.getUint32(offset + 42, true);
    const nameStart = offset + 46;
    const nextOffset = nameStart + nameLength + extraLength + commentLength;
    if (nextOffset > bytes.length) throw new Error("The ZIP directory contains an invalid filename.");
    const filename = decoder.decode(bytes.subarray(nameStart, nameStart + nameLength));
    const kind = classifyFilename(filename);
    if (kind) {
      if (flags & 1) throw new Error("The relationship files in this ZIP are encrypted. Download an unencrypted JSON export from Instagram.");
      if (uncompressedSize > MAX_JSON_BYTES) throw new Error("A follower list in this ZIP is too large to process in the browser.");
      totalUncompressed += uncompressedSize;
      if (totalUncompressed > MAX_TOTAL_JSON_BYTES) throw new Error("The follower files exceed the browser processing limit. Export only Followers and following as JSON.");
      if (localHeaderOffset + 30 > bytes.length || view.getUint32(localHeaderOffset, true) !== 0x04034b50) throw new Error("A follower file in this ZIP is invalid.");
      const localNameLength = view.getUint16(localHeaderOffset + 26, true);
      const localExtraLength = view.getUint16(localHeaderOffset + 28, true);
      const dataStart = localHeaderOffset + 30 + localNameLength + localExtraLength;
      const dataEnd = dataStart + compressedSize;
      if (dataEnd > bytes.length) throw new Error("A follower file in this ZIP is incomplete.");
      const compressed = bytes.subarray(dataStart, dataEnd);
      let data;
      if (method === 0) data = compressed;
      else if (method === 8) {
        if (!inflateRawSync) ({ inflateRawSync } = await import("https://esm.sh/fflate@0.8.2"));
        data = inflateRawSync(compressed);
      } else throw new Error(`The ZIP uses unsupported compression for ${filename}.`);
      if (data.byteLength !== uncompressedSize) throw new Error(`The file ${filename} did not decompress correctly.`);
      targets.push({ filename, kind, data });
    }
    offset = nextOffset;
  }
  return targets;
};

const jsonFilesFromSelection = async (files) => {
  const selected = [];
  for (const file of files) {
    const isZip = file.name.toLowerCase().endsWith(".zip") || file.type === "application/zip";
    if (isZip) {
      if (file.size > MAX_ARCHIVE_BYTES) throw new Error("This ZIP is larger than 100 MB. Request only Followers and following from Instagram to create a smaller export.");
      selected.push(...await zipEntriesForRelationships(await file.arrayBuffer()));
      continue;
    }
    if (!file.name.toLowerCase().endsWith(".json") && file.type !== "application/json") continue;
    if (file.size > MAX_JSON_BYTES) throw new Error(`${file.name} is too large to process in the browser.`);
    selected.push({ filename: file.name, kind: classifyFilename(file.name), data: new Uint8Array(await file.arrayBuffer()) });
  }
  return selected;
};

const usernameFromEntry = (entry, stringData) => {
  const candidate = stringData?.value || entry?.title || entry?.username || entry?.value || stringData?.href || "";
  let username = String(candidate).trim();
  if (/^https?:\/\//i.test(username)) {
    try { username = new URL(username).pathname.split("/").filter(Boolean).at(-1) || ""; }
    catch { return ""; }
  }
  username = username.replace(/^@/, "").replace(/\/$/, "");
  return /^[a-z0-9._]{1,30}$/i.test(username) ? username : "";
};

const recordsForFile = (json, kind, filename) => {
  const relationKey = `relationships_${kind}`;
  const list = Array.isArray(json) ? json : json?.[relationKey];
  if (!Array.isArray(list)) throw new Error(`${filename} does not look like an Instagram ${kind} list.`);
  const records = [];
  list.forEach((entry) => {
    const stringData = Array.isArray(entry?.string_list_data) ? entry.string_list_data : [entry];
    stringData.forEach((item) => {
      const username = usernameFromEntry(entry, item);
      if (!username) return;
      const rawTimestamp = Number(item?.timestamp ?? entry?.timestamp);
      const timestamp = Number.isFinite(rawTimestamp) && rawTimestamp > 0 ? rawTimestamp : null;
      records.push({ username, key: username.toLocaleLowerCase(), timestamp });
    });
  });
  return records;
};

const makeRelationshipMap = (records) => {
  const map = new Map();
  records.forEach((record) => {
    const previous = map.get(record.key);
    if (!previous || (record.timestamp && (!previous.timestamp || record.timestamp > previous.timestamp))) map.set(record.key, record);
  });
  return map;
};

const formatDate = (timestamp) => {
  if (!timestamp) return "date not included in export";
  const milliseconds = timestamp > 1e12 ? timestamp : timestamp * 1000;
  const date = new Date(milliseconds);
  return Number.isNaN(date.getTime()) ? "date not included in export" : date.toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
};

const mutualFollowMessage = (following, follower) => {
  if (!following.timestamp || !follower.timestamp) return "You follow each other · follow dates unavailable";
  if (following.timestamp < follower.timestamp) return `You followed first · followed back ${formatDate(follower.timestamp)}`;
  if (follower.timestamp < following.timestamp) return `They followed first · you followed back ${formatDate(following.timestamp)}`;
  return `You followed each other around ${formatDate(following.timestamp)}`;
};

const prepareAnalysis = (files) => {
  const followerRows = [];
  const followingRows = [];
  let hasFollowersFile = false;
  let hasFollowingFile = false;
  for (const file of files) {
    const parsed = JSON.parse(new TextDecoder().decode(file.data));
    const kind = file.kind || (Array.isArray(parsed?.relationships_followers) ? "followers" : Array.isArray(parsed?.relationships_following) ? "following" : null);
    if (kind === "followers") { hasFollowersFile = true; followerRows.push(...recordsForFile(parsed, kind, file.filename)); }
    if (kind === "following") { hasFollowingFile = true; followingRows.push(...recordsForFile(parsed, kind, file.filename)); }
  }
  if (!hasFollowersFile || !hasFollowingFile) {
    throw new Error("The export must include both follower and following lists. Select the Instagram ZIP or both JSON files.");
  }
  const followers = makeRelationshipMap(followerRows);
  const following = makeRelationshipMap(followingRows);
  const notFollowingBack = [...following.values()].filter((record) => !followers.has(record.key));
  const youDoNotFollow = [...followers.values()].filter((record) => !following.has(record.key));
  const mutual = [...following.values()].filter((record) => followers.has(record.key)).map((record) => ({ following: record, follower: followers.get(record.key) }));
  mutual.sort((left, right) => Math.max(right.following.timestamp || 0, right.follower.timestamp || 0) - Math.max(left.following.timestamp || 0, left.follower.timestamp || 0));
  return { followers, following, notFollowingBack, youDoNotFollow, mutual };
};

const profileLink = (username) => {
  const link = document.createElement("a");
  link.textContent = `@${username}`;
  link.href = `https://www.instagram.com/${encodeURIComponent(username)}/`;
  link.target = "_blank"; link.rel = "noopener noreferrer";
  return link;
};

const currentListRows = () => {
  if (!relationshipData) return [];
  const type = relationshipFilter.value;
  if (type === "not-following-back") return relationshipData.notFollowingBack.map((record) => ({ username: record.username, detail: `You follow them · ${formatDate(record.timestamp)}` }));
  if (type === "you-dont-follow") return relationshipData.youDoNotFollow.map((record) => ({ username: record.username, detail: `They follow you · ${formatDate(record.timestamp)}` }));
  return relationshipData.mutual.map(({ following, follower }) => ({ username: following.username, detail: mutualFollowMessage(following, follower), timestamp: Math.max(following.timestamp || 0, follower.timestamp || 0) }));
};

const renderRelationshipList = () => {
  const descriptions = {
    "not-following-back": "Accounts you follow that are not in your follower list from this export.",
    "you-dont-follow": "Accounts in your follower list that are not in your following list.",
    mutual: "Accounts where both lists show a follow. Dates are based on the timestamps in your export.",
  };
  listDescription.textContent = descriptions[relationshipFilter.value];
  const query = relationshipSearch.value.trim().replace(/^@/, "").toLocaleLowerCase();
  const rows = currentListRows().filter((row) => row.username.toLocaleLowerCase().includes(query));
  relationshipList.replaceChildren();
  if (!rows.length) {
    const empty = document.createElement("li"); empty.className = "instagram-empty";
    empty.textContent = query ? "No usernames match your search." : "No accounts in this list.";
    relationshipList.append(empty);
    return;
  }
  rows.forEach((row) => {
    const item = document.createElement("li"); item.className = "instagram-relationship-row";
    const account = document.createElement("div"); account.append(profileLink(row.username));
    const detail = document.createElement("small"); detail.textContent = row.detail; account.append(detail);
    item.append(account); relationshipList.append(item);
  });
};

const renderAnalysis = () => {
  const mutualCount = relationshipData.mutual.length;
  const stats = [
    [relationshipData.followers.size, "Followers in export"],
    [relationshipData.following.size, "Following in export"],
    [mutualCount, "Follow each other"],
    [relationshipData.notFollowingBack.length, "Don’t follow you back"],
    [relationshipData.youDoNotFollow.length, "You don’t follow back"],
  ];
  summary.replaceChildren(...stats.map(([value, label]) => {
    const card = document.createElement("div"); card.className = "instagram-stat";
    const number = document.createElement("strong"); number.textContent = Number(value).toLocaleString();
    const caption = document.createElement("span"); caption.textContent = label;
    card.append(number, caption); return card;
  }));
  snapshotLabel.textContent = `Compared from ${relationshipData.followers.size.toLocaleString()} follower entries and ${relationshipData.following.size.toLocaleString()} following entries.`;
  results.hidden = false; clearButton.hidden = false;
  renderRelationshipList();
};

const downloadCsv = () => {
  if (!relationshipData) return;
  const rows = [["username", "relationship", "you_followed_at", "they_followed_at", "follow_back_timing"]];
  const isoDate = (timestamp) => {
    if (!timestamp) return "";
    const value = timestamp > 1e12 ? timestamp : timestamp * 1000;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "" : date.toISOString();
  };
  relationshipData.following.forEach((following) => {
    const follower = relationshipData.followers.get(following.key);
    rows.push([following.username, follower ? "mutual" : "does_not_follow_back", isoDate(following.timestamp), isoDate(follower?.timestamp), follower ? mutualFollowMessage(following, follower) : ""]);
  });
  relationshipData.youDoNotFollow.forEach((follower) => rows.push([follower.username, "you_do_not_follow_back", "", isoDate(follower.timestamp), ""]));
  const csv = rows.map((row) => row.map((value) => `"${String(value).replaceAll('"', '""')}"`).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a"); link.href = url; link.download = "instagram-relationship-report.csv"; link.click();
  URL.revokeObjectURL(url);
};

fileInput.addEventListener("change", () => {
  analyzeButton.disabled = fileInput.files.length === 0;
  status.textContent = fileInput.files.length ? `${fileInput.files.length} file${fileInput.files.length === 1 ? "" : "s"} selected. They will be analyzed only in this browser.` : "";
});
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!fileInput.files.length) return;
  analyzeButton.disabled = true;
  clearButton.hidden = true;
  status.textContent = "Reading the export locally…";
  try {
    const files = await jsonFilesFromSelection([...fileInput.files]);
    if (!files.length) throw new Error("No followers or following JSON files were found. Select the Instagram export ZIP or the two JSON files inside it.");
    relationshipData = prepareAnalysis(files);
    renderAnalysis();
    status.textContent = `Analysis complete. Processed ${files.length} relationship file${files.length === 1 ? "" : "s"} in this browser.`;
  } catch (error) {
    relationshipData = null;
    results.hidden = true;
    status.textContent = error instanceof SyntaxError
      ? "A follower file could not be read as JSON. Re-request the export in JSON format and select the Followers and following category."
      : error?.message || "The export could not be analyzed.";
  } finally {
    analyzeButton.disabled = fileInput.files.length === 0;
  }
});
relationshipFilter.addEventListener("change", renderRelationshipList);
relationshipSearch.addEventListener("input", renderRelationshipList);
clearButton.addEventListener("click", () => {
  relationshipData = null;
  fileInput.value = "";
  analyzeButton.disabled = true;
  clearButton.hidden = true;
  results.hidden = true;
  summary.replaceChildren(); relationshipList.replaceChildren(); relationshipSearch.value = "";
  status.textContent = "Results cleared. The export was only held in memory while this page was open.";
});
document.querySelector("#downloadInstagramReport").addEventListener("click", downloadCsv);
