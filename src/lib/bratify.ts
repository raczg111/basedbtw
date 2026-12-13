export const BRAT_MAX_SECONDS = 30;
export const BRAT_LENGTHS = [15, 30] as const;
export type BratLength = (typeof BRAT_LENGTHS)[number];

/** `mid` is the loudest part of the word (the vowel), between `start` and `end`. */
/** `full` is the whole phrase while it is still building up, so the layout doesn't jump. */
export type BratCue = {
  text: string;
  start: number;
  end: number;
  mid?: number;
  full?: string;
  /** Adds to the phrase already on screen instead of starting a new one. */
  joins?: boolean;
  /** Typed live: never pumps, and only a fresh text changes the colour. */
  still?: boolean;
};
/** `pop` (0..1) is how hard the word is hitting in this frame: 1 on the attack, a lighter accent on the middle. */
/** `index` counts the words or phrases shown so far (-1 before the first), so colours can alternate. */
export type BratSegment = {
  text: string;
  duration: number;
  pop?: number;
  index?: number;
  full?: string;
};

const PHRASE_WORDS = 6;
const PHRASE_PAUSE = 2;

/**
 * Group word cues into phrases: a lyric line, cut early at a long pause or after six words. With
 * `build`, each word adds to the phrase on screen; `full` keeps every word in its final place.
 */
export function phraseCues(words: BratCue[], lyrics: string, build = false): BratCue[] {
  const typed = lyrics.split("\n").flatMap((line) => {
    const parts = lyricWords(line);
    return parts.map((text, i) => ({ text, lineEnd: i === parts.length - 1 }));
  });
  const groups: BratCue[][] = [];
  let next = 0,
    closed = true;
  for (const cue of words) {
    const group = groups.at(-1);
    const last = group?.at(-1);
    if (!group || !last || closed || group.length >= PHRASE_WORDS || cue.start - last.end >= PHRASE_PAUSE)
      groups.push([cue]);
    else group.push(cue);
    // Look only a few words ahead, so one word the timing skipped doesn't lose the line breaks.
    const found = typed.findIndex((w, i) => i >= next && i < next + 4 && w.text === cue.text);
    closed = typed[found]?.lineEnd ?? false;
    if (found >= 0) next = found + 1;
  }
  return groups.flatMap((group) => {
    const texts = group.map((c) => c.text);
    const full = texts.join(" ");
    if (!build) return [{ text: full, start: group[0]!.start, end: group.at(-1)!.end }];
    return group.map((c, i) => ({
      ...c,
      text: texts.slice(0, i + 1).join(" "),
      full,
      joins: i > 0,
      end: group[i + 1]?.start ?? c.end,
    }));
  });
}

/** What was in the box, `at` seconds into the clip. */
export type Keystroke = { at: number; text: string };

/** Every state of the text box becomes a cue that lasts until the next keystroke. */
export function typedCues(keys: Keystroke[], length: number): BratCue[] {
  const steps: Keystroke[] = [];
  for (const key of keys) {
    const last = steps.at(-1);
    // Keys closer together than a video frame or two show as one change.
    if (last && key.at - last.at < 0.05) last.text = key.text;
    else steps.push({ ...key });
  }
  return steps.flatMap((step, i) => {
    const text = step.text.trim();
    const end = steps[i + 1]?.at ?? length;
    if (!text || end <= step.at) return [];
    return [{ text, start: step.at, end, still: true, joins: Boolean(steps[i - 1]?.text.trim()) }];
  });
}

/** Add `extra` cues only where `cues` leaves the screen empty. */
export function fillGaps(cues: BratCue[], extra: BratCue[]): BratCue[] {
  const out = [...cues];
  for (const e of extra) {
    let from = e.start;
    for (const c of cues) {
      if (c.end <= from || c.start >= e.end) continue;
      if (c.start > from) out.push({ ...e, start: from, end: c.start });
      from = c.end;
    }
    if (from < e.end) out.push({ ...e, start: from, joins: e.joins === true && from === e.start });
  }
  return out.sort((a, b) => a.start - b.start);
}

/** Keep each cue up for `seconds` after it ends (Infinity: until the next one), never over the next. */
export function holdCues(
  cues: BratCue[],
  seconds: number,
  length: number,
  /** Times something else takes the screen, which also end a lingering word. */
  stops: number[] = [],
): BratCue[] {
  if (!seconds) return cues;
  return cues.map((c, i) => {
    const stop = Math.min(cues[i + 1]?.start ?? length, ...stops.filter((t) => t >= c.end));
    return { ...c, end: Math.min(stop, c.end + seconds) };
  });
}

/** Black on white, then white on black, and so on with every word or phrase. */
export const flipBackground = (index: number) => (index > 0 && index % 2 ? "#000000" : "#FFFFFF");

export const clipLength = (duration: number) => Math.min(BRAT_MAX_SECONDS, Math.max(0, duration));
export const clipStartMax = (duration: number, length: number) => Math.max(0, duration - length);

/** Energy-based onset detection: returns beat times (seconds) inside [0, length). */
export function detectBeats(samples: Float32Array, sampleRate: number, minGap = 0.18) {
  const hop = 512,
    win = 1024,
    energies: number[] = [];
  for (let i = 0; i + win <= samples.length; i += hop) {
    let e = 0;
    for (let j = i; j < i + win; j++) {
      const v = samples[j] ?? 0;
      e += v * v;
    }
    energies.push(e / win);
  }
  const beats: number[] = [];
  const span = 43;
  for (let i = 1; i < energies.length - 1; i++) {
    let sum = 0,
      n = 0;
    for (let k = Math.max(0, i - span); k < Math.min(energies.length, i + span); k++) {
      sum += energies[k] ?? 0;
      n++;
    }
    const avg = sum / n,
      t = (i * hop) / sampleRate,
      e = energies[i] ?? 0,
      last = beats[beats.length - 1];
    if (
      e > avg * 1.35 &&
      e >= (energies[i - 1] ?? 0) &&
      e >= (energies[i + 1] ?? 0) &&
      e > 1e-5 &&
      (last === undefined || t - last >= minGap)
    )
      beats.push(Number(t.toFixed(3)));
  }
  return beats;
}

export function lyricWords(lyrics: string) {
  return lyrics
    .toLowerCase()
    .split(/\s+/)
    .map((w) => w.trim())
    .filter(Boolean);
}

/**
 * Cues from the user's own taps: each word starts when it was tapped. A held tap ends at its
 * release (`ends`); otherwise the word stays until the next one, or for a moment when that is far
 * off. Untapped words are left out.
 */
export function tappedCues(
  words: string[],
  times: number[],
  length: number,
  ends: (number | undefined)[] = [],
): BratCue[] {
  return normalizeCues(
    times.map((start, i) => ({
      text: words[i] ?? "",
      start,
      end: Math.min(times[i + 1] ?? length, ends[i] ?? start + 1.2),
    })),
    length,
  );
}

/** Clamp, sort and de-overlap cues so they fit the clip. */
export function normalizeCues(cues: BratCue[], length: number): BratCue[] {
  const sorted = cues
    .map((c) => ({
      text: c.text.toLowerCase().trim(),
      start: Math.max(0, Math.min(length, c.start)),
      end: Math.max(0, Math.min(length, c.end)),
      ...(typeof c.mid === "number" ? { mid: Math.max(0, Math.min(length, c.mid)) } : {}),
      ...(c.full ? { full: c.full } : {}),
      ...(c.joins ? { joins: true } : {}),
      ...(c.still ? { still: true } : {}),
    }))
    .filter((c) => c.text && c.end > c.start)
    .sort((a, b) => a.start - b.start);
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i],
      b = sorted[i + 1];
    if (a && b) a.end = Math.min(a.end, b.start);
  }
  for (const c of sorted)
    if (c.mid !== undefined) c.mid = Math.max(c.start, Math.min(c.end, c.mid));
  return sorted.filter((c) => c.end - c.start >= 0.05);
}

/**
 * Snap each AI cue to the nearest vocal-band onset.
 * AI gets word order right; local audio analysis gets exact onset timing.
 * @param cues - AI cues (one word each, in order)
 * @param onsets - Browser's vocal-band onsets (seconds from clip start)
 * @param length - Clip length
 * @param maxSnap - Maximum distance to snap (seconds). Default 0.12.
 */
export function refineCuesWithOnsets(
  cues: BratCue[],
  onsets: number[],
  length: number,
  maxSnap = 0.12,
): BratCue[] {
  if (!cues.length || !onsets.length) return cues;
  const refined: BratCue[] = [];
  let onsetIdx = 0;
  for (let i = 0; i < cues.length; i++) {
    const cue = cues[i];
    if (!cue) continue;
    const idealStart = cue.start;
    // Find the closest onset to this word's start
    let bestIdx = onsetIdx;
    let bestDist = Infinity;
    for (let k = onsetIdx; k < onsets.length; k++) {
      const onset = onsets[k];
      if (onset === undefined) continue;
      const dist = Math.abs(onset - idealStart);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = k;
      } else if (onset > idealStart + maxSnap) {
        break; // onsets are sorted; further ones will be even farther
      }
    }
    const bestOnset = onsets[bestIdx];
    const snappedStart = bestDist <= maxSnap && bestOnset !== undefined ? bestOnset : idealStart;
    const nextCue = cues[i + 1];
    const nextIdeal = nextCue ? nextCue.start : length;
    // End is the next word's snapped start (or clip end for last word)
    // We'll compute ends in a second pass
    refined.push({ text: cue.text, start: snappedStart, end: nextIdeal });
    onsetIdx = Math.min(bestIdx + 1, onsets.length - 1);
  }
  // Second pass: fix ends to be next word's start, clamp to clip
  for (let i = 0; i < refined.length; i++) {
    const current = refined[i];
    if (!current) continue;
    const next = refined[i + 1];
    const nextStart = next ? next.start : length;
    current.end = Math.min(nextStart, length);
  }
  return normalizeCues(refined, length);
}

/** Fallback when AI is unavailable: one or two words per beat, evenly spaced when the song has no clear beat. */
export function fallbackCues(lyrics: string, beats: number[], length: number): BratCue[] {
  const words = lyricWords(lyrics);
  if (!words.length || length <= 0) return [];
  const per = beats.length ? Math.max(1, Math.ceil(words.length / beats.length)) : 2;
  const slots = Math.max(1, Math.ceil(words.length / per));
  const starts = beats.length
    ? [...beats]
    : Array.from({ length: slots }, (_, i) => (i * length) / slots);
  const cues: BratCue[] = [];
  for (let i = 0, b = 0; i < words.length && b < starts.length; i += per, b++) {
    cues.push({
      text: words.slice(i, i + per).join(" "),
      start: starts[b] ?? 0,
      end: starts[b + 1] ?? length,
    });
  }
  return normalizeCues(cues, length);
}

/** AI listener audio: mono PCM at 16 kHz keeps a 30 s clip near 1 MB when base64 encoded. */
export const BRAT_AI_RATE = 16000;

/** Cut a clip from the decoded channels, average them to mono and downsample for the AI listener. */
export function clipMono(
  channels: Float32Array[],
  rate: number,
  start: number,
  length: number,
  targetRate = BRAT_AI_RATE,
): Float32Array {
  if (!channels.length || rate <= 0 || targetRate <= 0 || length <= 0) return new Float32Array();
  const from = Math.max(0, Math.floor(start * rate));
  const to = Math.min(
    channels.reduce((end, channel) => Math.min(end, channel.length), Infinity),
    Math.floor((start + length) * rate),
  );
  if (!isFinite(to) || to <= from) return new Float32Array();
  const step = rate / targetRate;
  const count = Math.max(1, Math.floor((to - from) / step));
  const out = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const begin = from + Math.floor(i * step);
    const end = Math.min(to, Math.max(begin + 1, from + Math.floor((i + 1) * step)));
    let sum = 0;
    for (let j = begin; j < end; j++) {
      let mixed = 0;
      for (const channel of channels) mixed += channel[j] ?? 0;
      sum += mixed / channels.length;
    }
    out[i] = sum / (end - begin);
  }
  return out;
}

/** 16-bit mono WAV, encoded in the browser so the AI listener never waits for the FFmpeg wasm download. */
export function wavBytes(samples: Float32Array, rate: number): Uint8Array {
  const dataLength = samples.length * 2;
  const bytes = new Uint8Array(44 + dataLength);
  const view = new DataView(bytes.buffer);
  const ascii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  ascii(0, "RIFF");
  view.setUint32(4, 36 + dataLength, true);
  ascii(8, "WAVE");
  ascii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, Math.round(rate), true);
  view.setUint32(28, Math.round(rate) * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  ascii(36, "data");
  view.setUint32(40, dataLength, true);
  for (let i = 0; i < samples.length; i++) {
    const value = Math.max(-1, Math.min(1, samples[i] ?? 0));
    view.setInt16(44 + i * 2, Math.round(value * 32767), true);
  }
  return bytes;
}

/** Chunked so a one megabyte clip doesn't blow the argument limit of String.fromCharCode. */
export function base64Bytes(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk)
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(binary);
}

/** Read the cues the AI listener returns, tolerating code fences and extra prose.
 * Now expects start, middle, end for each word. Validates middle is between start and end. */
export function parseAiCues(text: string, length: number): BratCue[] | null {
  const from = text.indexOf("{");
  const to = text.lastIndexOf("}");
  if (from < 0 || to <= from) return null;
  try {
    const parsed = JSON.parse(text.slice(from, to + 1)) as { cues?: unknown };
    if (!Array.isArray(parsed.cues)) return null;
    const cues: BratCue[] = [];
    for (const item of parsed.cues) {
      if (!item || typeof item !== "object") continue;
      const {
        text: cueText,
        start,
        middle,
        end,
      } = item as {
        text?: unknown;
        start?: unknown;
        middle?: unknown;
        end?: unknown;
      };
      if (
        typeof cueText !== "string" ||
        typeof start !== "number" ||
        typeof middle !== "number" ||
        typeof end !== "number"
      )
        continue;
      // Validate: start < middle < end
      if (!(start < middle && middle < end)) continue;
      cues.push({ text: cueText, start, end });
    }
    return normalizeCues(cues, length);
  } catch {
    return null;
  }
}

/** Same parse, but an empty list when the model's reply can't be read. */
export function readAiCues(text: string, length: number): BratCue[] {
  return parseAiCues(text, length) ?? [];
}

export type VocalPhrase = { start: number; end: number; energy: number };
export type VocalAnalysis = { phrases: VocalPhrase[]; onsets: number[] };

/** One-pole high-pass then low-pass, keeping roughly 180–3600 Hz where sung words live. */
function vocalBandSamples(samples: Float32Array, sampleRate: number) {
  const highPass = Math.exp((-2 * Math.PI * 180) / sampleRate);
  const lowPass = Math.exp((-2 * Math.PI * 3600) / sampleRate);
  const out = new Float32Array(samples.length);
  let previousIn = 0;
  let previousHigh = 0;
  let previousLow = 0;
  for (let i = 0; i < samples.length; i++) {
    const value = samples[i] ?? 0;
    previousHigh = highPass * (previousHigh + value - previousIn);
    previousIn = value;
    previousLow = (1 - lowPass) * previousHigh + lowPass * previousLow;
    out[i] = previousLow;
  }
  return out;
}

const percentile = (values: number[], share: number) => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.round((sorted.length - 1) * share)));
  return sorted[index] ?? 0;
};

const rounded = (value: number) => Number(value.toFixed(3));

/**
 * Finds where words are actually sung: vocal-band energy rises and falls at each sung phrase,
 * and small energy jumps inside a phrase are the word/syllable attacks. Instrumental kicks and
 * bass sit below the band, so they no longer drag the flashes onto the drum grid.
 */
export function analyzeVocals(samples: Float32Array, sampleRate: number): VocalAnalysis {
  const empty = { phrases: [], onsets: [] };
  if (!samples.length || sampleRate <= 0) return empty;
  const band = vocalBandSamples(samples, sampleRate);
  const hop = 256;
  const window = 512;
  const frameSeconds = hop / sampleRate;
  const envelope: number[] = [];
  for (let i = 0; i + window <= band.length; i += hop) {
    let sum = 0;
    for (let j = i; j < i + window; j++) {
      const value = band[j] ?? 0;
      sum += value * value;
    }
    envelope.push(Math.sqrt(sum / window));
  }
  if (envelope.length < 4) return empty;

  const smoothed = envelope.map((_, i) => {
    let sum = 0;
    let count = 0;
    for (let k = Math.max(0, i - 2); k <= Math.min(envelope.length - 1, i + 2); k++) {
      sum += envelope[k] ?? 0;
      count++;
    }
    return sum / count;
  });

  const noise = percentile(smoothed, 0.35);
  const loud = smoothed.reduce((best, value) => Math.max(best, value), 0);
  if (loud <= 1e-6) return empty;
  const gate = Math.max(noise * 1.8, loud * 0.15);
  const time = (frame: number) => (frame * hop) / sampleRate;

  const mergeGap = Math.ceil(0.18 / frameSeconds);
  const raw: VocalPhrase[] = [];
  let active = -1;
  let quiet = 0;
  let peak = 0;
  for (let i = 0; i < smoothed.length; i++) {
    const energy = smoothed[i] ?? 0;
    if (active < 0) {
      if (energy > gate) {
        active = i;
        peak = energy;
        quiet = 0;
      }
      continue;
    }
    peak = Math.max(peak, energy);
    if (energy < gate * 0.62) {
      quiet++;
      if (quiet >= mergeGap) {
        raw.push({ start: time(active), end: time(i - quiet + 1), energy: peak });
        active = -1;
        peak = 0;
        quiet = 0;
      }
    } else {
      quiet = 0;
    }
  }
  if (active >= 0) raw.push({ start: time(active), end: time(smoothed.length), energy: peak });

  const phrases: VocalPhrase[] = [];
  for (const phrase of raw) {
    const last = phrases[phrases.length - 1];
    if (last && (phrase.start - last.end < 0.14 || phrase.end - phrase.start < 0.08)) {
      last.end = Math.max(last.end, phrase.end);
      last.energy = Math.max(last.energy, phrase.energy);
      continue;
    }
    phrases.push({ ...phrase });
  }
  const sung = phrases.filter((phrase) => phrase.end - phrase.start >= 0.12);

  const flux = envelope.map((value, i) => Math.max(0, value - (envelope[i - 1] ?? 0)));
  const span = Math.max(1, Math.ceil(0.3 / frameSeconds));
  const strongest = Math.max((loud - noise) * 0.1, 1e-6);
  const onsets: number[] = [];
  let last = -Infinity;
  for (let i = 1; i < flux.length - 1; i++) {
    const value = flux[i] ?? 0;
    if (value < strongest) continue;
    let local = 0;
    let count = 0;
    for (let k = Math.max(0, i - span); k <= Math.min(flux.length - 1, i + span); k++) {
      local += flux[k] ?? 0;
      count++;
    }
    const now = time(i);
    const isPeak =
      value >= (flux[i - 1] ?? 0) && value >= (flux[i + 1] ?? 0) && value > (local / count) * 1.4;
    const inside = sung.some((phrase) => now >= phrase.start - 0.06 && now <= phrase.end);
    if (isPeak && inside && now - last >= 0.09) {
      onsets.push(rounded(now));
      last = now;
    }
  }

  return {
    phrases: sung.map((p) => ({ ...p, start: rounded(p.start), end: rounded(p.end) })),
    onsets,
  };
}

/** Re-base an analysis onto a clip window starting at `start`. */
export function clipAnalysis(
  analysis: VocalAnalysis,
  start: number,
  length: number,
): VocalAnalysis {
  const phrases = analysis.phrases
    .map((phrase) => ({
      start: Math.max(0, phrase.start - start),
      end: Math.min(length, phrase.end - start),
      energy: phrase.energy,
    }))
    .filter((phrase) => phrase.end - phrase.start >= 0.08)
    .sort((a, b) => a.start - b.start);
  const onsets = analysis.onsets
    .filter((time) => time >= start && time < start + length)
    .map((time) => rounded(time - start));
  return { phrases, onsets };
}

/** Share the words across the sung phrases by phrase length, then drop each word on a sung attack. */
export function vocalCues(lyrics: string, analysis: VocalAnalysis, length: number): BratCue[] {
  const words = lyricWords(lyrics);
  if (!words.length || length <= 0) return [];
  const phrases = analysis.phrases
    .filter((phrase) => phrase.end > 0.01 && phrase.start < length - 0.01)
    .sort((a, b) => a.start - b.start);
  if (!phrases.length) return fallbackCues(lyrics, analysis.onsets, length);

  const spans = phrases.map((phrase) => Math.max(0.05, phrase.end - phrase.start));
  const total = spans.reduce((sum, span) => sum + span, 0);
  const counts = spans.map((span) => Math.floor((words.length * span) / total));
  let left = words.length - counts.reduce((sum, count) => sum + count, 0);
  const longest = spans.map((span, index) => ({ span, index })).sort((a, b) => b.span - a.span);
  for (let i = 0; left > 0 && longest.length; i++, left--) {
    const slot = longest[i % longest.length];
    if (slot) counts[slot.index] = (counts[slot.index] ?? 0) + 1;
  }

  const cues: BratCue[] = [];
  let cursor = 0;
  phrases.forEach((phrase, index) => {
    const count = counts[index] ?? 0;
    if (count <= 0) return;
    const chunk = words.slice(cursor, cursor + count);
    cursor += count;
    const start = Math.max(0, phrase.start);
    const end = Math.min(length, phrase.end);
    const inside = analysis.onsets.filter((time) => time >= start - 0.04 && time <= end);
    const starts: number[] = [];
    for (let i = 0; i < count; i++) {
      if (inside.length >= count) {
        const pick = count === 1 ? 0 : Math.round((i * (inside.length - 1)) / (count - 1));
        starts.push(inside[pick] ?? start);
      } else {
        starts.push(start + ((end - start) * i) / count);
      }
    }
    // Keep every word inside the phrase with a visible slot, even when attacks bunch up.
    const slot = (end - start) / Math.max(1, count);
    const gap = Math.min(0.09, Math.max(0.055, slot * 0.45), slot);
    let previous = start - gap;
    for (let i = 0; i < count; i++) {
      const latest = end - (count - i) * 0.06;
      const at = Math.min(Math.max(starts[i] ?? start, previous + gap), latest);
      const next = i + 1 < count ? (starts[i + 1] ?? end) : end;
      cues.push({
        text: chunk[i] ?? "",
        start: Math.max(start, at),
        end: Math.max(Math.max(start, at) + 0.06, Math.min(end, next)),
      });
      previous = Math.max(start, at);
    }
  });
  return normalizeCues(cues, length);
}

/** Turn cues into back-to-back frames covering the whole clip; gaps show only the background. */
export function cuesToSegments(cues: BratCue[], length: number): BratSegment[] {
  const out: BratSegment[] = [];
  let t = 0;
  for (const c of normalizeCues(cues, length)) {
    if (c.start > t + 0.01) out.push({ text: "", duration: c.start - t });
    out.push({ text: c.text, duration: c.end - c.start });
    t = c.end;
  }
  if (length > t + 0.01) out.push({ text: "", duration: length - t });
  return out;
}

const ATTACK = 0.08; // how long the hit at the start of a word lasts
const ACCENT = 0.1; // how long the lighter accent on the middle of a long word lasts

/** How hard a word hits at `age` seconds after it started: a sharp attack that dies away, and a softer pulse on the middle. */
export function popAt(cue: Pick<BratCue, "start" | "end" | "mid" | "still">, time: number) {
  const age = time - cue.start;
  if (cue.still || age < 0 || time >= cue.end) return 0;
  const attack = Math.max(0, 1 - age / ATTACK);
  const long = cue.end - cue.start >= 0.5 && cue.mid !== undefined;
  const accent = long && cue.mid !== undefined && Math.abs(time - cue.mid) <= ACCENT / 2 ? 0.55 : 0;
  return Math.max(attack, accent);
}

/**
 * Like `cuesToSegments`, but each word is cut into its start (the hit), its middle (an accent on long
 * words) and its end (settled), so the video shows the same pulse as the preview.
 */
export function cuesToPopSegments(
  cues: BratCue[],
  length: number,
  /** Count a building phrase once, so colours change per phrase rather than per word. */
  perPhrase = false,
): BratSegment[] {
  const out: BratSegment[] = [];
  let index = -1;
  const push = (text: string, duration: number, pop: number, full?: string) => {
    if (duration < 0.012) return;
    const last = out[out.length - 1];
    if (last && last.text === text && last.index === index && (last.pop ?? 0) === pop)
      last.duration += duration;
    else out.push({ text, duration, pop, index, ...(full ? { full } : {}) });
  };
  let t = 0;
  for (const c of normalizeCues(cues, length)) {
    if (c.start > t + 0.01) push("", c.start - t, 0);
    const dur = c.end - c.start;
    const attack = Math.min(ATTACK, dur * 0.4);
    if (!(c.joins && (perPhrase || c.still))) index++;
    push(c.text, attack, c.still ? 0 : 1, c.full);
    if (
      dur >= 0.5 &&
      c.mid !== undefined &&
      c.mid - ACCENT / 2 > c.start + attack &&
      c.mid + ACCENT / 2 < c.end
    ) {
      push(c.text, c.mid - ACCENT / 2 - (c.start + attack), 0, c.full);
      push(c.text, ACCENT, 0.55, c.full);
      push(c.text, c.end - (c.mid + ACCENT / 2), 0, c.full);
    } else {
      push(c.text, dur - attack, 0, c.full);
    }
    t = c.end;
  }
  if (length > t + 0.01) push("", length - t, 0);
  return out;
}

export function cueAt(cues: BratCue[], time: number) {
  return cues.find((c) => time >= c.start && time < c.end)?.text ?? "";
}

/** The word being sung at `time`, with its start, middle and end. */
export function cueObjectAt(cues: BratCue[], time: number) {
  return cues.find((c) => time >= c.start && time < c.end);
}

/** Nudge every cue by the same amount (seconds); normalizeCues clamps the result when drawing or exporting. */
export function shiftCues(cues: BratCue[], seconds: number): BratCue[] {
  if (!seconds) return cues;
  return cues.map((c) => ({
    ...c,
    start: c.start + seconds,
    end: c.end + seconds,
    ...(typeof c.mid === "number" ? { mid: c.mid + seconds } : {}),
  }));
}

export const BRAT_ASPECTS = {
  square: { label: "1:1", width: 1080, height: 1080 },
  vertical: { label: "9:16", width: 1080, height: 1920 },
  horizontal: { label: "16:9", width: 1920, height: 1080 },
} as const;
export type BratAspect = keyof typeof BRAT_ASPECTS;

/** The classic brat cover colours plus a few era variants. Text colour is derived from contrast. */
export const BRAT_PALETTE = [
  { name: "brat", background: "#8ACE00" },
  { name: "white", background: "#F4F4EF" },
  { name: "black", background: "#0B0B0B" },
  { name: "lime", background: "#D7FF00" },
  { name: "pink", background: "#FF9ECF" },
  { name: "blue", background: "#7CC7FF" },
  { name: "red", background: "#FF4D3D" },
  { name: "lilac", background: "#C9B6FF" },
  { name: "grey", background: "#BEBEBE" },
] as const;

export const BRAT_FONT = 'Arial, Helvetica, "Helvetica Neue", sans-serif';
export const BRAT_LINE_HEIGHT = 0.92;

function srgbChannel(value: number) {
  const c = Math.max(0, Math.min(255, value)) / 255;
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function parseHex(hex: string) {
  const value = hex.trim().replace(/^#/, "");
  const full =
    value.length === 3
      ? value
          .split("")
          .map((c) => c + c)
          .join("")
      : value;
  if (!/^[0-9a-f]{6}$/i.test(full)) return null;
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16)) as [number, number, number];
}

/** WCAG relative luminance, used to pick black or off-white text on any background. */
export function relativeLuminance(hex: string) {
  const rgb = parseHex(hex);
  if (!rgb) return 0;
  return 0.2126 * srgbChannel(rgb[0]) + 0.7152 * srgbChannel(rgb[1]) + 0.0722 * srgbChannel(rgb[2]);
}

export function contrastText(background: string) {
  return relativeLuminance(background) > 0.42 ? "#111111" : "#F4F4EF";
}

/** Lowercase, trim and split a lyric into one word per line (up to three lines), brat style. */
export function wrapBratLines(text: string, maxLines = 3) {
  const words = lyricWords(text);
  if (!words.length) return [];
  if (words.length <= maxLines) return words;
  const lines: string[] = [];
  let index = 0;
  for (let line = maxLines; line > 0; line--) {
    const take = Math.ceil((words.length - index) / line);
    lines.push(words.slice(index, index + take).join(" "));
    index += take;
  }
  return lines;
}

export type BratLayout = { lines: string[]; fontSize: number; lineHeight: number };

/** Shrink the type until every line fits the frame; `measure` is injectable so it can be tested without a canvas. */
export function fitBratLayout(
  text: string,
  width: number,
  height: number,
  measure: (line: string, size: number) => number = (line, size) => line.length * size * 0.52,
  options: { maxLines?: number; padding?: number; maxFont?: number } = {},
): BratLayout {
  const lines = wrapBratLines(text, options.maxLines ?? 3);
  if (!lines.length) return { lines, fontSize: 0, lineHeight: BRAT_LINE_HEIGHT };
  const padding = width * (options.padding ?? 0.07);
  const maxWidth = width - padding * 2;
  const maxHeight = height - height * 0.12;
  const fits = (size: number) =>
    lines.every((line) => measure(line, size) <= maxWidth) &&
    lines.length * size * BRAT_LINE_HEIGHT <= maxHeight;
  let fontSize = Math.max(8, options.maxFont ?? Math.min(width * 0.3, height * 0.34));
  while (fontSize > 8 && !fits(fontSize)) fontSize *= 0.94;
  return { lines, fontSize, lineHeight: BRAT_LINE_HEIGHT };
}

export type BratFrame = {
  text: string;
  background: string;
  width: number;
  height: number;
  textColor?: string;
  /** The whole phrase: lay it out, but draw only as many words as `text` has. */
  full?: string | undefined;
  /** Album-cover softness. 0 keeps the text sharp. */
  blur?: number;
  maxLines?: number;
  /** 0..1 hit strength; scales the text up to 4.5% so words land with the beat. */
  pop?: number;
};

type LetterSpacingContext = CanvasRenderingContext2D & { letterSpacing?: string };

/** Draws one complete brat frame. Preview and export call this same function. */
export function paintBratFrame(ctx: CanvasRenderingContext2D, frame: BratFrame) {
  const { width, height, background } = frame;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.filter = "none";
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, width, height);

  const text = lyricWords(frame.text).join(" ");
  if (text) {
    const measure = (line: string, size: number) => {
      ctx.font = `400 ${size}px ${BRAT_FONT}`;
      return ctx.measureText(line).width;
    };
    const options: { maxLines?: number } = {};
    if (frame.maxLines !== undefined) options.maxLines = frame.maxLines;
    const full = frame.full ? lyricWords(frame.full).join(" ") : "";
    const layout = fitBratLayout(full || text, width, height, measure, options);
    if (layout.fontSize > 0) {
      const spacing = ctx as LetterSpacingContext;
      try {
        spacing.letterSpacing = "-0.03em";
      } catch {
        /* older browsers */
      }
      const pop = Math.max(0, Math.min(1, frame.pop ?? 0));
      if (pop > 0 && typeof ctx.translate === "function" && typeof ctx.scale === "function") {
        const scale = 1 + 0.045 * pop;
        ctx.translate(width / 2, height / 2);
        ctx.scale(scale, scale);
        ctx.translate(-width / 2, -height / 2);
      }
      ctx.fillStyle = frame.textColor ?? contrastText(background);
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.filter = frame.blur && frame.blur > 0 ? `blur(${frame.blur}px)` : "none";
      ctx.font = `400 ${layout.fontSize}px ${BRAT_FONT}`;
      const step = layout.fontSize * layout.lineHeight;
      const first = height / 2 - (layout.lines.length * step) / 2 + step / 2;
      let left = text.split(" ").length;
      layout.lines.forEach((line, index) => {
        const y = first + index * step;
        if (!full) return ctx.fillText(line, width / 2, y);
        // Start where the finished line will start, so words already up don't move.
        const words = line.split(" ");
        const visible = words.slice(0, Math.max(0, left)).join(" ");
        left -= words.length;
        if (!visible) return;
        ctx.textAlign = "left";
        ctx.fillText(visible, width / 2 - ctx.measureText(line).width / 2, y);
      });
      try {
        spacing.letterSpacing = "0px";
      } catch {
        /* older browsers */
      }
    }
  }
  ctx.restore();
}
