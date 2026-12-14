import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Download, FileText, Pause, Play, Sparkles, X } from "lucide-react";
import { DropZone } from "./DropZone";
import { SongSearch } from "./SongSearch";
import { Slider } from "./ImageStretcher";
import { deliverFile } from "./download";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { exportBratVideo, type ExportedFile } from "@/lib/media-export";
import { alignBratLyrics } from "@/lib/bratify.functions";
import {
  alignWords,
  extractVocalFeatures,
  type VocalFeatures,
} from "@/lib/bratify-align";
import { sameCut, type SongHit } from "@/lib/lyrics-search";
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
  fillGaps,
  flipBackground,
  holdCues,
  typedCues,
  type Keystroke,
  phraseCues,
  popAt,
  detectBeats,
  fallbackCues,
  lyricWords,
  normalizeCues,
  paintBratFrame,
  shiftCues,
  tappedCues,
  vocalCues,
  wavBytes,
  type BratAspect,
  type BratCue,
  type BratLength,
  type VocalAnalysis,
} from "@/lib/bratify";

/** Held at least this long (song seconds), a tap counts as "keep the word up until I let go". */
const HOLD_SECONDS = 0.2;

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
  const [byPhrase, setByPhrase] = useState(false);
  const [pump, setPump] = useState(true);
  const [flip, setFlip] = useState(false);
  const [flipPerPhrase, setFlipPerPhrase] = useState(false);
  const [typing, setTyping] = useState<{ keys: Keystroke[]; draft: string } | null>(null);
  const [typed, setTyped] = useState<Keystroke[]>([]);
  const [nudge, setNudge] = useState(0);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [aligning, setAligning] = useState(false);
  const [aiUsed, setAiUsed] = useState(false);
  const [aiNote, setAiNote] = useState("");
  const [tap, setTap] = useState<{
    words: string[];
    times: number[];
    ends: (number | undefined)[];
    down: boolean;
  } | null>(null);
  const [build, setBuild] = useState(true);
  const [stay, setStay] = useState(0);
  const [forever, setForever] = useState(false);
  const [slow, setSlow] = useState(true);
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

  // While tapping, the video shows the taps so far; a word still held stays up.
  const tapped = useMemo(() => {
    if (!tap) return null;
    const ends = [...tap.ends];
    if (tap.down) ends[tap.times.length - 1] = clip;
    return tappedCues(tap.words, tap.times, clip, ends);
  }, [tap, clip]);
  const timed = useMemo(() => shiftCues(tapped ?? cues, nudge), [tapped, cues, nudge]);
  const shown = useMemo(() => {
    const words = normalizeCues(timed, clip);
    const grouped = byPhrase ? phraseCues(words, clipLyrics, build) : words;
    const extra = typedCues(typing?.keys ?? typed, clip);
    const held = holdCues(
      grouped,
      forever ? Infinity : stay / 1000,
      clip,
      extra.map((cue) => cue.start),
    );
    return fillGaps(held, extra);
  }, [timed, clip, byPhrase, build, stay, forever, clipLyrics, typing?.keys, typed]);
  const segments = useMemo(
    () => cuesToPopSegments(shown, clip, flipPerPhrase),
    [shown, clip, flipPerPhrase],
  );
  const relative = Math.max(0, Math.min(clip, time - start));
  const activeCue = cueObjectAt(shown, relative);
  const frameColour = flip
    ? flipBackground(
        shown.filter(
          (cue) => cue.start <= relative && !(cue.joins && (flipPerPhrase || cue.still)),
        ).length - 1,
      )
    : background;
  // While typing, the box itself is what shows wherever no synced word is.
  const live = typing && (!activeCue || activeCue.still);
  const activeText = live ? typing.draft : (activeCue?.text ?? "");
  const activeFull = live ? undefined : activeCue?.full;
  // Eighths keep the preview repainting only while a word is actually hitting.
  const pop = pump && activeCue ? Math.round(popAt(activeCue, relative) * 8) / 8 : 0;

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
      full: activeFull,
      background: frameColour,
      width: canvas.width,
      height: canvas.height,
      blur,
      pop,
    });
  }, [activeText, activeFull, pop, frameColour, blur, size]);

  useEffect(() => {
    exportVersion.current += 1;
    setReady(null);
    setProgress(0);
    setError("");
  }, [source, lyrics, lrc, start, clip, aspect, background, blur, nudge, cues, byPhrase, build, stay, forever, pump, flip, flipPerPhrase, typed]);

  // Typed text belongs to one stretch of one song.
  useEffect(() => {
    setTyped([]);
    setTyping(null);
  }, [source, start, clip]);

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

  const stopTapping = () => {
    const element = audio.current;
    if (element) {
      element.pause();
      element.playbackRate = 1;
    }
    setTap(null);
  };

  /** Tapped times replace whatever was there, and no automatic pass may overwrite them. */
  const finishTapping = (words: string[], times: number[], ends: (number | undefined)[]) => {
    stopTapping();
    const next = tappedCues(words, times, clip, ends);
    if (!next.length) return;
    aiKey.current = aiKeyValue;
    aiCues.current = next;
    setCues(next);
    setAiUsed(false);
    setAiNote(`Timed by your taps: ${times.length} of ${words.length} words.`);
  };

  const startTyping = async () => {
    const element = audio.current;
    if (!element || !url) return;
    element.currentTime = start;
    element.playbackRate = slow ? 0.5 : 1;
    setTyping({ keys: [], draft: "" });
    await ensureGraph()?.ctx.resume();
    await element.play();
  };

  const typeText = (text: string) => {
    const element = audio.current;
    if (!typing || !element) return;
    const at = element.currentTime - start;
    // Only keys pressed while the clip plays are recorded; after a rewind they overwrite.
    const keys =
      element.paused || at < 0 || at >= clip
        ? typing.keys
        : [...typing.keys.filter((key) => key.at < at), { at, text }];
    setTyping({ keys, draft: text });
  };

  const finishTyping = (keep: boolean) => {
    const element = audio.current;
    if (element) {
      element.pause();
      element.playbackRate = 1;
    }
    if (keep && typing?.keys.length) setTyped(typing.keys);
    setTyping(null);
  };

  const startTapping = async () => {
    const element = audio.current;
    if (!element || !url) return;
    aiTicket.current += 1;
    aiAttempt.current = aiKeyValue;
    setAligning(false);
    setAiNote("");
    setSync("vocals");
    await ensureGraph()?.ctx.resume();
    element.currentTime = start;
    element.playbackRate = slow ? 0.5 : 1;
    setTap({ words: lyricWords(clipLyrics), times: [], ends: [], down: false });
    await element.play();
  };

  const tapWord = () => {
    const element = audio.current;
    if (!tap || !element) return;
    const at = element.currentTime - start;
    // Taps only count while the clip is playing, and two can't share a moment.
    if (element.paused || at < 0 || at >= clip || at <= (tap.times.at(-1) ?? -1) + 0.03) return;
    setTap({ ...tap, times: [...tap.times, at], down: true });
  };

  const releaseWord = () => {
    const element = audio.current;
    if (!tap?.down || !element) return;
    const at = Math.min(clip, element.currentTime - start);
    const last = tap.times.length - 1;
    const ends = [...tap.ends];
    if (at - tap.times[last]! >= HOLD_SECONDS) ends[last] = at;
    // Finish on the release, not the press, so the last word can be held too.
    if (tap.times.length === tap.words.length) finishTapping(tap.words, tap.times, ends);
    else setTap({ ...tap, ends, down: false });
  };

  // A new song, clip or lyrics makes half-finished taps meaningless.
  useEffect(() => {
    setTap(null);
    if (audio.current) audio.current.playbackRate = 1;
  }, [aiKeyValue]);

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
        // Only the model's own word times count; nothing is guessed and labelled "AI".
        const next = result.cues?.length ? normalizeCues(result.cues, clip) : [];
        const reference = lrcRef.current;
        if (next.length && reference && !agreesWithLrc(next, reference.cues, reference.lineStarts)) {
          setAiUsed(false);
          setAiNote("The AI's timing disagreed with your LRC, so the LRC timing stays.");
        } else if (next.length) {
          aiKey.current = key;
          aiCues.current = next;
          setCues(next);
          setAiUsed(true);
          setAiNote(`AI timed ${next.length} words from the singing.`);
        } else {
          setAiUsed(false);
          const why = result.problem
            ? `The AI service failed (${result.problem}).`
            : result.clock
              ? "What AI heard didn't match your lyrics."
              : result.ai
                ? "The AI service sent no word times."
                : result.heard
                  ? "AI found no sung words in this clip — move Start at to the verse."
                  : "AI timing isn't available right now.";
          setAiNote(mode === "manual" || result.heard ? `${why} Use “Tap to sync” for exact timing.` : "");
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
    [aiKeyValue, source, clipLyrics, clip, sung, clipVocals, clipBeats, clipAudio],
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

  /** Line times are used only when the found song is the same length as the loaded file. */
  const pickSong = (hit: SongHit) => {
    aiAttempt.current = "";
    if (hit.synced && sameCut(hit, duration)) {
      importLrc(hit.synced);
      return;
    }
    setLrc(null);
    setLrcNote("");
    setLyrics(hit.plain || hit.synced.replace(/^(\[[^\]]*\])+\s*/gm, ""));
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
    if (sync !== "vocals" || tap || !source || !clipLyrics.trim() || !decoded || !features) return;
    if (aiAttempt.current === aiKeyValue) return;
    const timer = setTimeout(() => void detect("auto"), 800);
    return () => clearTimeout(timer);
  }, [sync, tap, source, clipLyrics, decoded, features, aiKeyValue, detect]);

  const save = async () => {
    if (!source || !shown.length) return;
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
        paintBratFrame(ctx, {
          text: segment.text,
          full: segment.full,
          background: flip ? flipBackground(segment.index ?? 0) : background,
          width,
          height,
          blur,
          pop: pump ? (segment.pop ?? 0) : 0,
        });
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
          <Button
            variant="outline"
            onClick={() => void startTapping()}
            disabled={!source || !clipLyrics.trim() || !decoded || busy || Boolean(tap || typing)}
          >
            Tap to sync
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void startTyping()}
            disabled={!source || !decoded || busy || Boolean(tap || typing)}
          >
            Type live
          </Button>
          <label className="flex items-center gap-1 text-xs text-muted-foreground">
            <input
              type="checkbox"
              checked={slow}
              disabled={Boolean(tap || typing)}
              onChange={(event) => setSlow(event.target.checked)}
            />
            Half speed
          </label>
        </div>
        <SongSearch fileName={source?.name ?? ""} songSeconds={duration} onPick={pickSong} />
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
          className="relative mx-auto w-full"
          style={{ maxWidth: aspect === "vertical" ? 300 : aspect === "square" ? 420 : 640 }}
        >
          <canvas
            ref={preview}
            className="block w-full rounded-md border border-border"
            style={{ aspectRatio: `${size.width} / ${size.height}` }}
            role="img"
            aria-label="Brat lyric video preview"
          />
          {tap && (
            <>
              {/* The whole video is the tap pad, so the eyes never leave it. */}
              <Button
                autoFocus
                variant="ghost"
                className="absolute inset-0 h-full w-full touch-none items-end whitespace-normal p-2 hover:bg-transparent"
                aria-label={`Tap when you hear: ${tap.words[tap.times.length - (tap.down ? 1 : 0)] ?? ""}`}
                onPointerDown={(event) => {
                  // Capture, so letting go outside the button still ends the word.
                  event.currentTarget.setPointerCapture?.(event.pointerId);
                  tapWord();
                }}
                onPointerUp={releaseWord}
                onPointerCancel={releaseWord}
                onKeyUp={(event) => {
                  if (event.key !== " " && event.key !== "Enter") return;
                  event.preventDefault();
                  releaseWord();
                }}
                onKeyDown={(event) => {
                  if (event.key !== " " && event.key !== "Enter") return;
                  event.preventDefault();
                  if (!event.repeat) tapWord();
                }}
                // Screen readers only send a click; pointer and keys are handled above.
                onClick={(event) => {
                  if (event.detail === 0) {
                    // No release follows a click, so only the last word needs finishing here.
                    const element = audio.current;
                    if (!element || element.paused) return;
                    if (tap.times.length + 1 < tap.words.length) return tapWord();
                    finishTapping(tap.words, [...tap.times, element.currentTime - start], tap.ends);
                  }
                }}
              >
                <span className="pointer-events-none flex flex-col items-center rounded-lg bg-black/70 px-4 py-2 text-white">
                  <span className="text-xl font-bold">
                    {tap.words[tap.times.length - (tap.down ? 1 : 0)]}
                    {tap.down && <span className="sr-only"> (holding)</span>}
                  </span>
                  <span className="text-xs font-normal" aria-live="polite">
                    Tap or press Space, hold to keep it up. {tap.times.length} of {tap.words.length}{" "}
                    done.
                  </span>
                </span>
              </Button>
              <div className="absolute right-2 top-2 flex gap-1">
                <Button size="sm" onClick={() => finishTapping(tap.words, tap.times, tap.ends)}>
                  Done
                </Button>
                <Button size="sm" variant="secondary" onClick={stopTapping}>
                  Cancel
                </Button>
              </div>
            </>
          )}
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
        {typing && (
          <div className="space-y-2 rounded-lg border border-primary bg-primary/10 p-3">
            <Input
              autoFocus
              value={typing.draft}
              onChange={(event) => typeText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") typeText("");
              }}
              className="h-12 text-lg"
              aria-label="Type live onto the video"
              placeholder="Type while the song plays…"
              autoComplete="off"
              spellCheck={false}
            />
            <p className="text-xs text-muted-foreground">
              The video shows what is in the box, letter by letter. Press Enter to clear it. Synced
              words take over while they are on screen.
            </p>
            <div className="flex gap-2">
              <Button size="sm" onClick={() => finishTyping(true)}>
                Done
              </Button>
              <Button size="sm" variant="ghost" onClick={() => finishTyping(false)}>
                Cancel
              </Button>
            </div>
          </div>
        )}
        {!typing && typed.length > 0 && (
          <Button size="sm" variant="ghost" onClick={() => setTyped([])}>
            Remove typed text
          </Button>
        )}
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
          <h3 className="mb-2 text-sm font-bold">Style</h3>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Words per frame">
            {[false, true].map((value) => (
              <button
                key={String(value)}
                type="button"
                onClick={() => setByPhrase(value)}
                aria-pressed={byPhrase === value}
                className={`rounded-md border px-4 py-2 text-sm ${byPhrase === value ? "border-primary bg-primary/15 text-primary" : "border-border"}`}
              >
                {value ? "Phrase by phrase" : "Word by word"}
              </button>
            ))}
          </div>
          {byPhrase && (
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <input type="checkbox" checked={build} onChange={(e) => setBuild(e.target.checked)} />
              Build the phrase up word by word
            </label>
          )}
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" checked={forever} onChange={(e) => setForever(e.target.checked)} />
            Keep words up until the next one
          </label>
          {!forever && (
            <Slider label="Stay after sung" value={stay} set={setStay} min={0} max={3000} unit="ms" />
          )}
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" checked={pump} onChange={(e) => setPump(e.target.checked)} />
            Pump the text on each change
          </label>
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" checked={flip} onChange={(e) => setFlip(e.target.checked)} />
            Flip white and black on each change
          </label>
          {flip && byPhrase && build && (
            <div className="mb-2 flex flex-wrap gap-2" role="group" aria-label="When colours flip">
              {[false, true].map((value) => (
                <button
                  key={String(value)}
                  type="button"
                  onClick={() => setFlipPerPhrase(value)}
                  aria-pressed={flipPerPhrase === value}
                  className={`rounded-md border px-4 py-2 text-sm ${flipPerPhrase === value ? "border-primary bg-primary/15 text-primary" : "border-border"}`}
                >
                  {value ? "Flip on each new phrase" : "Flip on each new word"}
                </button>
              ))}
            </div>
          )}
          {flip && (
            <p className="text-xs text-muted-foreground">
              This replaces the background colour and flashes fast. Skip it if flashing bothers you
              or your viewers.
            </p>
          )}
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
            disabled={!source || !shown.length || busy || analyzing || Boolean(tap || typing)}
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
