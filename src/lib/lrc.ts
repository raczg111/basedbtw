import { lyricWords, type BratCue } from "./bratify";
import { syllables, type VocalFeatures } from "./bratify-align";

/** One timed line of an LRC file. `words` is present for enhanced LRC (`<mm:ss.xx>word`). */
export type LrcLine = { time: number; end: number; /** The end comes from an empty stamped line, so the singing really stops there. */ closed?: boolean; text: string; words?: { time: number; text: string }[] };
export type Lrc = { lines: LrcLine[]; title?: string; artist?: string; length?: number };

const STAMP = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
const WORD_STAMP = /<(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?>/g;
const META = /^\[([a-z]{2,6}):([^\]]*)\]\s*$/i;

function seconds(minutes: string, secs: string, fraction?: string) {
  // ".5" is half a second, ".50" is centiseconds and ".500" milliseconds: all the same value.
  return Number(minutes) * 60 + Number(secs) + (fraction ? Number(`0.${fraction}`) : 0);
}

/** True when the text carries at least two timestamped lyric lines. */
export function looksLikeLrc(text: string) {
  let found = 0;
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]\s*\S/.test(line) && ++found >= 2) return true;
  }
  return false;
}

/**
 * Parses LRC (and enhanced LRC). Lines with several timestamps are repeated at each one, `[offset:]`
 * is applied, and an empty timestamped line counts as the end of the previous lyric (an instrumental gap).
 */
export function parseLrc(source: string): Lrc | null {
  let offset = 0;
  let title: string | undefined;
  let artist: string | undefined;
  let length: number | undefined;
  const entries: { time: number; text: string; words?: { time: number; text: string }[] }[] = [];

  for (const raw of source.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const meta = META.exec(line);
    if (meta && !/^\[\d/.test(line)) {
      const key = (meta[1] ?? "").toLowerCase();
      const value = (meta[2] ?? "").trim();
      if (key === "offset") offset = Number(value) / 1000 || 0;
      else if (key === "ti") title = value;
      else if (key === "ar") artist = value;
      else if (key === "length") {
        const m = /^(\d+):(\d{2})/.exec(value);
        if (m) length = Number(m[1]) * 60 + Number(m[2]);
      }
      continue;
    }
    const stamps: number[] = [];
    let rest = line;
    for (;;) {
      STAMP.lastIndex = 0;
      const match = STAMP.exec(rest);
      if (!match || match.index !== 0) break;
      stamps.push(seconds(match[1] ?? "0", match[2] ?? "0", match[3]));
      rest = rest.slice(match[0].length);
    }
    if (!stamps.length) continue;

    // Enhanced LRC: <mm:ss.xx>word word <mm:ss.xx>next
    const words: { time: number; text: string }[] = [];
    WORD_STAMP.lastIndex = 0;
    const marks = [...rest.matchAll(WORD_STAMP)];
    let text = rest.trim();
    if (marks.length) {
      marks.forEach((mark, i) => {
        const from = (mark.index ?? 0) + mark[0].length;
        const to = marks[i + 1]?.index ?? rest.length;
        const piece = rest.slice(from, to).trim();
        const time = seconds(mark[1] ?? "0", mark[2] ?? "0", mark[3]);
        for (const word of lyricWords(piece)) words.push({ time, text: word });
      });
      text = rest.replace(WORD_STAMP, " ").replace(/\s+/g, " ").trim();
    }
    for (const stamp of stamps) {
      const shift = (t: number) => Math.max(0, t - offset);
      entries.push({
        time: shift(stamp),
        text,
        ...(words.length ? { words: words.map((w) => ({ time: shift(w.time), text: w.text })) } : {}),
      });
    }
  }

  entries.sort((a, b) => a.time - b.time);
  const lines: LrcLine[] = [];
  entries.forEach((entry, i) => {
    if (!entry.text) return;
    const next = entries.slice(i + 1).find((e) => e.time > entry.time);
    lines.push({
      time: entry.time,
      end: next ? next.time : entry.time + 8,
      ...(next && !next.text ? { closed: true } : {}),
      text: entry.text,
      ...(entry.words ? { words: entry.words } : {}),
    });
  });
  if (lines.length < 2) return null;
  return { lines, ...(title ? { title } : {}), ...(artist ? { artist } : {}), ...(length ? { length } : {}) };
}

/** The lyrics without timestamps, one lyric line per row. */
export const lrcLyrics = (lrc: Lrc) => lrc.lines.map((line) => line.text).join("\n");

export type LrcWindow = {
  /** Lyrics of the lines inside the clip, one per row. */
  lyrics: string;
  /** Timing guess for every sung word, in seconds from the clip start. */
  cues: BratCue[];
  /** True for the words that open a lyric line. */
  lineStarts: boolean[];
  /** Index range of the lines used (inclusive start, exclusive end). */
  from: number;
  to: number;
  /** Word-level times came straight from the file. */
  enhanced: boolean;
  /** The lines in the clip, in clip seconds: where each starts, where the next begins, and its words. */
  lines: { time: number; next: number; closed: boolean; words: string[]; wordTimes?: number[] }[];
};

const SECONDS_PER_SYLLABLE = 0.3;

/**
 * The lines that fall in the clip, turned into one cue per word. Plain LRC only knows where a line
 * starts, so its words are spread over the time the line is sung; the audio analysis then snaps them.
 */
export function lrcWindow(lrc: Lrc, start: number, length: number): LrcWindow {
  const cues: BratCue[] = [];
  const lineStarts: boolean[] = [];
  const rows: string[] = [];
  const groups: LrcWindow["lines"] = [];
  let from = -1;
  let to = -1;
  let enhanced = false;
  lrc.lines.forEach((line, index) => {
    if (line.end <= start - 0.05 || line.time >= start + length) return;
    const words = lyricWords(line.text);
    if (!words.length) return;
    const weights = words.map(syllables);
    const total = weights.reduce((a, b) => a + b, 0);
    const room = Math.max(0.2, line.end - line.time - 0.05);
    const sung = Math.min(room, Math.max(0.6, SECONDS_PER_SYLLABLE * total + 0.3));
    const direct = line.words && line.words.length === words.length ? line.words : undefined;
    if (direct) enhanced = true;
    let before = 0;
    const placed: BratCue[] = words.map((word, i) => {
      const at = direct ? (direct[i]?.time ?? line.time) : line.time + (sung * before) / total;
      before += weights[i] ?? 1;
      return { text: word, start: at - start, end: at - start };
    });
    placed.forEach((cue, i) => {
      cue.end = placed[i + 1]?.start ?? line.time + sung - start;
    });
    // A line that began before the clip keeps only the words that are inside it.
    const inside = placed.filter((cue) => cue.start >= -0.05);
    if (!inside.length) return;
    inside.forEach((cue, i) => {
      cues.push({ ...cue, start: Math.max(0, cue.start) });
      lineStarts.push(i === 0 && inside.length === placed.length);
    });
    rows.push(inside.map((cue) => cue.text).join(" "));
    groups.push({
      time: Math.max(0, line.time - start),
      next: Math.min(length, line.end - start),
      closed: Boolean(line.closed),
      words: inside.map((cue) => cue.text),
      ...(direct ? { wordTimes: inside.map((cue) => cue.start) } : {}),
    });
    if (from < 0) from = index;
    to = index + 1;
  });
  return { lyrics: rows.join("\n"), cues, lineStarts, from: Math.max(0, from), to: Math.max(0, to), enhanced, lines: groups };
}

export type LrcPrior = { cues: BratCue[]; lineStarts: boolean[]; /** Constant error found in the file, in seconds (positive: the file runs late). */ bias: number };

/**
 * Turns the clip's lines into word guesses using the audio itself. The LRC says where each line starts
 * (give or take a constant error); the song says where phrases really begin and where singing stops.
 */
export function lrcPriorFromAudio(window: LrcWindow, features: VocalFeatures, length: number): LrcPrior {
  const anchors = features.onsets.filter((o) => o.rest >= 0.25);
  const times = window.lines.map((line) => line.time);

  // A constant offset is the usual flaw of a hand-timed LRC: pick the shift that lands line starts on phrase starts.
  const fit = (shift: number) => {
    let score = 0;
    for (const t of times) {
      let best = 0;
      for (const a of anchors) {
        const d = (a.time - (t - shift)) / 0.12;
        if (Math.abs(d) < 4) best = Math.max(best, Math.min(1, a.rest / 0.6) * Math.exp(-0.5 * d * d));
      }
      score += best;
    }
    return score;
  };
  let bias = 0;
  if (anchors.length && times.length >= 2) {
    const base = fit(0);
    let top = base;
    for (let shift = -1.5; shift <= 1.5; shift += 0.02) {
      const score = fit(shift) - 0.02 * Math.abs(shift);
      if (score > top + 0.15) {
        top = score;
        bias = shift;
      }
    }
    if (top < base * 1.25 + 0.2) bias = 0;
  }

  const cues: BratCue[] = [];
  const lineStarts: boolean[] = [];
  window.lines.forEach((line, index) => {
    const nominal = line.time - bias;
    const limit = (line.closed ? line.next : (window.lines[index + 1]?.time ?? line.next)) - bias;
    let start = nominal;
    const opener = anchors.find((a) => Math.abs(a.time - nominal) <= 0.3);
    if (opener) start = opener.time;
    // Singing ends where the last voiced run before the next line ends.
    let end: number;
    const last = [...features.voiced].reverse().find((run) => run.start < limit - 0.1 && run.end > start + 0.2);
    // Singing tails fade below the detector first; a word is rarely shorter than a breath.
    end = last ? Math.min(limit - 0.05, last.end + 0.3) : Math.min(limit - 0.12, start + 0.6 + 0.4 * line.words.length);
    end = Math.max(end, start + 0.3);
    // Sung rhythm follows the beat more than the syllable count, so syllables only half-count.
    const weights = line.words.map((w) => 0.5 + 0.5 * syllables(w));
    const total = weights.reduce((a, b) => a + b, 0) || 1;
    let before = 0;
    line.words.forEach((word, i) => {
      const at = line.wordTimes ? (line.wordTimes[i] ?? start) - bias : start + ((end - start) * before) / total;
      before += weights[i] ?? 1;
      cues.push({ text: word, start: Math.max(0, Math.min(length - 0.05, at)), end: Math.max(0, Math.min(length, end)) });
      lineStarts.push(i === 0);
    });
  });
  return { cues, lineStarts, bias };
}

/**
 * Do `cues` (e.g. from the AI) put the lyric lines about where the LRC does? Used so a model that
 * heard the wrong part of the song can never override a file a person made by hand.
 */
export function agreesWithLrc(cues: BratCue[], reference: BratCue[], lineStarts: boolean[], tolerance = 1.5) {
  const gaps: number[] = [];
  let cursor = 0;
  for (const cue of cues) {
    let k = cursor;
    while (k < reference.length && reference[k]?.text !== cue.text) k++;
    if (k >= reference.length) continue;
    if (lineStarts[k]) gaps.push(Math.abs(cue.start - (reference[k]?.start ?? 0)));
    cursor = k + 1;
  }
  if (gaps.length < 2) return true;
  gaps.sort((a, b) => a - b);
  return (gaps[Math.floor(gaps.length / 2)] ?? 0) <= tolerance;
}
