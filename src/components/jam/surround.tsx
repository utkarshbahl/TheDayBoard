"use client";

// Surround (legacy scripts/jam-multi-speaker.js, mounted in the
// lobby): search and play YouTube embedded here by default. A
// YouTube iframe is cross-origin, so its audio cannot be routed
// per-speaker directly (setSinkId exists only on media elements).
// Advanced all-speaker routes are a local audio file, or capturing
// this tab's audio (Chrome/Edge desktop) and copying that stream
// to each selected output. Each output gets its own WebAudio
// chain: delay -> 5-band EQ -> stereo pan -> volume ->
// MediaStreamDestination
// -> <audio setSinkId(device)>.
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  fmtTime,
  JAM,
  JAM_EXTERNAL,
  JAM_RPCS,
  JAM_STORAGE_KEYS,
  type JamClient,
  type JamSearchResult,
  parseYouTubeLink,
  recordJamUse,
  searchYouTube,
} from "@/lib/data/jam";
import { cn } from "@/lib/utils";

const MS = {
  title: "Surround",
  intro: "Search a song and play it here.",
  youtubeNote: "Plays on your default speaker. All speakers is under Advanced.",
  youtubeTitle: "YouTube song",
  youtubePlaceholder: "Search a song or paste a YouTube link",
  advancedTitle: "All speakers (advanced)",
  advancedNote: "Bluetooth + aux + built-in together.",
  aliasPrefixes: ["Default - ", "Communications - "],
  aliasIds: ["default", "communications"],
  permissionNote:
    "Speaker names need microphone permission once — it is only used to read device names, nothing is recorded.",
  noSpeakers: "No speakers found yet. Connect Bluetooth/aux, then refresh.",
  unsupported:
    "This browser cannot choose audio outputs, so all-speaker playback needs Chrome or Edge on desktop/Android. YouTube above still plays normally.",
  defaultLabel: "System default",
  speakerFallback: "Speaker",
  eqPresets: [
    { id: "flat", label: "Flat", gains: [0, 0, 0, 0, 0] },
    { id: "bass", label: "Bass", gains: [7, 4, 0, -1, -2] },
    { id: "vocal", label: "Vocal", gains: [-3, -1, 4, 4, 1] },
    { id: "party", label: "Party", gains: [6, 3, -1, 2, 5] },
    { id: "night", label: "Night", gains: [-4, -2, 1, -2, -6] },
  ],
  eqBands: [
    { label: "60 Hz", frequency: 60, type: "lowshelf" as BiquadFilterType },
    { label: "250 Hz", frequency: 250, type: "peaking" as BiquadFilterType },
    { label: "1 kHz", frequency: 1000, type: "peaking" as BiquadFilterType },
    { label: "4 kHz", frequency: 4000, type: "peaking" as BiquadFilterType },
    { label: "12 kHz", frequency: 12000, type: "highshelf" as BiquadFilterType },
  ],
  eqMinDb: -12,
  eqMaxDb: 12,
  eqQ: 1,
  testToneHz: 440,
  testToneMs: 700,
  testToneGain: 0.15,
  maxDelayMs: 500,
  defaultVolume: 1,
  panLabel: "Pan",
  panLeft: "L",
  panCentre: "Centre",
  panRight: "R",
  panMin: -1,
  panMax: 1,
  panStep: 0.01,
  defaultPan: 0,
} as const;

interface Speaker {
  deviceId: string;
  label: string;
}

interface OutputChain {
  audio: HTMLAudioElement;
  gain: GainNode;
  pan: StereoPannerNode;
  delay: DelayNode;
  filters: BiquadFilterNode[];
}

type SinkAudio = HTMLAudioElement & { setSinkId(deviceId: string): Promise<void> };
type MediaDevicesWithOutput = MediaDevices & {
  selectAudioOutput?: () => Promise<{ deviceId: string; label: string }>;
};

const supported = () =>
  typeof HTMLMediaElement !== "undefined" &&
  "setSinkId" in HTMLMediaElement.prototype &&
  Boolean(navigator.mediaDevices?.enumerateDevices);
const captureSupported = () => Boolean(navigator.mediaDevices?.getDisplayMedia);

function normalizeLabel(label: string): string {
  let text = String(label || "").trim();
  for (const prefix of MS.aliasPrefixes)
    if (text.toLowerCase().startsWith(prefix.toLowerCase())) text = text.slice(prefix.length).trim();
  return text;
}

export function Surround({ supabase }: { supabase: JamClient }) {
  const [open, setOpen] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<JamSearchResult[]>([]);
  const [youtubeStatus, setYoutubeStatus] = useState("");
  const [video, setVideo] = useState<{ id: string; title: string; subtitle: string } | null>(null);
  const [devices, setDevices] = useState<Speaker[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [perDevice, setPerDevice] = useState<Map<string, { volume: number; delayMs: number; pan: number }>>(
    new Map(),
  );
  const [eqGains, setEqGains] = useState<number[]>([...MS.eqPresets[0].gains]);
  const [preset, setPreset] = useState<string>(MS.eqPresets[0].id);
  const [masterVolume, setMasterVolume] = useState<number>(MS.defaultVolume);
  const [loop, setLoop] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [status, setStatus] = useState("");
  const [isSupported] = useState(() => typeof window !== "undefined" && supported());

  const audioRef = useRef<{
    ctx: AudioContext | null;
    master: GainNode | null;
    source: AudioNode | null;
    sourceKind: "" | "file" | "tab";
    fileEl: HTMLAudioElement | null;
    fileSource: MediaElementAudioSourceNode | null;
    fileUrl: string;
    captureStream: MediaStream | null;
    outputs: Map<string, OutputChain>;
  }>({
    ctx: null,
    master: null,
    source: null,
    sourceKind: "",
    fileEl: null,
    fileSource: null,
    fileUrl: "",
    captureStream: null,
    outputs: new Map(),
  });
  const searchSeqRef = useRef(0);
  const searchTimerRef = useRef<number | null>(null);
  const eqRef = useRef(eqGains);
  eqRef.current = eqGains;
  const perDeviceRef = useRef(perDevice);
  perDeviceRef.current = perDevice;

  // Restore EQ/master prefs (legacy localStorage key).
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(JAM_STORAGE_KEYS.multiSpeaker) || "null") as {
        eqGains?: unknown;
        masterVolume?: unknown;
        preset?: unknown;
      } | null;
      if (Array.isArray(saved?.eqGains) && saved.eqGains.length === MS.eqBands.length)
        setEqGains(saved.eqGains.map((g) => Math.max(MS.eqMinDb, Math.min(MS.eqMaxDb, Number(g) || 0))));
      if (typeof saved?.masterVolume === "number") setMasterVolume(saved.masterVolume);
      if (typeof saved?.preset === "string") setPreset(saved.preset);
    } catch {
      /* prefs are best-effort */
    }
  }, []);

  function savePrefs(gains: number[], master: number, presetId: string) {
    try {
      localStorage.setItem(
        JAM_STORAGE_KEYS.multiSpeaker,
        JSON.stringify({ eqGains: gains, masterVolume: master, preset: presetId }),
      );
    } catch {
      /* prefs are best-effort */
    }
  }

  const stopAll = useCallback(() => {
    const a = audioRef.current;
    try {
      a.source?.disconnect();
    } catch {
      /* already disconnected */
    }
    a.source = null;
    a.fileEl?.pause();
    if (a.captureStream) {
      a.captureStream.getTracks().forEach((t) => {
        t.stop();
      });
      a.captureStream = null;
    }
    for (const out of a.outputs.values()) {
      try {
        out.audio.pause();
        out.audio.srcObject = null;
        out.delay.disconnect();
        out.pan.disconnect();
        out.gain.disconnect();
        out.filters.forEach((f) => {
          f.disconnect();
        });
      } catch {
        /* device already gone */
      }
    }
    a.outputs.clear();
    a.sourceKind = "";
    setPlaying(false);
  }, []);

  // Stop routed audio when the lobby unmounts (entering a room).
  useEffect(() => stopAll, [stopAll]);

  function ensureContext(): AudioContext {
    const a = audioRef.current;
    if (!a.ctx) {
      const Ctor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      a.ctx = new Ctor();
      a.master = a.ctx.createGain();
      a.master.gain.value = masterVolume;
    }
    return a.ctx;
  }

  function buildOutput(deviceId: string): OutputChain {
    const a = audioRef.current;
    const ctx = ensureContext();
    const prefs = perDeviceRef.current.get(deviceId) ?? {
      volume: MS.defaultVolume,
      delayMs: 0,
      pan: MS.defaultPan,
    };
    const delay = ctx.createDelay(MS.maxDelayMs / 1000 + 0.1);
    delay.delayTime.value = prefs.delayMs / 1000;
    const filters = MS.eqBands.map((band, i) => {
      const filter = ctx.createBiquadFilter();
      filter.type = band.type;
      filter.frequency.value = band.frequency;
      filter.Q.value = MS.eqQ;
      filter.gain.value = eqRef.current[i];
      return filter;
    });
    const pan = ctx.createStereoPanner();
    pan.pan.value = prefs.pan;
    const gain = ctx.createGain();
    gain.gain.value = prefs.volume;
    const dest = ctx.createMediaStreamDestination();
    let node: AudioNode = delay;
    for (const filter of filters) {
      node.connect(filter);
      node = filter;
    }
    node.connect(pan).connect(gain).connect(dest);
    a.master?.connect(delay);
    const audio = new Audio();
    audio.srcObject = dest.stream;
    const out = { audio, gain, pan, delay, filters };
    a.outputs.set(deviceId, out);
    return out;
  }

  async function startOutputs(): Promise<string[]> {
    const ctx = ensureContext();
    await ctx.resume().catch(() => {});
    const started: string[] = [];
    for (const deviceId of selected) {
      const out = buildOutput(deviceId);
      try {
        await (out.audio as SinkAudio).setSinkId(deviceId);
        await out.audio.play();
        started.push(deviceId);
      } catch {
        /* device vanished / not routable: skip it */
      }
    }
    return started;
  }

  const refreshDevices = useCallback(async (askNames: boolean) => {
    if (!supported()) return;
    if (askNames) {
      // Labels are blank until media permission; mic stream is
      // stopped immediately and never recorded.
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        stream.getTracks().forEach((t) => {
          t.stop();
        });
      } catch {
        /* permission declined: labels stay generic */
      }
    }
    const all = await navigator.mediaDevices.enumerateDevices().catch(() => []);
    const outputs = all.filter((d) => d.kind === "audiooutput");
    // Windows/Chrome lists one physical speaker up to three times
    // ("Default - X", "Communications - X", plain "X"): keep one
    // row per real speaker, preferring the plain entry.
    const bySpeaker = new Map<string, { deviceId: string; label: string }>();
    for (const d of outputs) {
      const label = normalizeLabel(d.label);
      const key = `${label.toLowerCase()}|${d.groupId || ""}`;
      const existing = bySpeaker.get(key);
      if (
        !existing ||
        ((MS.aliasIds as readonly string[]).includes(existing.deviceId) &&
          !(MS.aliasIds as readonly string[]).includes(d.deviceId))
      )
        bySpeaker.set(key, { deviceId: d.deviceId, label });
    }
    const next = [...bySpeaker.values()].map((d, i) => ({
      deviceId: d.deviceId,
      label:
        d.label ||
        ((MS.aliasIds as readonly string[]).includes(d.deviceId)
          ? MS.defaultLabel
          : `${MS.speakerFallback} ${i + 1}`),
    }));
    setDevices(next);
    setSelected((prev) => {
      const ids = new Set(next.map((d) => d.deviceId));
      const kept = new Set([...prev].filter((id) => ids.has(id)));
      if (!kept.size)
        next.forEach((d) => {
          kept.add(d.deviceId);
        });
      return kept;
    });
  }, []);

  useEffect(() => {
    if (!navigator.mediaDevices?.addEventListener) return;
    const onChange = () => {
      if (devices.length) void refreshDevices(false);
    };
    navigator.mediaDevices.addEventListener("devicechange", onChange);
    return () => navigator.mediaDevices.removeEventListener("devicechange", onChange);
  }, [devices.length, refreshDevices]);

  async function playFile(file: File) {
    if (!selected.size) {
      setStatus("Tick at least one speaker first.");
      return;
    }
    stopAll();
    const a = audioRef.current;
    const ctx = ensureContext();
    a.fileEl ??= new Audio();
    if (a.fileUrl) URL.revokeObjectURL(a.fileUrl);
    a.fileUrl = URL.createObjectURL(file);
    a.fileEl.src = a.fileUrl;
    a.fileEl.loop = loop;
    // A media element can only be routed once, and stopAll()
    // disconnects + nulls a.source: keep the node to reconnect.
    a.fileSource ??= ctx.createMediaElementSource(a.fileEl);
    a.source = a.fileSource;
    a.source?.connect(a.master!);
    const started = await startOutputs();
    if (!started.length) {
      stopAll();
      setStatus("Could not start playback on the selected speakers.");
      return;
    }
    try {
      await a.fileEl.play();
    } catch {
      stopAll();
      setStatus("Could not start playback on the selected speakers.");
      return;
    }
    a.sourceKind = "file";
    setPlaying(true);
    setAdvancedOpen(true);
    setStatus(`Playing on ${started.length} speakers · ${file.name}`);
    recordJamUse(supabase, JAM_RPCS.recordMultiSpeakerUse, {
      p_mode: "file",
      p_outputs: started.length,
    });
  }

  async function playTab() {
    if (!selected.size) {
      setStatus("Tick at least one speaker first.");
      return;
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
    } catch {
      setStatus("Sharing was cancelled or is not supported here.");
      return;
    }
    if (!stream.getAudioTracks().length) {
      stream.getTracks().forEach((t) => {
        t.stop();
      });
      setStatus("No audio was shared.");
      return;
    }
    stopAll();
    const a = audioRef.current;
    const ctx = ensureContext();
    a.captureStream = stream;
    a.source = ctx.createMediaStreamSource(stream);
    a.source.connect(a.master!);
    stream.getAudioTracks()[0].addEventListener("ended", () => {
      if (audioRef.current.sourceKind === "tab") {
        stopAll();
        setStatus("");
      }
    });
    const started = await startOutputs();
    if (!started.length) {
      stopAll();
      setStatus("Could not start playback on the selected speakers.");
      return;
    }
    a.sourceKind = "tab";
    setPlaying(true);
    setAdvancedOpen(true);
    setStatus(`Playing on ${started.length} speakers`);
    recordJamUse(supabase, JAM_RPCS.recordMultiSpeakerUse, {
      p_mode: "tab",
      p_outputs: started.length,
    });
  }

  async function testDevice(deviceId: string) {
    const ctx = ensureContext();
    await ctx.resume().catch(() => {});
    const dest = ctx.createMediaStreamDestination();
    const audio = new Audio();
    audio.srcObject = dest.stream;
    try {
      await (audio as SinkAudio).setSinkId(deviceId);
      await audio.play();
    } catch {
      return;
    }
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = MS.testToneHz;
    gain.gain.setValueAtTime(MS.testToneGain, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + MS.testToneMs / 1000);
    osc.connect(gain).connect(dest);
    osc.start();
    osc.stop(ctx.currentTime + MS.testToneMs / 1000);
    window.setTimeout(() => {
      try {
        audio.pause();
        audio.srcObject = null;
      } catch {
        /* already stopped */
      }
    }, MS.testToneMs + 200);
  }

  function applyEq(gains: number[]) {
    for (const out of audioRef.current.outputs.values())
      out.filters.forEach((filter, i) => {
        filter.gain.value = gains[i];
      });
  }

  function playYoutube(next: { id: string; title: string; subtitle: string }) {
    setVideo(next);
    setResults([]);
    setYoutubeStatus("");
    setStatus("");
    setOpen(true);
    recordJamUse(supabase, JAM_RPCS.recordMultiSpeakerUse, { p_mode: "youtube", p_outputs: 1 });
  }

  async function runSearch(raw: string) {
    const trimmed = raw.trim().slice(0, JAM.searchMaxLength);
    if (trimmed.length < JAM.searchMinLength) {
      setResults([]);
      setYoutubeStatus("");
      return;
    }
    const seq = ++searchSeqRef.current;
    setYoutubeStatus("Searching…");
    try {
      const { results: found, error } = await searchYouTube(
        supabase,
        trimmed,
        AbortSignal.timeout(JAM.searchClientTimeoutMs),
      );
      if (seq !== searchSeqRef.current) return;
      if (error) throw new Error(error);
      setResults(found);
      setYoutubeStatus(found.length ? "" : "No songs found. Try another search.");
    } catch {
      if (seq !== searchSeqRef.current) return;
      setResults([]);
      setYoutubeStatus("Search failed. Paste a YouTube link instead.");
    }
  }

  function onQueryChange(value: string) {
    setQuery(value);
    if (searchTimerRef.current) window.clearTimeout(searchTimerRef.current);
    if (parseYouTubeLink(value) || /^[\w-]{11}$/.test(value.trim())) {
      setResults([]);
      setYoutubeStatus("");
      return;
    }
    searchTimerRef.current = window.setTimeout(() => void runSearch(value), JAM.searchDebounceMs);
  }

  function onSearchSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (searchTimerRef.current) window.clearTimeout(searchTimerRef.current);
    const trimmed = query.trim();
    if (!trimmed) {
      setYoutubeStatus("Search a song or paste a YouTube link first.");
      return;
    }
    const parsed = parseYouTubeLink(trimmed);
    const bareId = /^[\w-]{11}$/.test(trimmed) ? trimmed : null;
    const id = parsed?.videoId ?? bareId;
    if (id) playYoutube({ id, title: MS.youtubeTitle, subtitle: "" });
    else void runSearch(trimmed);
  }

  const selectAudioOutput =
    typeof navigator !== "undefined"
      ? (navigator.mediaDevices as MediaDevicesWithOutput | undefined)?.selectAudioOutput
      : undefined;

  return (
    <Card className="glass">
      <CardContent className="flex flex-col gap-3 p-4">
        <button
          type="button"
          className="flex w-full items-center justify-between gap-3 text-left"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          <span className="text-lg font-extrabold tracking-tight">{MS.title}</span>
          <span
            aria-hidden
            className={cn(
              "size-2.5 shrink-0 rotate-45 border-r-2 border-b-2 border-cobalt-muted transition-transform",
              open && "rotate-[225deg]",
            )}
          />
        </button>
        {open && (
          <>
            <p className="text-sm font-medium text-cobalt-muted">{MS.intro}</p>
            <form className="flex gap-2" onSubmit={onSearchSubmit}>
              <Input
                value={query}
                onChange={(e) => onQueryChange(e.target.value)}
                placeholder={MS.youtubePlaceholder}
                aria-label={MS.youtubeTitle}
                autoComplete="off"
                className="min-w-0 flex-1"
              />
              <Button type="submit" className="shrink-0">
                Search
              </Button>
            </form>
            {youtubeStatus && (
              <p className="text-sm font-medium text-cobalt-muted" role="status">
                {youtubeStatus}
              </p>
            )}
            {results.length > 0 && (
              <ul className="flex flex-col gap-2">
                {results.map((result) => (
                  <li
                    key={result.id}
                    className="flex items-center gap-3 rounded-[var(--radius)] border border-border bg-cobalt-inner px-3 py-2 shadow-depth-inner"
                  >
                    {result.thumbnail ? (
                      // biome-ignore lint/performance/noImgElement: YouTube thumbnail URLs are not covered by next/image remote patterns
                      <img
                        src={result.thumbnail}
                        alt=""
                        loading="lazy"
                        className="h-11 w-16 shrink-0 rounded-lg object-cover"
                      />
                    ) : (
                      <span className="h-11 w-16 shrink-0 rounded-lg bg-cobalt-inner-hover" aria-hidden />
                    )}
                    <span className="min-w-0 flex-1">
                      <strong className="block truncate text-sm">{result.title}</strong>
                      <small className="block truncate text-[length:var(--type-small)] font-medium text-cobalt-muted">
                        {result.subtitle}
                        {result.durationSeconds ? ` · ${fmtTime(result.durationSeconds)}` : ""}
                      </small>
                    </span>
                    <Button
                      className="shrink-0"
                      onClick={() =>
                        playYoutube({ id: result.id, title: result.title, subtitle: result.subtitle })
                      }
                    >
                      Play here
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            {video && (
              <>
                <div className="aspect-video w-full overflow-hidden rounded-[var(--radius)] border border-border bg-cobalt-inner shadow-depth-inner">
                  <iframe
                    key={video.id}
                    src={`${JAM_EXTERNAL.youtubeEmbed}${encodeURIComponent(video.id)}?autoplay=1&playsinline=1&rel=0&modestbranding=1`}
                    title={video.title || MS.youtubeTitle}
                    allow="autoplay; encrypted-media; picture-in-picture"
                    allowFullScreen
                    className="h-full w-full"
                  />
                </div>
                <p className="text-sm font-medium text-cobalt-muted">
                  <strong className="text-cobalt-text">{video.title || MS.youtubeTitle}</strong>
                  {video.subtitle ? ` · ${video.subtitle}` : ""}
                </p>
              </>
            )}
            <p className="text-sm font-medium text-cobalt-muted">{MS.youtubeNote}</p>

            <div className="rounded-[var(--radius)] border border-border bg-cobalt-inner px-4 py-3 shadow-depth-inner">
              <button
                type="button"
                className="flex w-full items-center justify-between gap-3 text-left text-sm font-extrabold"
                aria-expanded={advancedOpen}
                onClick={() => setAdvancedOpen((v) => !v)}
              >
                {MS.advancedTitle}
                <span
                  aria-hidden
                  className={cn(
                    "size-2 shrink-0 rotate-45 border-r-2 border-b-2 border-cobalt-muted transition-transform",
                    advancedOpen && "rotate-[225deg]",
                  )}
                />
              </button>
              {advancedOpen &&
                (isSupported ? (
                  <div className="mt-3 flex flex-col gap-3">
                    <p className="text-sm font-medium text-cobalt-muted">{MS.advancedNote}</p>
                    <div className="flex flex-wrap gap-2">
                      <Button onClick={() => void refreshDevices(true)}>
                        {devices.length ? "Refresh speakers" : "Show my speakers"}
                      </Button>
                      {selectAudioOutput && (
                        <Button
                          variant="secondary"
                          onClick={() => {
                            void (async () => {
                              try {
                                const info = await selectAudioOutput.call(navigator.mediaDevices);
                                if (!info?.deviceId) return;
                                const label = normalizeLabel(info.label) || MS.speakerFallback;
                                setDevices((prev) => {
                                  const existing = prev.find(
                                    (d) =>
                                      d.deviceId === info.deviceId ||
                                      d.label.toLowerCase() === label.toLowerCase(),
                                  );
                                  return existing ? prev : [...prev, { deviceId: info.deviceId, label }];
                                });
                                setSelected((prev) => new Set(prev).add(info.deviceId));
                              } catch {
                                /* picker cancelled */
                              }
                            })();
                          }}
                        >
                          Add a speaker
                        </Button>
                      )}
                    </div>
                    <p className="text-[length:var(--type-small)] font-medium text-cobalt-muted">
                      {MS.permissionNote}
                    </p>
                    {devices.length ? (
                      <ul className="flex flex-col gap-2">
                        {devices.map((device) => {
                          const prefs = perDevice.get(device.deviceId) ?? {
                            volume: MS.defaultVolume,
                            delayMs: 0,
                            pan: MS.defaultPan,
                          };
                          return (
                            <li
                              key={device.deviceId}
                              className="flex flex-col gap-2 rounded-[var(--radius)] border border-border bg-[var(--glass-fill)] px-3 py-2"
                            >
                              <div className="flex items-center gap-3">
                                <label className="flex min-w-0 flex-1 items-center gap-2 text-sm font-bold">
                                  <input
                                    type="checkbox"
                                    checked={selected.has(device.deviceId)}
                                    onChange={(e) =>
                                      setSelected((prev) => {
                                        const next = new Set(prev);
                                        if (e.target.checked) next.add(device.deviceId);
                                        else next.delete(device.deviceId);
                                        return next;
                                      })
                                    }
                                    className="size-4 shrink-0 accent-[var(--cobalt-cta)]"
                                  />
                                  <span className="truncate">{device.label}</span>
                                </label>
                                <Button
                                  variant="secondary"
                                  size="compact"
                                  onClick={() => void testDevice(device.deviceId)}
                                >
                                  Test
                                </Button>
                              </div>
                              <label className="flex items-center gap-2 text-[length:var(--type-small)] font-medium text-cobalt-muted">
                                <span className="w-12 shrink-0">Volume</span>
                                <input
                                  type="range"
                                  min={0}
                                  max={1}
                                  step={0.01}
                                  value={prefs.volume}
                                  aria-label={`Volume ${device.label}`}
                                  className="min-w-0 flex-1 accent-[var(--cobalt-cta)]"
                                  onChange={(e) => {
                                    const volume = Number(e.target.value);
                                    setPerDevice((prev) =>
                                      new Map(prev).set(device.deviceId, { ...prefs, volume }),
                                    );
                                    const out = audioRef.current.outputs.get(device.deviceId);
                                    if (out) out.gain.gain.value = volume;
                                  }}
                                />
                              </label>
                              <label className="flex items-center gap-2 text-[length:var(--type-small)] font-medium text-cobalt-muted">
                                <span className="w-12 shrink-0">Delay</span>
                                <input
                                  type="range"
                                  min={0}
                                  max={MS.maxDelayMs}
                                  step={10}
                                  value={prefs.delayMs}
                                  aria-label={`Delay ${device.label}`}
                                  className="min-w-0 flex-1 accent-[var(--cobalt-cta)]"
                                  onChange={(e) => {
                                    const delayMs = Number(e.target.value);
                                    setPerDevice((prev) =>
                                      new Map(prev).set(device.deviceId, { ...prefs, delayMs }),
                                    );
                                    const out = audioRef.current.outputs.get(device.deviceId);
                                    if (out) out.delay.delayTime.value = delayMs / 1000;
                                  }}
                                />
                                <small className="w-14 shrink-0 tabular-nums">{prefs.delayMs}ms</small>
                              </label>
                              <label className="flex items-center gap-2 text-[length:var(--type-small)] font-medium text-cobalt-muted">
                                <span className="w-12 shrink-0">{MS.panLabel}</span>
                                <span aria-hidden>{MS.panLeft}</span>
                                <input
                                  type="range"
                                  min={MS.panMin}
                                  max={MS.panMax}
                                  step={MS.panStep}
                                  value={prefs.pan}
                                  aria-label={`${MS.panLabel} ${device.label}`}
                                  className="min-w-0 flex-1 accent-[var(--cobalt-cta)]"
                                  onChange={(e) => {
                                    const pan = Number(e.target.value);
                                    setPerDevice((prev) =>
                                      new Map(prev).set(device.deviceId, { ...prefs, pan }),
                                    );
                                    const out = audioRef.current.outputs.get(device.deviceId);
                                    if (out) out.pan.pan.value = pan;
                                  }}
                                />
                                <span aria-hidden>{MS.panRight}</span>
                                <small className="w-14 shrink-0 tabular-nums">
                                  {prefs.pan === MS.defaultPan
                                    ? MS.panCentre
                                    : `${prefs.pan < MS.defaultPan ? MS.panLeft : MS.panRight} ${Math.round(Math.abs(prefs.pan) * 100)}`}
                                </small>
                              </label>
                            </li>
                          );
                        })}
                      </ul>
                    ) : (
                      <p className="text-sm font-medium text-cobalt-muted">{MS.noSpeakers}</p>
                    )}
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="inline-flex h-11 cursor-pointer items-center rounded-full border border-border bg-[var(--glass-fill)] px-6 text-sm font-bold shadow-depth-control hover:bg-cobalt-inner-hover">
                        Play an audio file
                        <input
                          type="file"
                          accept="audio/*"
                          className="hidden"
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            if (file) void playFile(file);
                            e.target.value = "";
                          }}
                        />
                      </label>
                      <label className="flex items-center gap-2 text-sm font-bold">
                        <input
                          type="checkbox"
                          checked={loop}
                          onChange={(e) => {
                            setLoop(e.target.checked);
                            if (audioRef.current.fileEl) audioRef.current.fileEl.loop = e.target.checked;
                          }}
                          className="size-4 accent-[var(--cobalt-cta)]"
                        />
                        Loop file
                      </label>
                      {captureSupported() && (
                        <Button variant="secondary" onClick={() => void playTab()}>
                          Share this tab&apos;s audio
                        </Button>
                      )}
                      {playing && (
                        <Button
                          variant="secondary"
                          onClick={() => {
                            stopAll();
                            setStatus("");
                          }}
                        >
                          Stop
                        </Button>
                      )}
                    </div>
                    <h3 className="text-sm font-extrabold">EQ &amp; audio settings</h3>
                    <div className="flex flex-wrap gap-2">
                      {MS.eqPresets.map((p) => (
                        <Button
                          key={p.id}
                          variant={preset === p.id ? "primary" : "secondary"}
                          size="compact"
                          aria-pressed={preset === p.id}
                          onClick={() => {
                            const gains = [...p.gains];
                            setPreset(p.id);
                            setEqGains(gains);
                            applyEq(gains);
                            savePrefs(gains, masterVolume, p.id);
                          }}
                        >
                          {p.label}
                        </Button>
                      ))}
                    </div>
                    <div className="grid grid-cols-1 gap-2 compact:grid-cols-5">
                      {MS.eqBands.map((band, i) => (
                        <label
                          key={band.label}
                          className="flex items-center gap-2 text-[length:var(--type-small)] font-medium text-cobalt-muted compact:flex-col compact:items-stretch"
                        >
                          <span>{band.label}</span>
                          <input
                            type="range"
                            min={MS.eqMinDb}
                            max={MS.eqMaxDb}
                            step={1}
                            value={eqGains[i]}
                            aria-label={`EQ ${band.label}`}
                            className="min-w-0 flex-1 accent-[var(--cobalt-cta)]"
                            onChange={(e) => {
                              const gains = [...eqGains];
                              gains[i] = Number(e.target.value);
                              setEqGains(gains);
                              setPreset("");
                              applyEq(gains);
                              savePrefs(gains, masterVolume, "");
                            }}
                          />
                          <small className="tabular-nums">{eqGains[i]} dB</small>
                        </label>
                      ))}
                    </div>
                    <label className="flex items-center gap-2 text-[length:var(--type-small)] font-medium text-cobalt-muted">
                      <span className="shrink-0">Master volume</span>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.01}
                        value={masterVolume}
                        aria-label="Master volume"
                        className="min-w-0 flex-1 accent-[var(--cobalt-cta)]"
                        onChange={(e) => {
                          const value = Number(e.target.value);
                          setMasterVolume(value);
                          if (audioRef.current.master) audioRef.current.master.gain.value = value;
                          savePrefs(eqGains, value, preset);
                        }}
                      />
                    </label>
                  </div>
                ) : (
                  <p className="mt-3 text-sm font-medium text-cobalt-muted">{MS.unsupported}</p>
                ))}
            </div>
            {status && (
              <p className="text-sm font-medium text-cobalt-muted" role="status">
                {status}
              </p>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
