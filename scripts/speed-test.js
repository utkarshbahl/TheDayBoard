const form = document.getElementById("speedTestForm");
if (form) {
  const button = document.getElementById("speedTestButton");
  const status = document.getElementById("speedTestStatus");
  const latencyResult = document.getElementById("speedTestLatency");
  const downloadResult = document.getElementById("speedTestDownload");
  const uploadResult = document.getElementById("speedTestUpload");
  const DOWNLOAD_BYTES = 3 * 1024 * 1024;
  const UPLOAD_BYTES = 2 * 1024 * 1024;

  const median = (values) => {
    const sorted = [...values].sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  };

  function speedMbps(bytes, milliseconds) {
    return (bytes * 8) / (milliseconds * 1000);
  }

  async function request(path, options = {}) {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 90000);
    try {
      return await fetch(path, { ...options, signal: controller.signal, cache: "no-store" });
    } finally {
      window.clearTimeout(timeout);
    }
  }

  function randomPayload(size) {
    const bytes = new Uint8Array(size);
    for (let offset = 0; offset < size; offset += 65536) {
      crypto.getRandomValues(bytes.subarray(offset, Math.min(offset + 65536, size)));
    }
    return bytes;
  }

  async function measureLatency() {
    const pingUrl = `/api/speed-test?mode=ping&nonce=${crypto.randomUUID()}`;
    const warmup = await request(pingUrl);
    if (!warmup.ok) throw new Error("The speed test server did not respond.");
    const samples = [];
    for (let sample = 0; sample < 3; sample += 1) {
      const started = performance.now();
      const response = await request(`/api/speed-test?mode=ping&nonce=${crypto.randomUUID()}`);
      if (!response.ok) throw new Error("Latency could not be measured.");
      samples.push(performance.now() - started);
    }
    return median(samples);
  }

  async function measureDownload() {
    const url = `/api/speed-test?mode=download&bytes=${DOWNLOAD_BYTES}&nonce=${crypto.randomUUID()}`;
    const started = performance.now();
    const response = await request(url);
    if (!response.ok) throw new Error("The download test failed.");
    const payload = await response.arrayBuffer();
    return speedMbps(payload.byteLength, performance.now() - started);
  }

  async function measureUpload() {
    const payload = randomPayload(UPLOAD_BYTES);
    const started = performance.now();
    const response = await request("/api/speed-test", {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream" },
      body: payload,
    });
    if (!response.ok) throw new Error("The upload test failed.");
    const result = await response.json();
    return speedMbps(result.bytes, performance.now() - started);
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    button.disabled = true;
    button.textContent = "Testing…";
    status.textContent = "Measuring response time…";
    latencyResult.textContent = "—";
    downloadResult.textContent = "—";
    uploadResult.textContent = "—";
    try {
      const latency = await measureLatency();
      latencyResult.textContent = `${Math.round(latency)} ms`;
      status.textContent = "Measuring download speed…";
      const download = await measureDownload();
      downloadResult.textContent = `${download < 10 ? download.toFixed(1) : Math.round(download)} Mbps`;
      status.textContent = "Measuring upload speed…";
      const upload = await measureUpload();
      uploadResult.textContent = `${upload < 10 ? upload.toFixed(1) : Math.round(upload)} Mbps`;
      status.textContent = "Test complete. Results measure this device’s connection to TheDayBoard.";
    } catch (error) {
      console.error("The speed test could not be completed.", error);
      status.textContent = error.name === "AbortError"
        ? "The test timed out. Try again when your connection is steadier."
        : "The test could not reach its server. It works on the deployed website.";
    } finally {
      button.disabled = false;
      button.textContent = "Run test again";
    }
  });
}
