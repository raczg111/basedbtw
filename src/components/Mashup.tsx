import { useEffect, useRef, useState } from "react";
import { Download, Film, Music, Pause, Play } from "lucide-react";
import { DropZone } from "./DropZone";
import { Slider } from "./ImageStretcher";
import { CHARACTERS, makeCurve, type Character } from "./SongLab";
import { deliverFile } from "./download";
import { exportMashup, evenExportSize, type ExportedFile } from "@/lib/media-export";
import { BASS_FREQUENCY, BASS_Q, bassBoostGain } from "@/lib/bass-boost";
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
  analyser: AnalyserNode;
};

const fmt = (s: number) => {
  if (!isFinite(s)) return "0:00";
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.floor(s - m * 60)).padStart(2, "0")}`;
};

/** Scales the output down only when the stretched video would exceed what the browser converter can handle. */
export function cappedMashupSize(width: number, height: number) {
  const factor = Math.min(1, MAX_SIDE / Math.max(width, height, 1));
  return { width: evenExportSize(width * factor), height: evenExportSize(height * factor) };
}

export function Mashup() {
  const audio = useRef<HTMLAudioElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const graph = useRef<Graph | null>(null);
  const bars = useRef<(HTMLSpanElement | null)[]>([]);
  const exportVersion = useRef(0);

  const [song, setSong] = useState<File | null>(null);
  const [songUrl, setSongUrl] = useState("");
  const [clip, setClip] = useState<File | null>(null);
  const [clipUrl, setClipUrl] = useState("");
  const [native, setNative] = useState<{ w: number; h: number } | null>(null);
  const [audioDur, setAudioDur] = useState(0);
  const [videoDur, setVideoDur] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [t, setT] = useState(0);

  const [speed, setSpeed] = useState(100);
  const [videoSpeed, setVideoSpeed] = useState(100);
  const [pitch, setPitch] = useState(false);
  const [bassBoost, setBassBoost] = useState(0);
  const [on, setOn] = useState(true);
  const [drive, setDrive] = useState(36);
  const [tone, setTone] = useState(86);
  const [mix, setMix] = useState(74);
  const [ch, setCh] = useState<Character>("Soft");
  const [vw, setVw] = useState(100);
  const [vh, setVh] = useState(100);

  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [ready, setReady] = useState<ExportedFile | null>(null);
  const [error, setError] = useState("");

  // Timeline time: each clip plays at its own speed; the mashup ends with the shorter clip, like the export.
  const sRate = speed / 100, vRate = videoSpeed / 100;
  const dur = audioDur && videoDur ? Math.min(audioDur / sRate, videoDur / vRate) : 0;
  const stretched = native ? cappedMashupSize((native.w * vw) / 100, (native.h * vh) / 100) : null;
  const ratio = native ? (native.w * vw) / (native.h * vh) : 16 / 9;
  const loaded = Boolean(songUrl && clipUrl);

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
    bass.gain.value = bassBoostGain(bassBoost);
    const wet = ctx.createGain(), dry = ctx.createGain(), out = ctx.createGain();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 128;
    src.connect(dry).connect(out);
    src.connect(shaper).connect(toneF).connect(wet).connect(out);
    out.connect(bass);
    bass.connect(ctx.destination);
    bass.connect(analyser);
    shaper.curve = makeCurve(drive / 100, ch);
    toneF.frequency.value = 300 * Math.pow(60, tone / 100);
    const m = on ? mix / 100 : 0;
    wet.gain.value = m * 0.7;
    dry.gain.value = 1 - m;
    graph.current = { ctx, shaper, tone: toneF, bass, wet, dry, analyser };
  };

  useEffect(() => {
    const g = graph.current;
    if (!g) return;
    g.shaper.curve = makeCurve(drive / 100, ch);
    g.tone.frequency.value = 300 * Math.pow(60, tone / 100);
    const m = on ? mix / 100 : 0;
    g.wet.gain.value = m * 0.7;
    g.dry.gain.value = 1 - m;
  }, [drive, tone, mix, ch, on, playing]);

  useEffect(() => {
    const g = graph.current;
    if (g) g.bass.gain.setTargetAtTime(bassBoostGain(bassBoost), g.ctx.currentTime, 0.02);
  }, [bassBoost]);

  // Song and video speeds are independent, like separate clips on a timeline.
  useEffect(() => {
    if (audio.current) {
      audio.current.playbackRate = sRate;
      audio.current.preservesPitch = !pitch;
    }
    if (video.current) video.current.playbackRate = vRate;
  }, [sRate, vRate, pitch, songUrl, clipUrl]);

  const stopBoth = () => {
    audio.current?.pause();
    video.current?.pause();
    setPlaying(false);
  };

  useEffect(() => {
    if (!playing) return;
    let id = 0;
    const data = new Uint8Array(BARS);
    const loop = () => {
      const a = audio.current, v = video.current, g = graph.current;
      if (a && v) {
        const time = a.currentTime / sRate;
        setT(time);
        if (Math.abs(v.currentTime - time * vRate) > 0.2) v.currentTime = time * vRate;
        if (dur && time >= dur - 0.03) { stopBoth(); a.currentTime = 0; v.currentTime = 0; setT(0); return; }
      }
      if (g) {
        g.analyser.getByteFrequencyData(data);
        bars.current.forEach((bar, i) => { if (bar) bar.style.transform = `scaleY(${Math.max(0.06, (data[i] ?? 0) / 255)})`; });
      }
      id = requestAnimationFrame(loop);
    };
    loop();
    return () => {
      cancelAnimationFrame(id);
      bars.current.forEach((bar) => { if (bar) bar.style.transform = "scaleY(0.06)"; });
    };
  }, [playing, dur, sRate, vRate]);

  useEffect(() => {
    exportVersion.current += 1;
    setReady(null);
    setProgress(0);
    setError("");
  }, [song, clip, speed, videoSpeed, pitch, on, drive, tone, mix, ch, bassBoost, vw, vh]);

  useEffect(() => () => { if (songUrl) URL.revokeObjectURL(songUrl); }, [songUrl]);
  useEffect(() => () => { if (clipUrl) URL.revokeObjectURL(clipUrl); }, [clipUrl]);

  const toggle = async () => {
    const a = audio.current, v = video.current;
    if (!a || !v || !loaded) return;
    ensureGraph();
    await graph.current?.ctx.resume();
    if (a.paused) {
      v.currentTime = (a.currentTime / sRate) * vRate;
      try { await Promise.all([a.play(), v.play()]); setPlaying(true); } catch { stopBoth(); }
    } else stopBoth();
  };

  const seek = (value: number) => {
    if (audio.current) audio.current.currentTime = value * sRate;
    if (video.current) video.current.currentTime = value * vRate;
    setT(value);
  };

  const save = async () => {
    if (!song || !clip || !stretched) return;
    const version = exportVersion.current;
    setBusy(true);
    setReady(null);
    setError("");
    try {
      const result = await exportMashup(clip, song, stretched.width, stretched.height,
        { speed, pitchChanges: pitch, distortion: on, drive, tone, mix, character: ch, bassBoost },
        (value) => { if (exportVersion.current === version) setProgress(value); }, videoSpeed);
      if (exportVersion.current === version) setReady(result);
    } catch (cause) {
      if (exportVersion.current === version) setError(cause instanceof Error ? cause.message : "The mashup failed. Please try other files.");
    } finally {
      if (exportVersion.current === version) setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="anim-rise" style={{ animationDelay: "0ms" }}>
          <DropZone accept="audio/*" label={song ? `Song: ${song.name} — drop another to replace` : "Drop a song here, or click to choose"}
            onFile={(file) => { stopBoth(); setSong(file); setSongUrl(URL.createObjectURL(file)); setT(0); setAudioDur(0); }} />
        </div>
        <div className="anim-rise" style={{ animationDelay: "90ms" }}>
          <DropZone accept="video/*" label={clip ? `Video: ${clip.name} — drop another to replace` : "Drop a video here, or click to choose"}
            onFile={(file) => { stopBoth(); setClip(file); setClipUrl(URL.createObjectURL(file)); setNative(null); setT(0); setVideoDur(0); }} />
        </div>
      </div>

      <div className="anim-rise overflow-hidden rounded-xl border border-border bg-card p-4" style={{ animationDelay: "160ms" }}>
        <div className="flex min-h-64 items-center justify-center overflow-hidden rounded-lg bg-muted/40 p-3">
          {clipUrl ? (
            <video ref={video} src={clipUrl} muted playsInline preload="auto" className="video-stage max-w-none object-fill"
              onLoadedMetadata={(e) => { setNative({ w: e.currentTarget.videoWidth, h: e.currentTarget.videoHeight }); setVideoDur(e.currentTarget.duration); }}
              style={{ width: `min(100%, calc(70vh * ${ratio}), ${native ? Math.round((native.w * vw) / 100) : 640}px)`, aspectRatio: `${ratio}`, height: "auto" }} />
          ) : (
            <p className="flex items-center gap-2 text-muted-foreground"><Film className="size-5" />Your video shows here</p>
          )}
        </div>
        <audio ref={audio} src={songUrl || undefined} onLoadedMetadata={(e) => setAudioDur(e.currentTarget.duration)} />

        <div className="viz mt-4" aria-hidden="true">
          {Array.from({ length: BARS }, (_, i) => <span key={i} ref={(el) => { bars.current[i] = el; }} className="viz-bar" style={{ transform: "scaleY(0.06)" }} />)}
        </div>

        <div className="mt-4 flex items-center gap-4">
          <Button size="icon" className={`size-12 shrink-0 rounded-full ${playing ? "playing-pulse" : ""}`} disabled={!loaded} onClick={() => void toggle()} aria-label={playing ? "Pause" : "Play"}>
            {playing ? <Pause /> : <Play />}
          </Button>
          <div className="min-w-0 flex-1">
            <input type="range" min={0} max={dur || 0} step={0.01} value={Math.min(t, dur || 0)} disabled={!loaded || !dur} onChange={(e) => seek(Number(e.target.value))} className="w-full accent-primary" aria-label="Position" />
            <div className="flex justify-between font-mono text-xs text-muted-foreground"><span>{fmt(t)}</span><span>{fmt(dur)}</span></div>
          </div>
        </div>
        {!loaded && <p className="mt-3 flex items-center gap-2 text-sm text-muted-foreground"><Music className="size-4" />Add both a song and a video to preview the mashup.</p>}
        {loaded && audioDur > 0 && videoDur > 0 && Math.abs(audioDur - videoDur) > 0.5 && <p className="mt-3 text-sm text-muted-foreground">The mashup ends when the shorter of the two ends ({fmt(dur)}).</p>}
      </div>

      <div className="anim-rise grid gap-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end" style={{ animationDelay: "220ms" }}>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="track-lane track-lane-song"><p className="lane-tag"><Music className="size-3.5" />Song track</p><Slider label="Song speed" value={speed} set={setSpeed} min={25} max={300} /></div>
          <div className="track-lane track-lane-video"><p className="lane-tag"><Film className="size-3.5" />Video track</p><Slider label="Video speed" value={videoSpeed} set={setVideoSpeed} min={25} max={300} /></div>
        </div>
        <button type="button" onClick={() => setPitch(!pitch)} aria-pressed={pitch} className={`h-full rounded-lg border px-6 py-3 font-bold tracking-widest ${pitch ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-muted-foreground"}`}>PITCH {pitch ? "ON" : "OFF"}</button>
      </div>

      <div className="anim-rise grid gap-4 sm:grid-cols-3" style={{ animationDelay: "280ms" }}>
        <Slider label="Bass boost" value={bassBoost} set={setBassBoost} min={0} max={100} />
        <Slider label="Video width" value={vw} set={setVw} />
        <Slider label="Video height" value={vh} set={setVh} />
      </div>

      <div className="anim-rise rounded-xl border border-border bg-card p-4" style={{ animationDelay: "340ms" }}>
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-lg font-bold">Effect — Distortion</h3>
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

      <div className="anim-rise space-y-3 rounded-xl border border-border bg-card p-4" style={{ animationDelay: "400ms" }}>
        <p className="text-sm font-medium">Output: <span className="font-mono text-primary">{stretched ? `${stretched.width} × ${stretched.height} px MP4` : "Add a video first"}</span></p>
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
