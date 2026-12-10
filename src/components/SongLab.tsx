import { useEffect, useRef, useState } from "react";
import { DropZone } from "./DropZone";
import { Slider } from "./ImageStretcher";
import { deliverFile } from "./download";
import { exportSong, type ExportedFile } from "@/lib/media-export";
import { useSongRecorder } from "@/hooks/use-song-recorder";
import { Button } from "@/components/ui/button";
import { Circle, Download, Square, X } from "lucide-react";
import { BASS_FREQUENCY, BASS_Q, bassBoostGain } from "@/lib/bass-boost";
import { PublishTrack } from "./PublishTrack";

export const CHARACTERS = ["Soft", "Hard", "Fuzz", "Fold"] as const;
export type Character = (typeof CHARACTERS)[number];

export function makeCurve(drive: number, c: Character) {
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

type Graph = { ctx: AudioContext; shaper: WaveShaperNode; tone: BiquadFilterNode; bass: BiquadFilterNode; wet: GainNode; dry: GainNode; aL: AnalyserNode; aR: AnalyserNode; recordingOut: MediaStreamAudioDestinationNode };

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
  const [bassBoost, setBassBoost] = useState(0);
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
    const bass = ctx.createBiquadFilter(); bass.type = "lowshelf";
    bass.frequency.value = BASS_FREQUENCY;
    bass.Q.value = BASS_Q;
    bass.gain.value = bassBoostGain(bassBoost);
    const wet = ctx.createGain(), dry = ctx.createGain(), out = ctx.createGain();
    const split = ctx.createChannelSplitter(2), aL = ctx.createAnalyser(), aR = ctx.createAnalyser();
    const recordingOut = ctx.createMediaStreamDestination();
    src.connect(dry).connect(out);
    src.connect(shaper).connect(toneF).connect(wet).connect(out);
    out.connect(bass);
    bass.connect(ctx.destination); bass.connect(split);
    bass.connect(recordingOut);
    split.connect(aL, 0); split.connect(aR, 1);
    shaper.curve = makeCurve(drive / 100, ch);
    toneF.frequency.value = 300 * Math.pow(60, tone / 100);
    wet.gain.value = (on ? mix / 100 : 0) * 0.7;
    dry.gain.value = 1 - (on ? mix / 100 : 0);
    graph.current = { ctx, shaper, tone: toneF, bass, wet, dry, aL, aR, recordingOut };
  };

  const take = useSongRecorder({
    prepare: async () => {
      ensureGraph();
      const g = graph.current;
      if (!g) throw new Error("Upload a song before recording.");
      await g.ctx.resume();
      return g.recordingOut.stream;
    },
    play: async () => {
      const a = audio.current;
      if (!a) throw new Error("The song isn't ready.");
      await a.play();
    },
    pause: () => audio.current?.pause(),
  });

  useEffect(() => {
    const g = graph.current; if (!g) return;
    g.shaper.curve = makeCurve(drive / 100, ch);
    g.tone.frequency.value = 300 * Math.pow(60, tone / 100);
    const m = on ? mix / 100 : 0;
    g.wet.gain.value = m * 0.7; g.dry.gain.value = 1 - m;
  }, [drive, tone, mix, ch, on, playing]);

  useEffect(() => {
    const g = graph.current; if (!g) return;
    g.bass.gain.setTargetAtTime(bassBoostGain(bassBoost), g.ctx.currentTime, 0.02);
  }, [bassBoost]);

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
  }, [source, speed, pitch, on, drive, tone, mix, ch, bassBoost]);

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
        bassBoost,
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
      <DropZone accept="audio/*" label={source ? `Loaded: ${source.name} — drop another song to replace` : "Drop a song file here, or click to choose"} onFile={(file) => { take.cancel(); if (url) URL.revokeObjectURL(url); setSource(file); setUrl(URL.createObjectURL(file)); setT(0); setDur(0); }} />
      <audio ref={audio} src={url || undefined} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => { if (take.phase === "recording") take.stop(); }} onLoadedMetadata={(e) => setDur(e.currentTarget.duration)} onTimeUpdate={(e) => setT(e.currentTarget.currentTime)} />

      <div className="rounded-xl border border-border bg-card p-4">
        <div className="flex items-center gap-4">
          <button onClick={toggle} disabled={!url || take.phase !== "idle"} className="h-12 w-12 shrink-0 rounded-full bg-primary text-lg font-bold text-primary-foreground disabled:opacity-40" aria-label={playing ? "Pause" : "Play"}>{playing ? "❚❚" : "▶"}</button>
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

      <section className="space-y-3 rounded-xl border-2 border-primary/50 bg-card p-4" aria-label="Live recorder">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="mr-auto font-bold">Live recorder</h2>
            {take.phase === "idle" ? (
              <Button onClick={() => void take.start()} disabled={!source || busy}><Circle className="text-destructive" fill="currentColor" />Record</Button>
            ) : take.phase === "countdown" ? (
              <Button variant="outline" onClick={take.cancel}><X />Cancel</Button>
            ) : (
              <Button variant="destructive" onClick={take.stop}><Square fill="currentColor" />Stop recording</Button>
            )}
            {take.recording && source && <Button variant="secondary" onClick={() => { const recording = take.recording; if (recording) void deliverFile(recording.blob, `${source.name.replace(/\.[^.]+$/, "")}-live.${recording.extension}`); }}><Download />Download recording</Button>}
            {take.recording && <PublishTrack label="Publish recording" defaultTitle={source?.name.replace(/\.[^.]+$/, "") || "Live take"} choices={[{ label: "Live recording", kind: "recording", getAudio: async () => { const recording = take.recording; if (!recording) throw new Error("Record a take first."); return { blob: recording.blob, filename: `live.${recording.extension}` }; } }]} />}
          </div>
          <div className="flex min-h-12 items-center gap-3" role="status" aria-live="polite">
            {take.phase === "countdown" ? <span className="font-mono text-4xl font-bold text-primary">{take.countdown}</span> : take.phase === "recording" ? <><Circle className="size-3 text-destructive" fill="currentColor" /><span className="font-mono">Recording · {fmt(take.seconds)}</span></> : take.recording ? <span className="text-sm text-muted-foreground">Recording ready</span> : <span className="text-sm text-muted-foreground">{source ? "Press Record — 3, 2, 1, then recording starts from the position slider and captures your effect changes." : "Add a song above to start recording."}</span>}
          </div>
          {take.error && <p role="alert" className="text-sm text-destructive">{take.error}</p>}
      </section>

      <div className="space-y-3 rounded-xl border border-border bg-card p-4">
          <div className="flex flex-wrap gap-3">
            <PublishTrack disabled={!source || busy || take.phase !== "idle"} defaultTitle={source?.name.replace(/\.[^.]+$/, "") || ""} choices={[
              { label: "Edited song", kind: "edit", getAudio: async () => { if (!source) throw new Error("Upload a song first."); if (ready) return ready; return exportSong(source, { speed, pitchChanges: pitch, distortion: on, drive, tone, mix, character: ch, bassBoost }, () => {}); } },
              { label: "Original song", kind: "song", getAudio: async () => { if (!source) throw new Error("Upload a song first."); return { blob: source, filename: source.name }; } },
            ]} />
            <button onClick={() => void save()} disabled={!source || busy || take.phase !== "idle"} className="rounded-lg bg-primary px-5 py-3 font-bold text-primary-foreground disabled:opacity-50">{busy ? "Converting song…" : "Export MP3"}</button>
            {ready && <button onClick={() => void deliverFile(ready.blob, ready.filename)} className="rounded-lg bg-accent px-5 py-3 font-bold text-accent-foreground">Download MP3</button>}
          </div>
          {busy && (
            <div className="space-y-2" aria-live="polite">
              <progress className="h-2 w-full accent-primary" max={1} value={progress} aria-label="Song export progress" />
              <p className="text-sm text-muted-foreground">Converting directly — {Math.round(progress * 100)}%. You don't need to play the song.</p>
            </div>
          )}
          {ready && <p className="text-sm text-muted-foreground" aria-live="polite">Your MP3 is ready: {ready.filename}</p>}
          {!source && <p className="text-sm text-muted-foreground">Add a song above to export it.</p>}
          {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
      </div>

      <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
        <Slider label="Speed" value={speed} set={setSpeed} min={25} max={300} />
        <button onClick={() => setPitch(!pitch)} aria-pressed={pitch} className={`h-full rounded-lg border px-6 py-3 font-bold tracking-widest ${pitch ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-muted-foreground"}`}>PITCH {pitch ? "ON" : "OFF"}</button>
      </div>
      <p className="-mt-3 text-xs text-muted-foreground">PITCH ON: the voice gets higher when faster and deeper when slower. PITCH OFF: only the tempo changes.</p>

      <Slider label="Bass boost" value={bassBoost} set={setBassBoost} min={0} max={100} />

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
