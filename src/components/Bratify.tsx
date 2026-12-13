import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Download, FileText, Pause, Play, Sparkles, X } from "lucide-react";
import { DropZone } from "./DropZone";
import { Slider } from "./ImageStretcher";
import { deliverFile } from "./download";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { exportBratVideo, type ExportedFile } from "@/lib/media-export";
import { alignBratLyrics } from "@/lib/bratify.functions";
import {
  alignWords,
  extractVocalFeatures,
  lineStartFlags,
  sungLyricWords,
  type VocalFeatures,
} from "@/lib/bratify-align";
import { agreesWithLrc, looksLikeLrc, lrcLyrics, lrcPriorFromAudio, lrcWindow, parseLrc, type Lrc } from "@/lib/lrc";
import {
  BRAT_AI_RATE,
  BRAT_ASPECTS,
  BRAT_LENGTHS,
  BRAT_PALETTE,
  analyzeVocals,
  base64Bytes,
  clipLength,
  clipMono,
  clipStartMax,
  contrastText,
  cueObjectAt,
  cuesToPopSegments,
  popAt,
  detectBeats,
  fallbackCues,
  normalizeCues,
  paintBratFrame,
  refineCuesWithOnsets,
  shiftCues,
  vocalCues,
  wavBytes,
  type BratAspect,
  type BratCue,
  type BratLength,
  type VocalAnalysis,
} from "@/lib/bratify";

const fmt = (seconds: number) => {
  if (!isFinite(seconds) || seconds < 0) return "0:00";
  const minutes = Math.floor(seconds / 60);
  const rest = Math.floor(seconds - minutes * 60);
  return `${minutes}:${String(rest).padStart(2, "0")}`;
};

type AudioGraph = { ctx: AudioContext; source: MediaElementAudioSourceNode };

function audioContextClass() {
  const scope = window as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  const Ctor = scope.AudioContext ?? scope.webkitAudioContext;
  if (!Ctor)
    throw new Error(
      "This browser can't play audio through the brat renderer. Try Chrome, Safari or Firefox.",
    );
  return Ctor;
}

async function decodeSong(file: File) {
  const ctx = new (audioContextClass())();
  try {
    return await ctx.decodeAudioData(await file.arrayBuffer());
  } finally {
    void ctx.close();
  }
}

export function Bratify() {
  const audio = useRef<HTMLAudioElement>(null);
  const preview = useRef<HTMLCanvasElement>(null);
  const graph = useRef<AudioGraph | null>(null);
  const analysis = useRef(0);
  const exportVersion = useRef(0);
  const aiTicket = useRef(0);
  const aiKey = useRef("");
  const aiAttempt = useRef("");
  const aiCues = useRef<BratCue[]>([]);
  const audioCache = useRef<{ key: string; data: string } | null>(null);

  const [source, setSource] = useState<File | null>(null);
  const [url, setUrl] = useState("");
  const [lyrics, setLyrics] = useState("");
  const [lrc, setLrc] = useState<Lrc | null>(null);
  const [lrcNote, setLrcNote] = useState("");
  const [features, setFeatures] = useState<VocalFeatures | null>(null);
  const [deepBusy, setDeepBusy] = useState(false);
  const lrcRef = useRef<{ cues: BratCue[]; lineStarts: boolean[] } | null>(null);
  const lrcInput = useRef<HTMLInputElement>(null);
  const [decoded, setDecoded] = useState<AudioBuffer | null>(null);
  const [duration, setDuration] = useState(0);
  const [start, setStart] = useState(0);
  const [length, setLength] = useState<BratLength>(30);
  const [sync, setSync] = useState<"vocals" | "beat">("vocals");
  const [aspect, setAspect] = useState<BratAspect>("square");
  const [background, setBackground] = useState<string>(BRAT_PALETTE[0].background);
  const [blur, setBlur] = useState(2);
  const [nudge, setNudge] = useState(0);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [aligning, setAligning] = useState(false);
  const [aiUsed, setAiUsed] = useState(false);
  const [aiNote, setAiNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [ready, setReady] = useState<ExportedFile | null>(null);
  const [error, setError] = useState("");

  const size = BRAT_ASPECTS[aspect];
  const clip = duration > 0 ? clipLength(Math.min(length, duration)) : length;
  const maxStart = duration > 0 ? clipStartMax(duration, clip) : 0;

  /** Only the selected clip is analysed, so moving "Start at" re-times the words instantly. */
  const clipWindow = useMemo(() => {
    if (!decoded) return null;
    const rate = decoded.sampleRate;
    const from = Math.max(0, Math.floor(start * rate));
    const to = Math.min(decoded.length, Math.floor((start + clip) * rate));
    if (to - from < 512) return null;
    return { samples: decoded.getChannelData(0).subarray(from, to), rate };
  }, [decoded, start, clip]);

  const clipBeats = useMemo(
    () => (clipWindow ? detectBeats(clipWindow.samples, clipWindow.rate) : []),
    [clipWindow],
  );
  const clipVocals = useMemo<VocalAnalysis>(
    () =>
      clipWindow ? analyzeVocals(clipWindow.samples, clipWindow.rate) : { phrases: [], onsets: [] },
    [clipWindow],
  );
  /** The deep listen: separates drums from voice and finds every sung attack, so timing never rests on a guess. */
  useEffect(() => {
    setFeatures(null);
    if (!clipWindow) return;
    let alive = true;
    setDeepBusy(true);
    const timer = setTimeout(() => {
      const found = extractVocalFeatures(clipWindow.samples, clipWindow.rate);
      if (!alive) return;
      setFeatures(found);
      setDeepBusy(false);
    }, 30);
    return () => {
      alive = false;
      clearTimeout(timer);
      setDeepBusy(false);
    };
  }, [clipWindow]);

  /** With an LRC the clip only uses the lines sung inside it, so a whole song's lyrics can stay pasted. */
  const lrcClip = useMemo(() => (lrc ? lrcWindow(lrc, start, clip) : null), [lrc, start, clip]);
  const clipLyrics = lrcClip ? lrcClip.lyrics : lyrics;

  const [cues, setCues] = useState<BratCue[]>([]);
  const sung = sync === "vocals" && clipVocals.phrases.length > 0;
  const aiKeyValue = `${source?.name ?? ""}|${source?.size ?? 0}|${start.toFixed(2)}|${clip.toFixed(2)}|${clipLyrics}`;
  useEffect(() => {
    if (aiKey.current !== aiKeyValue) {
      aiKey.current = "";
      aiCues.current = [];
    }
    lrcRef.current = null;
    let note = "";
    if (sync === "vocals" && features && features.frames && clipLyrics.trim()) {
      if (lrcClip?.cues.length) {
        const prior = lrcPriorFromAudio(lrcClip, features, clip);
        const result = alignWords(clipLyrics, features, clip, prior.cues, "lrc", prior.lineStarts);
        lrcRef.current = { cues: result.cues, lineStarts: prior.lineStarts };
        setCues(result.cues);
        note = `LRC timed ${result.cues.length} words from the file${
          Math.abs(prior.bias) >= 0.1 ? ` — fixed a ${Math.abs(prior.bias).toFixed(1)}s offset in it` : ""
        }.`;
      } else {
        setCues(alignWords(clipLyrics, features, clip).cues);
      }
    } else {
      setCues(sung ? vocalCues(clipLyrics, clipVocals, clip) : fallbackCues(clipLyrics, clipBeats, clip));
    }
    setAiUsed(false);
    setAiNote(note);
  }, [clipLyrics, lrcClip, features, sync, clipBeats, clipVocals, clip, sung, aiKeyValue]);

  /** Put a previous AI result back when the user flicks between the singer and the beat grid. */
  useEffect(() => {
    if (sync === "vocals" && aiKey.current === aiKeyValue && aiCues.current.length) {
      setCues(aiCues.current);
      setAiUsed(true);
    }
  }, [sync, aiKeyValue]);

  const timed = useMemo(() => shiftCues(cues, nudge), [cues, nudge]);
  const segments = useMemo(() => cuesToPopSegments(timed, clip), [timed, clip]);
  const relative = Math.max(0, Math.min(clip, time - start));
  const activeCue = cueObjectAt(timed, relative);
  const activeText = activeCue?.text ?? "";
  // Eighths keep the preview repainting only while a word is actually hitting.
  const pop = activeCue ? Math.round(popAt(activeCue, relative) * 8) / 8 : 0;

  useEffect(() => {
    if (start <= maxStart) return;
    setStart(maxStart);
    if (audio.current && !playing) audio.current.currentTime = maxStart;
  }, [maxStart, start, playing]);

  useEffect(() => {
    const canvas = preview.current;
    if (!canvas) return;
    const scale = Math.min(1, 720 / Math.max(size.width, size.height));
    canvas.width = Math.round(size.width * scale);
    canvas.height = Math.round(size.height * scale);
  }, [size]);

  useEffect(() => {
    const canvas = preview.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    paintBratFrame(ctx, {
      text: activeText,
      background,
      width: canvas.width,
      height: canvas.height,
      blur,
      pop,
    });
  }, [activeText, pop, background, blur, size]);

  useEffect(() => {
    exportVersion.current += 1;
    setReady(null);
    setProgress(0);
    setError("");
  }, [source, lyrics, lrc, start, clip, aspect, background, blur, nudge, cues]);

  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url);
    },
    [url],
  );

  useEffect(
    () => () => {
      const current = graph.current;
      graph.current = null;
      if (current) void current.ctx.close();
    },
    [],
  );

  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    const loop = () => {
      const element = audio.current;
      if (!element) return;
      setTime(element.currentTime);
      if (element.currentTime >= start + clip) {
        element.pause();
        setPlaying(false);
        return;
      }
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [playing, start, clip]);

  const ensureGraph = () => {
    if (graph.current || !audio.current) return graph.current;
    const ctx = new (audioContextClass())();
    const node = ctx.createMediaElementSource(audio.current);
    node.connect(ctx.destination);
    graph.current = { ctx, source: node };
    return graph.current;
  };

  const chooseSong = (file: File) => {
    const ticket = ++analysis.current;
    const element = audio.current;
    if (element) {
      element.pause();
      element.currentTime = 0;
    }
    setSource(file);
    setUrl(URL.createObjectURL(file));
    setDecoded(null);
    setDuration(0);
    setStart(0);
    setTime(0);
    setPlaying(false);
    setAnalyzing(true);
    setError("");
    void decodeSong(file)
      .then((buffer) => {
        if (analysis.current !== ticket) return;
        setDuration(buffer.duration);
        setDecoded(buffer);
      })
      .catch(() => {
        if (analysis.current === ticket)
          setError("That song couldn't be decoded. Try a WAV, MP3 or M4A file.");
      })
      .finally(() => {
        if (analysis.current === ticket) setAnalyzing(false);
      });
  };

  const toggle = async () => {
    const element = audio.current;
    if (!element || !url) return;
    const current = ensureGraph();
    await current?.ctx.resume();
    if (element.paused) {
      if (element.currentTime < start || element.currentTime >= start + clip - 0.05)
        element.currentTime = start;
      await element.play();
    } else {
      element.pause();
    }
  };

  const seek = (value: number) => {
    const element = audio.current;
    if (!element) return;
    element.currentTime = value;
    setTime(value);
  };

  /** Base64 WAV of the selected clip, cached so re-timing after a lyrics edit skips the encode. */
  const clipAudio = useCallback(() => {
    const key = `${source?.name ?? ""}|${source?.size ?? 0}|${start.toFixed(2)}|${clip.toFixed(2)}`;
    if (audioCache.current?.key === key) return audioCache.current.data;
    if (!decoded) return "";
    const channels: Float32Array[] = [];
    for (let i = 0; i < decoded.numberOfChannels; i++) channels.push(decoded.getChannelData(i));
    const mono = clipMono(channels, decoded.sampleRate, start, clip);
    if (!mono.length) return "";
    const data = base64Bytes(wavBytes(mono, BRAT_AI_RATE));
    audioCache.current = { key, data };
    return data;
  }, [source, decoded, start, clip]);

  const detect = useCallback(
    async (mode: "auto" | "manual") => {
      if (!source || !clipLyrics.trim()) return;
      const key = aiKeyValue;
      if (mode === "auto" && aiAttempt.current === key) return;
      aiAttempt.current = key;
      const ticket = ++aiTicket.current;
      setAligning(true);
      if (mode === "manual") setAiNote("");
      try {
        const result = await alignBratLyrics({
          data: {
            lyrics: clipLyrics.slice(0, 4000),
            length: clip,
            onsets: (sung ? clipVocals.onsets : clipBeats).slice(0, 400),
            audio: clipAudio() || undefined,
          },
        });
        if (aiTicket.current !== ticket) return;
        const heard = result.words ?? [];
        if (result.ai && (result.cues.length > 0 || heard.length > 0)) {
          aiKey.current = key;
          // A transcript-only answer has no clock. Keep only the words it heard, mapped back onto
          // the user's lyrics, and let the audio decide when each one lands. When a model clock
          // does exist it is used as a prior and corrected, never trusted outright.
          const clean = sungLyricWords(clipLyrics, heard);
          // A model clock that lost some of the sung words would drop them from the video.
          const timed = result.timed !== false && result.cues.length > 0 && result.cues.length >= clean.length;
          if (!timed && (lrcRef.current || !clean.length)) {
            setAiUsed(false);
            setAiNote(
              lrcRef.current
                ? "AI heard the singer; your LRC already times these words, so it stays."
                : "What AI heard didn't match your lyrics, so the voice-band timing stays on.",
            );
            return;
          }
          const texts = clean;
          const prior: BratCue[] = timed ? result.cues : texts.map((text) => ({ text, start: 0, end: 0 }));
          const flags = lineStartFlags(clipLyrics, prior.map((cue) => cue.text));
          const deep = features?.frames ? alignWords(clipLyrics, features, clip, prior, "ai", flags, timed) : null;
          const reference = lrcRef.current;
          const disagrees =
            deep && reference ? !agreesWithLrc(deep.cues, reference.cues, reference.lineStarts) : false;
          if (disagrees) {
            setAiUsed(false);
            setAiNote("The AI's timing disagreed with your LRC, so the LRC timing stays.");
            return;
          }
          const next = deep?.cues.length
            ? deep.cues
            : timed
              ? normalizeCues(refineCuesWithOnsets(result.cues, clipVocals.onsets, clip, 0.12), clip)
              : [];
          if (!next.length) {
            setAiUsed(false);
            setAiNote(
              features?.frames
                ? "AI heard the singer, but no word could be placed on an attack — try “Re-time”."
                : "Still listening to the audio — try “Re-time” in a moment.",
            );
            return;
          }
          aiCues.current = next;
          setCues(next);
          setAiUsed(true);
          const corrected =
            deep && Math.abs(deep.drift) >= 0.2
              ? ` Its clock was ${Math.abs(deep.drift).toFixed(1)}s out, so it was corrected.`
              : "";
          setAiNote(`AI heard the singer. Every word was pulled onto a real vocal attack.${corrected}`);
        } else if (result.heard) {
          setAiUsed(false);
          setAiNote(
            "AI listened but found no sung words in this clip — move Start at to the verse, or keep the voice-band timing.",
          );
        } else {
          setAiUsed(false);
          setAiNote(
            mode === "manual"
              ? "AI timing isn't available right now, so the voice-band timing stays on."
              : "",
          );
        }
      } catch {
        if (aiTicket.current !== ticket) return;
        setAiUsed(false);
        setAiNote(
          mode === "manual"
            ? "AI timing isn't available right now, so the voice-band timing stays on."
            : "",
        );
      } finally {
        if (aiTicket.current === ticket) setAligning(false);
      }
    },
    [aiKeyValue, source, clipLyrics, features, clip, sung, clipVocals, clipBeats, clipAudio],
  );

  /** Takes an LRC (from a file or pasted): its lines become the lyrics and its timestamps become anchors. */
  const importLrc = useCallback(
    (text: string) => {
      const parsed = parseLrc(text);
      if (!parsed) {
        setLrcNote("That doesn't look like an LRC file — it needs at least two lines like [00:12.50]lyrics.");
        return;
      }
      setLrc(parsed);
      setLyrics(lrcLyrics(parsed));
      setLrcNote("");
      // Jump to the first lyric when none are inside the current clip.
      const first = parsed.lines[0]?.time ?? 0;
      const inside = parsed.lines.some((line) => line.end > start && line.time < start + clip);
      if (!inside && duration > 0) {
        const value = Math.max(0, Math.min(Math.floor(maxStart), Math.floor(Math.max(0, first - 0.5))));
        setStart(value);
        if (audio.current && !playing) seek(value);
      }
      aiAttempt.current = "";
    },
    [start, clip, duration, maxStart, playing, seek],
  );

  const chooseLrcFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      importLrc(
        typeof file.text === "function"
          ? await file.text()
          : await new Promise<string>((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(String(reader.result ?? ""));
              reader.onerror = () => reject(reader.error);
              reader.readAsText(file);
            }),
      );
    } catch {
      setLrcNote("That file couldn't be read.");
    }
  };

  const editLyrics = (value: string) => {
    if (looksLikeLrc(value)) {
      importLrc(value);
      return;
    }
    if (lrc) setLrcNote("You edited the lyrics, so the LRC timestamps are off — words are timed from the audio instead.");
    setLrc(null);
    setLyrics(value);
  };

  const align = () => detect("manual");

  /** Listen to the singer automatically once the clip is decoded, and again after a re-clip. */
  useEffect(() => {
    if (sync !== "vocals" || !source || !clipLyrics.trim() || !decoded || !features) return;
    if (aiAttempt.current === aiKeyValue) return;
    const timer = setTimeout(() => void detect("auto"), 800);
    return () => clearTimeout(timer);
  }, [sync, source, clipLyrics, decoded, features, aiKeyValue, detect]);

  const save = async () => {
    if (!source || !lyrics.trim() || !segments.length) return;
    const version = ++exportVersion.current;
    setBusy(true);
    setReady(null);
    setError("");
    setProgress(0);
    try {
      const { width, height } = size;
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Your browser couldn't prepare the brat video frames.");
      const frames: { png: Uint8Array; duration: number }[] = [];
      for (let i = 0; i < segments.length; i++) {
        const segment = segments[i];
        if (!segment) continue;
        paintBratFrame(ctx, { text: segment.text, background, width, height, blur, pop: segment.pop ?? 0 });
        const png = await new Promise<Blob>((resolve, reject) => {
          canvas.toBlob(
            (blob) =>
              blob ? resolve(blob) : reject(new Error("A brat frame couldn't be rendered.")),
            "image/png",
          );
        });
        frames.push({ png: new Uint8Array(await png.arrayBuffer()), duration: segment.duration });
        if (i % 8 === 0) await new Promise((resolve) => setTimeout(resolve, 0));
        if (exportVersion.current !== version) return;
      }
      if (!frames.length) throw new Error("Add a few lyrics before making the video.");
      setProgress(0.02);
      const result = await exportBratVideo(frames, source, start, clip, (value) => {
        if (exportVersion.current === version) setProgress(value);
      });
      if (exportVersion.current === version) setReady(result);
    } catch (cause) {
      if (exportVersion.current === version)
        setError(
          cause instanceof Error
            ? cause.message
            : "The brat video couldn't be made. Try another song.",
        );
    } finally {
      if (exportVersion.current === version) setBusy(false);
    }
  };

  const beatLabel = analyzing
    ? "Listening for the singer…"
    : !source
      ? "Add a song and Bratify listens for the sung words"
      : clipVocals.phrases.length
        ? `${clipVocals.phrases.length} sung phrase${
            clipVocals.phrases.length === 1 ? "" : "s"
          } · ${clipVocals.onsets.length} word hits`
        : `No vocals found — ${clipBeats.length} beats drive the flashes`;

  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">
        Upload a song and its lyrics, pick a colour, and Bratify flashes short lowercase words when
        the singer hits them — the classic brat lyric video, timed to the vocal, not just the drums.
      </p>

      <DropZone
        accept="audio/*"
        label={
          source
            ? `Loaded: ${source.name} — drop another song to replace`
            : "Drop a song file here, or click to choose"
        }
        onFile={chooseSong}
      />
      <audio
        ref={audio}
        src={url || undefined}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        onTimeUpdate={(event) => setTime(event.currentTarget.currentTime)}
      />

      <section
        className="space-y-3 rounded-xl border border-border bg-card p-4"
        aria-label="Lyrics"
      >
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="mr-auto font-bold">Lyrics</h2>
          <input
            ref={lrcInput}
            type="file"
            accept=".lrc,.txt,text/plain"
            className="sr-only"
            aria-label="Import LRC file"
            onChange={(event) => {
              void chooseLrcFile(event.target.files?.[0]);
              event.target.value = "";
            }}
          />
          <Button variant="outline" onClick={() => lrcInput.current?.click()}>
            <FileText />
            Import LRC
          </Button>
          <Button
            variant="outline"
            onClick={() => void align()}
            disabled={!source || !lyrics.trim() || aligning || busy}
          >
            <Sparkles />
            {aligning ? "Listening…" : aiUsed ? "Re-time with AI" : "AI align"}
          </Button>
        </div>
        <Textarea
          value={lyrics}
          onChange={(event) => editLyrics(event.target.value)}
          placeholder={
            "Paste the lyrics here — one short line per bar works best.\n\ni'm your favorite\ni'm your favorite"
          }
          rows={6}
          aria-label="Lyrics"
        />
        {lrc && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-primary/40 bg-primary/10 px-3 py-2 text-sm">
            <FileText className="size-4 text-primary" aria-hidden="true" />
            <span className="font-medium">
              LRC loaded{lrc.title ? ` — ${lrc.title}` : ""} · {lrc.lines.length} lines
            </span>
            <span className="text-muted-foreground">
              {lrcClip && lrcClip.cues.length
                ? `using lines ${lrcClip.from + 1}–${lrcClip.to} for this clip`
                : "no lines fall inside this clip — move Start at"}
            </span>
            <Button
              variant="ghost"
              size="sm"
              className="ml-auto"
              onClick={() => {
                setLrc(null);
                setLrcNote("");
              }}
            >
              <X />
              Clear LRC
            </Button>
          </div>
        )}
        {lrcNote && (
          <p className="text-xs text-muted-foreground" role="status">
            {lrcNote}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span>{beatLabel}</span>
          <span aria-hidden="true">·</span>
          <span>{timed.length} lyric flashes</span>
          {deepBusy && <span className="font-medium text-primary">Analysing the vocals…</span>}
          {aiUsed && <span className="font-medium text-primary">AI timed</span>}
        </div>
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Sync to">
          <span className="text-xs font-medium text-muted-foreground">Sync to</span>
          {(
            [
              { key: "vocals", label: "Singer's words" },
              { key: "beat", label: "Beat grid" },
            ] as const
          ).map((mode) => (
            <button
              key={mode.key}
              type="button"
              onClick={() => setSync(mode.key)}
              aria-pressed={sync === mode.key}
              className={`rounded-md border px-3 py-1.5 text-xs ${
                sync === mode.key ? "border-primary bg-primary/15 text-primary" : "border-border"
              }`}
            >
              {mode.label}
            </button>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">
          Singer's words lands each flash on a sung syllable. Beat grid is for instrumentals or when
          the vocal is buried in the mix.
        </p>
        {aligning && (
          <p className="text-xs text-muted-foreground" aria-live="polite">
            AI is listening to the singer to place each word…
          </p>
        )}
        {aiNote && (
          <p className="text-xs text-muted-foreground" aria-live="polite">
            {aiNote}
          </p>
        )}
      </section>

      <section
        className="space-y-3 rounded-xl border border-border bg-card p-4"
        aria-label="Brat preview"
      >
        <div
          className="mx-auto w-full"
          style={{ maxWidth: aspect === "vertical" ? 300 : aspect === "square" ? 420 : 640 }}
        >
          <canvas
            ref={preview}
            className="block w-full rounded-md border border-border"
            style={{ aspectRatio: `${size.width} / ${size.height}` }}
            role="img"
            aria-label="Brat lyric video preview"
          />
        </div>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => void toggle()}
            disabled={!url}
            className="h-11 w-11 shrink-0 rounded-full bg-primary font-bold text-primary-foreground disabled:opacity-40"
            aria-label={playing ? "Pause" : "Play"}
          >
            {playing ? (
              <Pause className="mx-auto size-4" />
            ) : (
              <Play className="mx-auto size-4" fill="currentColor" />
            )}
          </button>
          <input
            type="range"
            min={start}
            max={start + clip}
            step={0.01}
            value={Math.max(start, Math.min(start + clip, time))}
            onChange={(event) => seek(Number(event.target.value))}
            disabled={!url}
            className="w-full accent-primary"
            aria-label="Preview position"
          />
          <span className="shrink-0 font-mono text-xs text-muted-foreground">
            {fmt(Math.max(0, Math.min(clip, time - start)))} / {fmt(clip)}
          </span>
        </div>
        <Slider label="Blur" value={blur} set={setBlur} min={0} max={12} unit="px" />
        <p className="text-xs text-muted-foreground">
          The blurred text is the album-cover look; slide to 0 for crisp flashes.
        </p>
      </section>

      <section
        className="space-y-4 rounded-xl border border-border bg-card p-4"
        aria-label="Look and timing"
      >
        <div>
          <h2 className="mb-2 font-bold">Background</h2>
          <div className="flex flex-wrap items-center gap-2">
            {BRAT_PALETTE.map((colour) => {
              const active = background.toLowerCase() === colour.background.toLowerCase();
              return (
                <button
                  key={colour.name}
                  type="button"
                  onClick={() => setBackground(colour.background)}
                  aria-pressed={active}
                  aria-label={`${colour.name} background`}
                  title={colour.name}
                  className={`h-11 w-11 rounded-full border-2 transition-transform ${active ? "scale-105 border-primary ring-2 ring-primary/40" : "border-border"}`}
                  style={{ backgroundColor: colour.background }}
                />
              );
            })}
            <label className="inline-flex h-11 items-center gap-2 rounded-full border border-border px-3 text-sm">
              <input
                type="color"
                value={background}
                onChange={(event) => setBackground(event.target.value)}
                className="h-6 w-6 cursor-pointer border-0 bg-transparent p-0"
                aria-label="Custom background colour"
              />
              custom
            </label>
            <span
              className="ml-1 text-xs text-muted-foreground"
              style={{ color: contrastText(background) }}
            >
              text preview
            </span>
          </div>
        </div>

        <div>
          <h3 className="mb-2 text-sm font-bold">Shape</h3>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Video shape">
            {(Object.keys(BRAT_ASPECTS) as BratAspect[]).map((key) => {
              const value = BRAT_ASPECTS[key];
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setAspect(key)}
                  aria-pressed={aspect === key}
                  className={`rounded-md border px-4 py-2 text-sm ${aspect === key ? "border-primary bg-primary/15 text-primary" : "border-border"}`}
                >
                  {value.label} · {value.width}×{value.height}
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <h3 className="mb-2 text-sm font-bold">Clip length</h3>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Clip length">
            {BRAT_LENGTHS.map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => setLength(value)}
                aria-pressed={length === value}
                className={`rounded-md border px-4 py-2 text-sm ${length === value ? "border-primary bg-primary/15 text-primary" : "border-border"}`}
              >
                {value} seconds
              </button>
            ))}
            {duration > 0 && duration < length && (
              <span className="self-center text-xs text-muted-foreground">
                Song is only {fmt(duration)}
              </span>
            )}
          </div>
        </div>

        <Slider
          label="Start at"
          value={Math.round(start)}
          set={(value) => {
            setStart(value);
            if (audio.current && !playing) seek(value);
          }}
          min={0}
          max={Math.max(0, Math.floor(maxStart))}
          unit="s"
        />
        <Slider
          label="Timing nudge"
          value={Math.round(nudge * 1000)}
          set={(value) => setNudge(value / 1000)}
          min={-75}
          max={75}
          unit="ms"
        />
        <p className="text-xs text-muted-foreground">
          Nudge every flash earlier or later if the first line lands just off the beat.
        </p>
      </section>

      <div className="space-y-3 rounded-xl border border-border bg-card p-4">
        <div className="flex flex-wrap items-center gap-3">
          <Button
            onClick={() => void save()}
            disabled={!source || !lyrics.trim() || !segments.length || busy || analyzing}
            className="font-bold"
          >
            {busy ? "Making brat video…" : "Make brat video"}
          </Button>
          {ready && (
            <Button
              variant="secondary"
              onClick={() => {
                const file = ready;
                if (file) void deliverFile(file.blob, file.filename);
              }}
              className="font-bold"
            >
              <Download /> Download MP4
            </Button>
          )}
        </div>
        {busy && (
          <div className="space-y-2" aria-live="polite">
            <progress
              className="h-2 w-full accent-primary"
              max={1}
              value={progress}
              aria-label="Brat video progress"
            />
            <p className="text-sm text-muted-foreground">
              Rendering frames, then muxing the song — {Math.round(progress * 100)}%.
            </p>
          </div>
        )}
        {ready && (
          <p className="text-sm text-muted-foreground" aria-live="polite">
            Your brat video is ready: {ready.filename}
          </p>
        )}
        {!source && <p className="text-sm text-muted-foreground">Add a song above to start.</p>}
        {error && (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
