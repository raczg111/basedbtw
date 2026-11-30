import { useEffect, useRef, useState } from "react";
import { DropZone } from "./DropZone";
import { Slider } from "./ImageStretcher";
import { deliverFile } from "./download";
import { exportSong, type ExportedFile } from "@/lib/media-export";

const CHARACTERS = ["Soft", "Hard", "Fuzz", "Fold"] as const;
type Character = (typeof CHARACTERS)[number];

function makeCurve(drive: number, c: Character) {
  const n = 2048, k = 1 + drive * 50, curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    let y: number;
    if (c === "Soft") y = Math.tanh(k * x) / Math.tanh(k);
    else if (c === "Hard") y = Math.max(-1, Math.min(1, x * k * 0.5));
    else if (c === "Fuzz") y = x > 0 ? 1 - Math.exp(-k * x) : -(1 - Math.exp(k * x * 0.5)) * 0.8;
    else y = Math.sin(x * (1 + drive * 8) * Math.PI / 2);
    curve[i] = y;
  }
  return curve;
}

const fmt = (s: number, ms = false) => {
  if (!isFinite(s)) return "0:00";
  const m = Math.floor(s / 60), r = s - m * 60;
  return `${m}:${ms ? r.toFixed(3).padStart(6, "0") : String(Math.floor(r)).padStart(2, "0")}`;
};

type Graph = { ctx: AudioContext; shaper: WaveShaperNode; tone: BiquadFilterNode; wet: GainNode; dry: GainNode; aL: AnalyserNode; aR: AnalyserNode };

export function SongLab() {
  const audio = useRef<HTMLAudioElement>(null);
  const graph = useRef<Graph | null>(null);
  const exportVersion = useRef(0);
  const [source, setSource] = useState<File | null>(null);
  const [url, setUrl] = useState("");
  const [playing, setPlaying] = useState(false);
  const [t, setT] = useState(0);
  const [dur, setDur] = useState(0);
  const [speed, setSpeed] = useState(100);
  const [pitch, setPitch] = useState(false);
  const [on, setOn] = useState(true);
  const [drive, setDrive] = useState(36);
  const [tone, setTone] = useState(86);
  const [mix, setMix] = useState(74);
  const [ch, setCh] = useState<Character>("Soft");
  const [lvl, setLvl] = useState({ L: -60, R: -60 });
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [ready, setReady] = useState<ExportedFile | null>(null);
  const [error, setError] = useState("");

  const ensureGraph = () => {
    if (graph.current || !audio.current) return;
    const ctx = new AudioContext();
    const src = ctx.createMediaElementSource(audio.current);
    const shaper = ctx.createWaveShaper(); shaper.oversample = "4x";
    const toneF = ctx.createBiquadFilter(); toneF.type = "lowpass";
    const wet = ctx.createGain(), dry = ctx.createGain(), out = ctx.createGain();
    const split = ctx.createChannelSplitter(2), aL = ctx.createAnalyser(), aR = ctx.createAnalyser();
    src.connect(dry).connect(out);
    src.connect(shaper).connect(toneF).connect(wet).connect(out);
    out.connect(ctx.destination); out.connect(split);
    split.connect(aL, 0); split.connect(aR, 1);
    graph.current = { ctx, shaper, tone: toneF, wet, dry, aL, aR };
  };

  useEffect(() => {
    const g = graph.current; if (!g) return;
    g.shaper.curve = makeCurve(drive / 100, ch);
    g.tone.frequency.value = 300 * Math.pow(60, tone / 100);
    const m = on ? mix / 100 : 0;
    g.wet.gain.value = m * 0.7; g.dry.gain.value = 1 - m;
  }, [drive, tone, mix, ch, on, playing]);

  useEffect(() => {
    const a = audio.current; if (!a) return;
    a.playbackRate = speed / 100;
    a.preservesPitch = !pitch;
  }, [speed, pitch, url]);

  useEffect(() => {
    if (!playing) return;
    let id = 0; const buf = new Float32Array(1024);
    const db = (an: AnalyserNode) => { an.getFloatTimeDomainData(buf); let s = 0; for (const v of buf) s += v * v; return Math.max(-60, 20 * Math.log10(Math.sqrt(s / buf.length) || 1e-6)); };
    const loop = () => { const g = graph.current; if (g) setLvl({ L: db(g.aL), R: db(g.aR) }); if (audio.current) setT(audio.current.currentTime); id = requestAnimationFrame(loop); };
    loop(); return () => cancelAnimationFrame(id);
  }, [playing]);

  useEffect(() => {
    exportVersion.current += 1;
    setReady(null);
    setProgress(0);
    setError("");
  }, [source, speed, pitch, on, drive, tone, mix, ch]);

  const save = async () => {
    if (!source) return;
    const version = exportVersion.current;
    setBusy(true);
    setReady(null);
    setError("");
    try {
      const result = await exportSong(source, {
        speed,
        pitchChanges: pitch,
        distortion: on,
        drive,
        tone,
        mix,
        character: ch,
      }, (value) => {
        if (exportVersion.current === version) setProgress(value);
      });
      if (exportVersion.current === version) setReady(result);
    } catch (cause) {
      if (exportVersion.current === version) setError(cause instanceof Error ? cause.message : "The export failed. Please try another song.");
    } finally {
      if (exportVersion.current === version) setBusy(false);
    }
  };

  const toggle = async () => {
    const a = audio.current; if (!a || !url) return;
    ensureGraph(); await graph.current?.ctx.resume();
    if (a.paused) await a.play(); else a.pause();
  };

  return (
    <div className="space-y-6">
      <DropZone accept="audio/*" label={source ? `Loaded: ${source.name} — drop another song to replace` : "Drop a song file here, or click to choose"} onFile={(file) => { if (url) URL.revokeObjectURL(url); setSource(file); setUrl(URL.createObjectURL(file)); setT(0); }} />
      <audio ref={audio} src={url || undefined} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onLoadedMetadata={(e) => setDur(e.currentTarget.duration)} onTimeUpdate={(e) => setT(e.currentTarget.currentTime)} />

      <div className="rounded-xl border border-border bg-card p-4">
        <div className="flex items-center gap-4">
          <button onClick={toggle} disabled={!url} className="h-12 w-12 shrink-0 rounded-full bg-primary text-lg font-bold text-primary-foreground disabled:opacity-40" aria-label={playing ? "Pause" : "Play"}>{playing ? "❚❚" : "▶"}</button>
          <div className="min-w-0 flex-1">
            <input type="range" min={0} max={dur || 0} step={0.01} value={t} onChange={(e) => { if (audio.current) audio.current.currentTime = Number(e.target.value); }} className="w-full accent-primary" aria-label="Position" />
            <div className="flex justify-between font-mono text-xs text-muted-foreground"><span>{fmt(t)}</span><span>{fmt(t, true)} / {fmt(dur, true)}</span><span>{fmt(dur)}</span></div>
          </div>
          <div className="flex shrink-0 gap-2">
            {(["L", "R"] as const).map((c) => (
              <div key={c} className="flex flex-col items-center gap-1">
                <span className="text-xs font-bold">{c}</span>
                <div className="relative h-16 w-3 overflow-hidden rounded bg-muted"><div className="absolute bottom-0 w-full bg-linear-to-t from-primary to-accent" style={{ height: `${((lvl[c] + 60) / 60) * 100}%` }} /></div>
                <span className="w-10 text-center font-mono text-[10px]">{lvl[c].toFixed(1)}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {source && (
        <div className="space-y-3 rounded-xl border border-border bg-card p-4">
          <div className="flex flex-wrap gap-3">
            <button onClick={() => void save()} disabled={busy} className="rounded-lg bg-primary px-5 py-3 font-bold text-primary-foreground disabled:opacity-50">{busy ? "Converting song…" : "Export MP3"}</button>
            {ready && <button onClick={() => void deliverFile(ready.blob, ready.filename)} className="rounded-lg bg-accent px-5 py-3 font-bold text-accent-foreground">Download MP3</button>}
          </div>
          {busy && (
            <div className="space-y-2" aria-live="polite">
              <progress className="h-2 w-full accent-primary" max={1} value={progress} aria-label="Song export progress" />
              <p className="text-sm text-muted-foreground">Converting directly — {Math.round(progress * 100)}%. You don't need to play the song.</p>
            </div>
          )}
          {ready && <p className="text-sm text-muted-foreground" aria-live="polite">Your MP3 is ready: {ready.filename}</p>}
          {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
        <Slider label="Speed" value={speed} set={setSpeed} min={25} max={300} />
        <button onClick={() => setPitch(!pitch)} aria-pressed={pitch} className={`h-full rounded-lg border px-6 py-3 font-bold tracking-widest ${pitch ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-muted-foreground"}`}>PITCH {pitch ? "ON" : "OFF"}</button>
      </div>
      <p className="-mt-3 text-xs text-muted-foreground">PITCH ON: the voice gets higher when faster and deeper when slower. PITCH OFF: only the tempo changes.</p>

      <div className="rounded-xl border border-border bg-card p-4">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-lg font-bold">Effect — Distortion</h3>
          <button onClick={() => setOn(!on)} aria-pressed={on} className={`rounded-full px-4 py-1 text-sm font-bold ${on ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}>{on ? "ON" : "OFF"}</button>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Slider label="Drive" value={drive} set={setDrive} min={0} max={100} />
          <Slider label="Tone" value={tone} set={setTone} min={0} max={100} />
          <Slider label="Mix" value={mix} set={setMix} min={0} max={100} />
        </div>
        <div className="mt-4">
          <div className="mb-2 text-sm font-medium">Character</div>
          <div className="flex flex-wrap gap-2">
            {CHARACTERS.map((c) => <button key={c} onClick={() => setCh(c)} className={`rounded-md border px-4 py-2 text-sm ${ch === c ? "border-primary bg-primary/15 text-primary" : "border-border"}`}>{c}</button>)}
          </div>
        </div>
      </div>
    </div>
  );
}
