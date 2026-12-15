const { randomBytes } = require("node:crypto");

const MAX_BYTES = 4 * 1024 * 1024;

function json(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.end(JSON.stringify(body));
}

module.exports = async function speedTest(req, res) {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
  res.setHeader("X-Content-Type-Options", "nosniff");

  const fetchSite = req.headers["sec-fetch-site"];
  const origin = req.headers.origin;
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") {
    json(res, 403, { error: "Use the speed test from TheDayBoard." });
    return;
  }
  if (origin) {
    let originHost = "";
    try { originHost = new URL(origin).host; } catch {}
    if (!originHost || originHost !== req.headers.host) {
      json(res, 403, { error: "Use the speed test from TheDayBoard." });
      return;
    }
  }

  if (req.method === "GET" && req.query?.mode === "ping") {
    res.statusCode = 204;
    res.end();
    return;
  }

  if (req.method === "GET" && req.query?.mode === "download") {
    const bytes = Number.parseInt(String(req.query.bytes ?? ""), 10);
    if (!Number.isInteger(bytes) || bytes < 1 || bytes > MAX_BYTES) {
      json(res, 400, { error: "Choose a valid download size." });
      return;
    }
    const payload = randomBytes(bytes);
    res.statusCode = 200;
    res.setHeader("Content-Type", "application/octet-stream");
    res.setHeader("Content-Length", String(payload.byteLength));
    res.end(payload);
    return;
  }

  if (req.method === "POST") {
    let received = 0;
    try {
      for await (const chunk of req) {
        received += chunk.length;
        if (received > MAX_BYTES) {
          json(res, 413, { error: "Upload is larger than the allowed test size." });
          return;
        }
      }
    } catch {
      json(res, 400, { error: "The upload could not be read." });
      return;
    }
    json(res, 200, { bytes: received });
    return;
  }

  res.setHeader("Allow", "GET, POST");
  json(res, 405, { error: "Method not allowed." });
};

module.exports.config = {
  api: { bodyParser: false },
  maxDuration: 10,
};
