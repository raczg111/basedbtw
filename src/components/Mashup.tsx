import { useCallback, useEffect, useRef, useState } from "react";
import { Download, Film, Music, Pause, Play, RotateCcw, Skull } from "lucide-react";
import { DropZone } from "./DropZone";
import { Slider } from "./ImageStretcher";
import { MashupTimeline, type ClipKind } from "./MashupTimeline";
import { CHARACTERS, makeCurve, type Character } from "./SongLab";
import { deliverFile } from "./download";
import { distortLevels, evenExportSize, exportMashup, type ExportedFile } from "@/lib/media-export";
import { BASS_FREQUENCY, BASS_Q, bassBoostGain } from "@/lib/bass-boost";
import { clipLength, formatTime, moveClip, newClip, sourceTimeAt, timelineLength, trimClipEnd, trimClipStart, type Clip } from "@/lib/mashup";
import { videoThumbs, waveformPeaks } from "@/lib/timeline-media";
import { Button } from "@/components/ui/button";

const BARS = 32;
const MAX_SIDE = 1920;

type Graph = {
  ctx: AudioContext;
  shaper: WaveShaperNode;
  tone: BiquadFilterNode;
  bass: BiquadFilterNode;
  wet: GainNode;
  dry: GainNode;
  master: GainNode;
  analyser: AnalyserNode;
};

/** Scales the output down only when the stretched video would exceed what the browser converter can handle. */
export function cappedMashupSize(width: number, height: number) {
  const factor = Math.min(1, MAX_SIDE / Math.max(width, height, 1));
  return { width: evenExportSize(width * factor), height: evenExportSize(height * factor) };
}

/** Plays or scrubs one media element so it matches where the shared playhead is on the timeline. */
function driveElement(el: HTMLMediaElement | null, clip: Clip | null, t: number, playing: boolean, seeking: boolean) {
  if (!el || !clip) return;
  const src = sourceTimeAt(clip, t);
  if (src === null) { if (!el.paused) el.pause(); return; }
  const rate = clip.speed / 100;
  if (el.playbackRate !== rate) el.playbackRate = rate;
  if (!playing) {
    if (!el.paused) el.pause();
    if (seeking) el.currentTime = src;
    return;
  }
  if (el.paused) { el.currentTime = src; void el.play().catch(() => undefined); }
  else if (Math.abs(el.currentTime - src) > 0.3) el.currentTime = src;
}

export function Mashup() {
  const audio = useRef<HTMLAudioElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const distortCanvas = useRef<HTMLCanvasElement>(null);
  const graph = useRef<Graph | null>(null);
  const bars = useRef<(HTMLSpanElement | null)[]>([]);
  const playhead = useRef<HTMLDivElement | null>(null);
  const timeLabel = useRef<HTMLSpanElement>(null);
  const clock = useRef({ t: 0, base: 0, wall: 0, playing: false });
  const raf = useRef(0);
  const exportVersion = useRef(0);

  const [song, setSong] = useState<File | null>(null);
  const [songUrl, setSongUrl] = useState("");
  const [clip, setClip] = useState<File | null>(null);
  const [clipUrl, setClipUrl] = useState("");
  const [native, setNative] = useState<{ w: number; h: number } | null>(null);
  const [vDur, setVDur] = useState(0);
  const [aDur, setADur] = useState(0);
  const [vClip, setVClip] = useState<Clip | null>(null);
  const [aClip, setAClip] = useState<Clip | null>(null);
  const [thumbs, setThumbs] = useState<string[]>([]);
  const [peaks, setPeaks] = useState<number[]>([]);
  const [playing, setPlaying] = useState(false);
  const [pps, setPps] = useState(60);

  const [pitch, setPitch] = useState(false);
  const [volume, setVolume] = useState(100);
  const [bassBoost, setBassBoost] = useState(0);
  const [on, setOn] = useState(true);
  const [drive, setDrive] = useState(36);
  const [tone, setTone] = useState(86);
  const [mix, setMix] = useState(74);
  const [ch, setCh] = useState<Character>("Soft");
  const [vw, setVw] = useState(100);
  const [vh, setVh] = useState(100);
  const [distort, setDistort] = useState(0);

  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [ready, setReady] = useState<ExportedFile | null>(null);
  const [error, setError] = useState("");

  const total = timelineLength(vClip, aClip);
  const stretched = native ? cappedMashupSize((native.w * vw) / 100, (native.h * vh) / 100) : null;
  const ratio = native ? (native.w * vw) / (native.h * vh) : 16 / 9;
  const hasVideo = Boolean(clipUrl), hasSong = Boolean(songUrl);
  const level = distortLevels(distort);

  // Always-current copy for the animation loop, which must not capture stale state.
  const live = useRef({ vClip, aClip, total, pps, distort });
  live.current = { vClip, aClip, total, pps, distort };

  const ensureGraph = () => {
    if (graph.current || !audio.current) return;
    const ctx = new AudioContext();
    const src = ctx.createMediaElementSource(audio.current);
    const shaper = ctx.createWaveShaper();
    shaper.oversample = "4x";
    const toneF = ctx.createBiquadFilter();
    toneF.type = "lowpass";
    const bass = ctx.createBiquadFilter();
    bass.type = "lowshelf";
    bass.frequency.value = BASS_FREQUENCY;
    bass.Q.value = BASS_Q;
    const wet = ctx.createGain(), dry = ctx.createGain(), out = ctx.createGain(), master = ctx.createGain();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 128;
    src.connect(dry).connect(out);
    src.connect(shaper).connect(toneF).connect(wet).connect(out);
    out.connect(bass).connect(master);
    master.connect(ctx.destination);
    master.connect(analyser);
    graph.current = { ctx, shaper, tone: toneF, bass, wet, dry, master, analyser };
    applyEffects();
  };

  const applyEffects = useCallback(() => {
    const g = graph.current;
    if (!g) return;
    g.shaper.curve = makeCurve(drive / 100, ch);
    g.tone.frequency.value = 300 * Math.pow(60, tone / 100);
    const m = on ? mix / 100 : 0;
    g.wet.gain.value = m * 0.7;
    g.dry.gain.value = 1 - m;
    g.bass.gain.setTargetAtTime(bassBoostGain(bassBoost), g.ctx.currentTime, 0.02);
    g.master.gain.setTargetAtTime(volume / 100, g.ctx.currentTime, 0.02);
  }, [drive, tone, mix, ch, on, bassBoost, volume]);

  useEffect(applyEffects, [applyEffects, playing]);
  useEffect(() => { if (audio.current) audio.current.preservesPitch = !pitch; }, [pitch, songUrl]);

  const paint = useCallback((t: number) => {
    if (playhead.current) playhead.current.style.transform = `translateX(${t * live.current.pps}px)`;
    if (timeLabel.current) timeLabel.current.textContent = `${formatTime(t, true)} / ${formatTime(live.current.total, true)}`;
  }, []);

  const syncMedia = useCallback((t: number, isPlaying: boolean, seeking: boolean) => {
    const { vClip: v, aClip: a } = live.current;
    driveElement(video.current, v, t, isPlaying, seeking);
    driveElement(audio.current, a, t, isPlaying, seeking);
    const visible = !v || sourceTimeAt(v, t) !== null;
    if (video.current) video.current.style.opacity = visible ? "1" : "0";
  }, []);

  const stopLoop = useCallback(() => {
    cancelAnimationFrame(raf.current);
    clock.current.playing = false;
    setPlaying(false);
  }, []);

  const pause = useCallback(() => {
    stopLoop();
    syncMedia(clock.current.t, false, false);
  }, [stopLoop, syncMedia]);

  const tickRef = useRef<() => void>(() => undefined);
  tickRef.current = () => {
    const c = clock.current;
    if (!c.playing) return;
    const t = c.base + (performance.now() - c.wall) / 1000;
    if (t >= live.current.total) {
      c.t = 0;
      stopLoop();
      syncMedia(0, false, true);
      paint(0);
      return;
    }
    c.t = t;
    paint(t);
    syncMedia(t, true, false);
    const g = graph.current;
    if (g) {
      const data = new Uint8Array(BARS);
      g.analyser.getByteFrequencyData(data);
      bars.current.forEach((bar, i) => { if (bar) bar.style.transform = `scaleY(${Math.max(0.06, (data[i] ?? 0) / 255)})`; });
    }
    const scroller = document.querySelector<HTMLElement>("[data-timeline-scroll]");
    if (scroller) {
      const x = t * live.current.pps;
      if (x > scroller.scrollLeft + scroller.clientWidth - 40) scroller.scrollLeft = x - 40;
      else if (x < scroller.scrollLeft) scroller.scrollLeft = Math.max(0, x - 40);
    }
    raf.current = requestAnimationFrame(() => tickRef.current());
  };

  const play = async () => {
    if (!hasVideo && !hasSong) return;
    ensureGraph();
    await graph.current?.ctx.resume();
    const c = clock.current;
    if (c.t >= live.current.total - 0.02) c.t = 0;
    c.base = c.t;
    c.wall = performance.now();
    c.playing = true;
    setPlaying(true);
    cancelAnimationFrame(raf.current);
    raf.current = requestAnimationFrame(() => tickRef.current());
  };

  const seek = useCallback((seconds: number) => {
    const c = clock.current;
    const t = Math.max(0, Math.min(seconds, live.current.total));
    c.t = t;
    c.base = t;
    c.wall = performance.now();
    paint(t);
    syncMedia(t, c.playing, true);
  }, [paint, syncMedia]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (e.code !== "Space" || !el || el.closest("input, textarea, button, select, [contenteditable]")) return;
      if (!document.querySelector("[data-timeline-scroll]")?.closest("[hidden]") && live.current.total > 0) {
        e.preventDefault();
        if (clock.current.playing) pause(); else void play();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  useEffect(() => () => cancelAnimationFrame(raf.current), []);
  useEffect(() => { paint(clock.current.t); }, [pps, total, paint]);
  useEffect(() => { syncMedia(clock.current.t, clock.current.playing, !clock.current.playing); }, [vClip, aClip, syncMedia]);

  // The distorter: draw the video small, then show it blown up with hard pixels.
  useEffect(() => {
    const canvas = distortCanvas.current, el = video.current;
    if (!canvas || !el || distort <= 0 || !native) return;
    const lw = Math.max(16, Math.round(native.w / level.pixelate));
    const lh = Math.max(16, Math.round(native.h / level.pixelate));
    canvas.width = lw;
    canvas.height = lh;
    const context = canvas.getContext("2d");
    if (!context) return;
    let id = 0, last = 0;
    const draw = (now: number) => {
      if (now - last >= 1000 / level.fps) {
        last = now;
        const v = live.current.vClip;
        if (v && sourceTimeAt(v, clock.current.t) !== null && el.readyState >= 2) context.drawImage(el, 0, 0, lw, lh);
        else context.clearRect(0, 0, lw, lh);
      }
      id = requestAnimationFrame(draw);
    };
    id = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(id);
  }, [distort, native, level.pixelate, level.fps]);

  useEffect(() => {
    exportVersion.current += 1;
    setReady(null);
    setProgress(0);
    setError("");
  }, [song, clip, vClip, aClip, pitch, volume, on, drive, tone, mix, ch, bassBoost, vw, vh, distort]);

  useEffect(() => () => { if (songUrl) URL.revokeObjectURL(songUrl); }, [songUrl]);
  useEffect(() => () => { if (clipUrl) URL.revokeObjectURL(clipUrl); }, [clipUrl]);

  useEffect(() => {
    setPeaks([]);
    if (!song) return;
    let alive = true;
    waveformPeaks(song).then((p) => { if (alive) setPeaks(p); }).catch(() => undefined);
    return () => { alive = false; };
  }, [song]);

  useEffect(() => {
    setThumbs([]);
    if (!clipUrl) return;
    let alive = true;
    videoThumbs(clipUrl).then((t) => { if (alive) setThumbs(t); }).catch(() => undefined);
    return () => { alive = false; };
  }, [clipUrl]);

  const edit = (kind: ClipKind, fn: (c: Clip) => Clip) => (kind === "video" ? setVClip : setAClip)((c) => (c ? fn(c) : c));
  const setSpeed = (kind: ClipKind, speed: number) => edit(kind, (c) => ({ ...c, speed }));

  const save = async () => {
    if (!song || !clip || !stretched || !vClip || !aClip) return;
    const version = exportVersion.current;
    setBusy(true);
    setReady(null);
    setError("");
    try {
      const result = await exportMashup(clip, song, {
        video: vClip, audio: aClip, width: stretched.width, height: stretched.height, volume, distort,
        fx: { speed: aClip.speed, pitchChanges: pitch, distortion: on, drive, tone, mix, character: ch, bassBoost },
      }, (value) => { if (exportVersion.current === version) setProgress(value); });
      if (exportVersion.current === version) setReady(result);
    } catch (cause) {
      if (exportVersion.current === version) setError(cause instanceof Error ? cause.message : "The mashup failed. Please try other files.");
    } finally {
      if (exportVersion.current === version) setBusy(false);
    }
  };

  const loaded = Boolean(vClip && aClip);
  const stageWidth = `min(100%, calc(70vh * ${ratio}), ${native ? Math.round((native.w * vw) / 100) : 640}px)`;

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="anim-rise" style={{ animationDelay: "0ms" }}>
          <DropZone accept="audio/*" label={song ? `Song: ${song.name} — drop another to replace` : "Drop a song here, or click to choose"}
            onFile={(file) => { pause(); clock.current.t = 0; setSong(file); setSongUrl(URL.createObjectURL(file)); setAClip(null); setADur(0); }} />
        </div>
        <div className="anim-rise" style={{ animationDelay: "90ms" }}>
          <DropZone accept="video/*" label={clip ? `Video: ${clip.name} — drop another to replace` : "Drop a video here, or click to choose"}
            onFile={(file) => { pause(); clock.current.t = 0; setClip(file); setClipUrl(URL.createObjectURL(file)); setNative(null); setVClip(null); setVDur(0); }} />
        </div>
      </div>

      <div className="anim-rise overflow-hidden rounded-xl border border-border bg-card p-4" style={{ animationDelay: "160ms" }}>
        <div className="flex min-h-64 items-center justify-center overflow-hidden rounded-lg bg-black/60 p-3">
          {clipUrl ? (
            <div className="stage-wrap" style={{ width: stageWidth, aspectRatio: `${ratio}` }}>
              <video ref={video} src={clipUrl} muted playsInline preload="auto" className="video-stage"
                onLoadedMetadata={(e) => {
                  const d = e.currentTarget.duration;
                  setNative({ w: e.currentTarget.videoWidth, h: e.currentTarget.videoHeight });
                  setVDur(d);
                  setVClip(newClip(d));
                }} />
              {distort > 0 && (
                <>
                  <canvas ref={distortCanvas} className="distort-canvas" style={{ filter: `contrast(${level.contrast}) saturate(${level.saturation})` }} />
                  <div className="distort-grain" style={{ opacity: Math.min(0.55, level.noise / 70) }} />
                </>
              )}
            </div>
          ) : (
            <p className="flex items-center gap-2 text-muted-foreground"><Film className="size-5" />Your video shows here</p>
          )}
        </div>
        <audio ref={audio} src={songUrl || undefined} onLoadedMetadata={(e) => { setADur(e.currentTarget.duration); setAClip(newClip(e.currentTarget.duration)); }} />

        <div className="viz mt-4" aria-hidden="true">
          {Array.from({ length: BARS }, (_, i) => <span key={i} ref={(el) => { bars.current[i] = el; }} className="viz-bar" style={{ transform: "scaleY(0.06)" }} />)}
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-4">
          <Button size="icon" className={`size-12 shrink-0 rounded-full ${playing ? "playing-pulse" : ""}`} disabled={!hasVideo && !hasSong} onClick={() => (playing ? pause() : void play())} aria-label={playing ? "Pause" : "Play"}>
            {playing ? <Pause /> : <Play />}
          </Button>
          <span ref={timeLabel} className="font-mono text-sm text-muted-foreground">0:00.0 / 0:00.0</span>
          <label className="ml-auto flex items-center gap-2 text-xs text-muted-foreground">Zoom
            <input type="range" min={20} max={200} value={pps} onChange={(e) => setPps(Number(e.target.value))} className="w-28 accent-primary" aria-label="Timeline zoom" />
          </label>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">Space plays and pauses. Click the ruler to jump, drag a clip to move it, drag its edges to trim it.</p>
      </div>

      <div className="anim-rise space-y-3 rounded-xl border border-border bg-card p-4" style={{ animationDelay: "220ms" }}>
        <h3 className="text-lg font-bold">Timeline</h3>
        <MashupTimeline video={vClip} audio={aClip} pps={pps} total={total} videoName={clip?.name ?? ""} audioName={song?.name ?? ""}
          videoDuration={vDur} audioDuration={aDur} thumbs={thumbs} peaks={peaks} playheadRef={playhead}
          onSeek={seek}
          onMove={(k, dt) => edit(k, (c) => moveClip(c, dt))}
          onTrimStart={(k, dt) => edit(k, (c) => trimClipStart(c, dt))}
          onTrimEnd={(k, dt) => edit(k, (c) => trimClipEnd(c, dt, k === "video" ? vDur : aDur))} />
        {!loaded && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Music className="size-4" />Add both a song and a video to build the mashup.</p>}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="anim-rise space-y-4 rounded-xl border border-border bg-card p-4" style={{ animationDelay: "280ms" }}>
          <div className="flex items-center justify-between">
            <h3 className="flex items-center gap-2 text-lg font-bold"><Film className="size-5 text-primary" />Video clip</h3>
            <Button variant="ghost" size="sm" disabled={!vClip} onClick={() => setVClip(newClip(vDur))}><RotateCcw />Reset</Button>
          </div>
          <Slider label="Video speed" value={vClip?.speed ?? 100} set={(v) => setSpeed("video", v)} min={25} max={300} />
          <div className="grid grid-cols-2 gap-3">
            <Slider label="Width" value={vw} set={setVw} />
            <Slider label="Height" value={vh} set={setVh} />
          </div>
          <p className="font-mono text-xs text-muted-foreground">{vClip ? `starts ${formatTime(vClip.offset, true)} · plays ${formatTime(clipLength(vClip), true)}` : "No video yet"}</p>
        </div>

        <div className="anim-rise space-y-4 rounded-xl border border-border bg-card p-4" style={{ animationDelay: "340ms" }}>
          <div className="flex items-center justify-between">
            <h3 className="flex items-center gap-2 text-lg font-bold"><Music className="size-5 text-primary" />Song clip</h3>
            <Button variant="ghost" size="sm" disabled={!aClip} onClick={() => setAClip(newClip(aDur))}><RotateCcw />Reset</Button>
          </div>
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
            <Slider label="Song speed" value={aClip?.speed ?? 100} set={(v) => setSpeed("audio", v)} min={25} max={300} />
            <button type="button" onClick={() => setPitch(!pitch)} aria-pressed={pitch} className={`rounded-lg border px-4 py-3 text-sm font-bold tracking-widest ${pitch ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-muted-foreground"}`}>PITCH {pitch ? "ON" : "OFF"}</button>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Slider label="Volume" value={volume} set={setVolume} min={0} max={200} />
            <Slider label="Bass boost" value={bassBoost} set={setBassBoost} min={0} max={100} />
          </div>
          <p className="font-mono text-xs text-muted-foreground">{aClip ? `starts ${formatTime(aClip.offset, true)} · plays ${formatTime(clipLength(aClip), true)}` : "No song yet"}</p>
        </div>
      </div>

      <div className="anim-rise rounded-xl border border-border bg-card p-4" style={{ animationDelay: "400ms" }}>
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-lg font-bold">Song distortion</h3>
          <button type="button" onClick={() => setOn(!on)} aria-pressed={on} className={`rounded-full px-4 py-1 text-sm font-bold ${on ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}>{on ? "ON" : "OFF"}</button>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Slider label="Drive" value={drive} set={setDrive} min={0} max={100} />
          <Slider label="Tone" value={tone} set={setTone} min={0} max={100} />
          <Slider label="Mix" value={mix} set={setMix} min={0} max={100} />
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          {CHARACTERS.map((c) => <button type="button" key={c} onClick={() => setCh(c)} className={`rounded-md border px-4 py-2 text-sm ${ch === c ? "border-primary bg-primary/15 text-primary" : "border-border"}`}>{c}</button>)}
        </div>
      </div>

      <div className="anim-rise rounded-xl border border-border bg-card p-4" style={{ animationDelay: "460ms" }}>
        <div className="mb-3 flex items-center justify-between">
          <h3 className="flex items-center gap-2 text-lg font-bold"><Skull className="size-5 text-primary" />Video quality distorter</h3>
          <span className="font-mono text-sm text-primary">{distort === 0 ? "clean" : distort < 35 ? "crunchy" : distort < 70 ? "cursed" : "destroyed"}</span>
        </div>
        <Slider label="Make the video worse on purpose" value={distort} set={setDistort} min={0} max={100} />
        <p className="mt-2 text-xs text-muted-foreground">Pixelates the picture, adds noise, crushes the colours and drops the framerate and bitrate. The preview and the export use the same settings.</p>
      </div>

      <div className="anim-rise space-y-3 rounded-xl border border-border bg-card p-4" style={{ animationDelay: "520ms" }}>
        <p className="text-sm font-medium">Output: <span className="font-mono text-primary">{stretched ? `${stretched.width} × ${stretched.height} px MP4 · ${formatTime(total, true)}` : "Add a video first"}</span></p>
        <div className="flex flex-wrap gap-3">
          <Button onClick={() => void save()} disabled={!loaded || !stretched || busy} className="px-5 py-3 font-bold">{busy ? "Making mashup…" : "Export mashup MP4"}</Button>
          {ready && <Button variant="secondary" className="anim-pop px-5 py-3 font-bold" onClick={() => void deliverFile(ready.blob, ready.filename)}><Download />Download MP4</Button>}
        </div>
        {busy && (
          <div className="space-y-2" aria-live="polite">
            <progress className="h-2 w-full accent-primary" max={1} value={progress} aria-label="Mashup export progress" />
            <p className="text-sm text-muted-foreground">Converting directly — {Math.round(progress * 100)}%. You don't need to play it.</p>
          </div>
        )}
        {ready && <p className="text-sm text-muted-foreground" aria-live="polite">Your mashup is ready: {ready.filename}</p>}
        {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
      </div>
    </div>
  );
}
