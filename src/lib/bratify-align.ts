import { clipMono, lyricWords, normalizeCues, type BratCue } from "./bratify";

/**
 * Deep word timing for brat lyric videos.
 *
 * Language models and rough heuristics get the ORDER of the words right but their clocks drift:
 * a few percent of tempo error is already a whole second late 20 seconds in. This module never
 * trusts an absolute time. It listens to the audio itself (harmonic/percussive split, SuperFlux
 * onsets, syllable energy) and then pulls every word onto a real sung attack with a dynamic
 * programme that lets the correction change slowly (drift) but not jump (wrong attack).
 * Each word ends with a start, a middle (the loudest part of the vowel) and an end.
 */

export const FEATURE_RATE = 16000;
const FFT_SIZE = 1024;
const HOP = 160; // 10 ms
const LOW_HZ = 150;
const HIGH_HZ = 4800;
const MAX_GATE = 0.45;

export type Onset = { time: number; strength: number; /** Seconds of silence right before this attack (0 when it is mid-phrase). */ rest: number };

export type VocalFeatures = {
  /** Seconds per feature frame. */
  hop: number;
  frames: number;
  /** Vocal-ish loudness per frame, 0..1. */
  energy: Float32Array;
  /** Onset strength per frame, 0..1. */
  flux: Float32Array;
  /** Where words (and syllables) are attacked. */
  onsets: Onset[];
  /** Absolute loudness (98th percentile) that `energy` and `flux` are normalised by. */
  scale: number;
  /** Energy level above which someone is singing. */
  gate: number;
  /** Stretches of singing, merged across tiny gaps. */
  voiced: { start: number; end: number }[];
};

export type PriorSource = "lrc" | "ai" | "voice";

export type WordTiming = BratCue & { mid: number; confidence: number };

export type AlignResult = {
  cues: WordTiming[];
  /** Which clock was followed: an imported LRC, the AI's cues, or the voice-driven estimate. */
  source: PriorSource;
  /** How far the chosen clock had drifted at the end of the clip, in seconds (late is positive). */
  drift: number;
  /** 0..1: how many words landed on a clear sung attack. */
  confidence: number;
};

/* ---------- signal processing ---------- */

function makeFft(n: number) {
  const bits = Math.log2(n);
  const reverse = new Uint16Array(n);
  for (let i = 0; i < n; i++) {
    let r = 0;
    for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
    reverse[i] = r;
  }
  const cos = new Float64Array(n / 2);
  const sin = new Float64Array(n / 2);
  for (let i = 0; i < n / 2; i++) {
    cos[i] = Math.cos((2 * Math.PI * i) / n);
    sin[i] = -Math.sin((2 * Math.PI * i) / n);
  }
  return (re: Float64Array, im: Float64Array) => {
    for (let i = 0; i < n; i++) {
      const j = reverse[i] ?? 0;
      if (j > i) {
        const tr = re[i] ?? 0;
        re[i] = re[j] ?? 0;
        re[j] = tr;
        const ti = im[i] ?? 0;
        im[i] = im[j] ?? 0;
        im[j] = ti;
      }
    }
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1;
      const step = n / size;
      for (let start = 0; start < n; start += size) {
        for (let k = 0; k < half; k++) {
          const wr = cos[k * step] ?? 1;
          const wi = sin[k * step] ?? 0;
          const a = start + k;
          const b = a + half;
          const xr = (re[b] ?? 0) * wr - (im[b] ?? 0) * wi;
          const xi = (re[b] ?? 0) * wi + (im[b] ?? 0) * wr;
          re[b] = (re[a] ?? 0) - xr;
          im[b] = (im[a] ?? 0) - xi;
          re[a] = (re[a] ?? 0) + xr;
          im[a] = (im[a] ?? 0) + xi;
        }
      }
    }
  };
}

const fft = makeFft(FFT_SIZE);
const window = Float64Array.from({ length: FFT_SIZE }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FFT_SIZE - 1)));

function percentile(values: ArrayLike<number>, share: number) {
  if (!values.length) return 0;
  const sorted = Float32Array.from(values as ArrayLike<number>).sort();
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.round((sorted.length - 1) * share)))] ?? 0;
}

/** Median over a sliding window of +-radius samples, O(radius) per step instead of a full sort. */
function slidingMedian(read: (i: number) => number, write: (i: number, v: number) => void, n: number, radius: number) {
  const window: number[] = [];
  const insert = (v: number) => {
    let lo = 0;
    let hi = window.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if ((window[m] ?? 0) < v) lo = m + 1;
      else hi = m;
    }
    window.splice(lo, 0, v);
  };
  const remove = (v: number) => {
    let lo = 0;
    let hi = window.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if ((window[m] ?? 0) < v) lo = m + 1;
      else hi = m;
    }
    window.splice(lo, 1);
  };
  for (let i = 0; i <= Math.min(n - 1, radius); i++) insert(read(i));
  for (let i = 0; i < n; i++) {
    write(i, window[window.length >> 1] ?? 0);
    const add = i + radius + 1;
    const drop = i - radius;
    if (add < n) insert(read(add));
    if (drop >= 0) remove(read(drop));
  }
}

function smooth(values: Float32Array, radius: number) {
  const out = new Float32Array(values.length);
  for (let i = 0; i < values.length; i++) {
    let sum = 0;
    let n = 0;
    for (let k = Math.max(0, i - radius); k <= Math.min(values.length - 1, i + radius); k++) {
      sum += values[k] ?? 0;
      n++;
    }
    out[i] = sum / n;
  }
  return out;
}

const EMPTY: VocalFeatures = { hop: HOP / FEATURE_RATE, frames: 0, energy: new Float32Array(), flux: new Float32Array(), onsets: [], scale: 1, gate: 0, voiced: [] };

export function extractVocalFeatures(samples: Float32Array, rate: number): VocalFeatures {
  if (!samples.length || rate <= 0) return EMPTY;
  const mono = rate === FEATURE_RATE ? samples : clipMono([samples], rate, 0, samples.length / rate, FEATURE_RATE);
  const frames = Math.floor((mono.length - FFT_SIZE) / HOP) + 1;
  if (frames < 8) return EMPTY;
  const hz = FEATURE_RATE / FFT_SIZE;
  const lo = Math.max(1, Math.floor(LOW_HZ / hz));
  const hi = Math.min(FFT_SIZE / 2 - 1, Math.ceil(HIGH_HZ / hz));
  const bins = hi - lo + 1;

  // 1. Magnitude spectrogram, power-compressed so a loud harmonic can't hide a soft consonant.
  const mag = new Float32Array(frames * bins);
  const re = new Float64Array(FFT_SIZE);
  const im = new Float64Array(FFT_SIZE);
  for (let t = 0; t < frames; t++) {
    const from = t * HOP;
    for (let i = 0; i < FFT_SIZE; i++) {
      re[i] = (mono[from + i] ?? 0) * (window[i] ?? 0);
      im[i] = 0;
    }
    fft(re, im);
    for (let k = 0; k < bins; k++) {
      const a = re[lo + k] ?? 0;
      const b = im[lo + k] ?? 0;
      mag[t * bins + k] = Math.pow(Math.sqrt(a * a + b * b), 0.6);
    }
  }

  // 2. Harmonic/percussive split: sustained voices stay, drum hits (vertical lines) are masked out.
  //    Wide windows (0.4 s in time, 17 bins in frequency) so a 150 ms snare can't pass as "harmonic".
  const harmonic = new Float32Array(frames * bins);
  const percussive = new Float32Array(frames * bins);
  for (let k = 0; k < bins; k++)
    slidingMedian((t) => mag[t * bins + k] ?? 0, (t, v) => { harmonic[t * bins + k] = v; }, frames, 20);
  for (let t = 0; t < frames; t++)
    slidingMedian((k) => mag[t * bins + k] ?? 0, (k, v) => { percussive[t * bins + k] = v; }, bins, 8);
  const split = new Float32Array(frames * bins);
  for (let i = 0; i < split.length; i++) {
    const h = harmonic[i] ?? 0;
    const p = percussive[i] ?? 0;
    split[i] = (mag[i] ?? 0) * ((h * h) / (h * h + p * p + 1e-9));
  }
  // Stationary tones (a pad, a drone, hum) sit at the same level for seconds, a voice does not.
  // The typical level of each bin over +-1.5 s is that background; it moves slowly, so it is
  // computed on every 4th frame and interpolated.
  const voice = new Float32Array(frames * bins);
  const STEP = 4;
  const coarse = Math.ceil(frames / STEP);
  const coarseLevel = new Float32Array(coarse);
  const background = new Float32Array(coarse);
  for (let k = 0; k < bins; k++) {
    for (let c = 0; c < coarse; c++) coarseLevel[c] = split[Math.min(frames - 1, c * STEP) * bins + k] ?? 0;
    slidingMedian((c) => coarseLevel[c] ?? 0, (c, v) => { background[c] = v; }, coarse, 38);
    for (let t = 0; t < frames; t++) {
      const c = Math.min(coarse - 1, Math.floor(t / STEP));
      const next = Math.min(coarse - 1, c + 1);
      const mix = (t - c * STEP) / STEP;
      const level = (background[c] ?? 0) * (1 - mix) + (background[next] ?? 0) * mix;
      voice[t * bins + k] = Math.max(0, (split[t * bins + k] ?? 0) - 0.85 * level);
    }
  }

  // 3. Loudness of the voice-like part.
  const rawEnergy = new Float32Array(frames);
  for (let t = 0; t < frames; t++) {
    let sum = 0;
    for (let k = 0; k < bins; k++) {
      const v = voice[t * bins + k] ?? 0;
      sum += v * v;
    }
    rawEnergy[t] = Math.sqrt(sum / bins);
  }
  const peakEnergy = percentile(rawEnergy, 0.98) || 1;
  const energy = smooth(rawEnergy.map((v) => Math.min(1.5, v / peakEnergy)), 1);

  // 4. SuperFlux onset strength: rises in log-compressed voice energy against a vibrato-tolerant max of the past.
  const ref = percentile(voice, 0.97) || 1;
  const logv = new Float32Array(frames * bins);
  for (let i = 0; i < logv.length; i++) logv[i] = Math.log(1 + (60 * (voice[i] ?? 0)) / ref);
  const rawFlux = new Float32Array(frames);
  const lag = 2;
  for (let t = lag; t < frames; t++) {
    let sum = 0;
    for (let k = 0; k < bins; k++) {
      let before = 0;
      for (let d = -1; d <= 1; d++) {
        const kk = k + d;
        if (kk >= 0 && kk < bins) before = Math.max(before, logv[(t - lag) * bins + kk] ?? 0);
      }
      sum += Math.max(0, (logv[t * bins + k] ?? 0) - before);
    }
    rawFlux[t] = sum / bins;
  }
  const fluxPeak = percentile(rawFlux, 0.99) || 1;
  const flux = smooth(rawFlux.map((v) => Math.min(1, v / fluxPeak)), 1);

  // Gate first: it decides which attacks count.
  const floor = percentile(energy, 0.3);
  // Capped: when someone sings nearly nonstop the "floor" is singing too, and only shouts would pass.
  const gate = Math.min(MAX_GATE, Math.max(floor * 1.7, 0.16));
  // 5. Pick attacks: local maxima over an adaptive threshold, strongest wins inside 60 ms.
  const hop = HOP / FEATURE_RATE;
  const radius = Math.round(0.5 / hop);
  const centre = FFT_SIZE / 2 / FEATURE_RATE;
  const picks: Onset[] = [];
  for (let t = 2; t < frames - 2; t++) {
    const v = flux[t] ?? 0;
    if (v < 0.1) continue;
    let isPeak = true;
    for (let d = -4; d <= 4 && isPeak; d++) {
      const tt = t + d;
      if (d !== 0 && tt >= 0 && tt < frames && (flux[tt] ?? 0) > v) isPeak = false;
    }
    if (!isPeak) continue;
    let local = 0;
    let n = 0;
    for (let k = Math.max(0, t - radius); k <= Math.min(frames - 1, t + radius); k++) {
      local += flux[k] ?? 0;
      n++;
    }
    if (v < (local / n) * 1.25 + 0.02) continue;
    picks.push({ time: t * hop + centre, strength: v, rest: 0 });
  }
  const voiced: { start: number; end: number }[] = [];
  let open = -1;
  let quiet = 0;
  const mergeFrames = Math.round(0.22 / hop);
  for (let t = 0; t < frames; t++) {
    if ((energy[t] ?? 0) > gate) {
      if (open < 0) open = t;
      quiet = 0;
    } else if (open >= 0 && ++quiet >= mergeFrames) {
      voiced.push({ start: open * hop, end: (t - quiet + 1) * hop });
      open = -1;
      quiet = 0;
    }
  }
  if (open >= 0) voiced.push({ start: open * hop, end: (frames - quiet) * hop });

  // A sung attack is followed by held voiced energy; a stray click or hit dies away at once.
  const sustained = picks.filter((pick) => {
    const from = Math.round((pick.time - centre) / hop);
    let held = 0;
    for (let f = from + 3; f <= from + 18 && f < frames; f++) held = Math.max(held, energy[f] ?? 0);
    return held > gate * 0.85;
  });
  const onsets: Onset[] = [];
  for (const pick of sustained) {
    const last = onsets[onsets.length - 1];
    if (last && pick.time - last.time < 0.06) {
      if (pick.strength > last.strength) onsets[onsets.length - 1] = pick;
      continue;
    }
    onsets.push(pick);
  }

  // 6. Where is someone singing? Louder than the quiet floor around it, merged across tiny gaps.
  const runs = voiced.filter((v) => v.end - v.start >= 0.1);
  // An attack that opens a sung run after a rest is a phrase start: the strongest anchor there is.
  for (const onset of onsets) {
    const index = runs.findIndex((run) => onset.time >= run.start - 0.1 && onset.time <= run.start + 0.2);
    const before = index > 0 ? runs[index - 1] : undefined;
    const run = runs[index];
    if (run) onset.rest = before ? Math.max(0, run.start - before.end) : Math.min(1, run.start);
  }
  return { hop, frames, energy, flux, onsets, scale: peakEnergy, gate, voiced: runs };
}

/* ---------- lyrics ---------- */

/** Vowel-group syllable estimate: good enough to share time between short and long words. */
export function syllables(word: string) {
  const w = word.toLowerCase().replace(/[^a-z]/g, "");
  if (!w) return 1;
  const groups = w.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, "").replace(/^y/, "").match(/[aeiouy]{1,2}/g);
  return Math.max(1, groups?.length ?? 1);
}

/**
 * Without an AI clock: spread the words over the time somebody is actually singing, weighted by
 * syllables. Silence (instrumental breaks, breaths between phrases) takes no words.
 */
export function voicedPrior(words: string[], features: VocalFeatures, length: number): number[] {
  const spans = features.voiced.length ? features.voiced : [{ start: 0, end: length }];
  const total = spans.reduce((sum, s) => sum + (s.end - s.start), 0);
  const weights = words.map(syllables);
  const all = weights.reduce((a, b) => a + b, 0) || 1;
  let before = 0;
  return words.map((_, i) => {
    let target = (before / all) * total;
    before += weights[i] ?? 1;
    for (const span of spans) {
      const size = span.end - span.start;
      if (target < size) return span.start + target;
      target -= size;
    }
    return spans[spans.length - 1]?.end ?? 0;
  });
}

/** Joins voiced runs that a breath split apart, so one sung line stays one place. */
export function mergePhrases(voiced: { start: number; end: number }[], gap = 0.32) {
  const out: { start: number; end: number }[] = [];
  for (const span of [...voiced].sort((a, b) => a.start - b.start)) {
    const last = out[out.length - 1];
    if (last && span.start - last.end <= gap) last.end = Math.max(last.end, span.end);
    else out.push({ start: span.start, end: span.end });
  }
  return out.filter((span) => span.end - span.start > 0.08);
}

/**
 * A word clock built from the audio and the shape of the lyrics.
 *
 * The words of one lyric line belong to one sung phrase, so the phrases found in the clip are
 * shared out between the lines by word count; inside a line the words are spread by syllables
 * across the phrases that line was given, then snapped onto the nearest real attack. Lines never
 * spill into an instrumental break, and the first pass without any AI/LRC still lands on beat.
 */
export function linePrior(lyrics: string, texts: string[], features: VocalFeatures, length: number): number[] {
  if (!texts.length) return [];
  const phrases = mergePhrases(features.voiced);
  if (!phrases.length) return voicedPrior(texts, features, length);

  const flags = lineStartFlags(lyrics, texts);
  const groups: string[][] = [];
  for (let i = 0; i < texts.length; i++) {
    if (!groups.length || flags[i] || !texts[i - 1]) groups.push([]);
    groups[groups.length - 1]?.push(texts[i] ?? "");
  }

  const totalWords = texts.length || 1;
  const room = phrases.length;
  if (groups.length > room) return voicedPrior(texts, features, length);

  // Share phrases between lines by word count, never giving a line zero phrases.
  const ideal = groups.map((group) => (room * group.length) / totalWords);
  const shares = ideal.map((value) => Math.max(1, Math.floor(value)));
  let left = room - shares.reduce((sum, value) => sum + value, 0);
  const order = ideal
    .map((value, index) => ({ rest: value - Math.floor(value), index }))
    .sort((a, b) => b.rest - a.rest);
  for (let i = 0; left > 0 && order.length; i++, left--) {
    const slot = order[i % order.length];
    if (slot) shares[slot.index] = (shares[slot.index] ?? 1) + 1;
  }
  while (left < 0) {
    let biggest = 0;
    for (let i = 1; i < shares.length; i++) if ((shares[i] ?? 1) > (shares[biggest] ?? 1)) biggest = i;
    if ((shares[biggest] ?? 1) <= 1) break;
    shares[biggest] = (shares[biggest] ?? 1) - 1;
    left++;
  }

  // Lines are shared out by count, so check the time fits: a short blip of voice must not get a
  // whole line while a long run gets one too. If it does, spread the words evenly instead.
  const weigh = (list: string[]) => list.reduce((sum, word) => sum + syllables(word), 0);
  const perSyllable = phrases.reduce((sum, p) => sum + p.end - p.start, 0) / weigh(texts);
  let at = 0;
  const uneven = groups.some((group, g) => {
    const own = phrases.slice(at, (at += shares[g] ?? 1));
    const ratio = own.reduce((sum, p) => sum + p.end - p.start, 0) / (weigh(group) * perSyllable);
    return ratio < 0.5 || ratio > 2;
  });
  if (uneven) return voicedPrior(texts, features, length);

  const times: number[] = [];
  let cursor = 0;
  for (let g = 0; g < groups.length; g++) {
    const group = groups[g] ?? [];
    const share = Math.max(1, shares[g] ?? 1);
    const used = phrases.slice(cursor, cursor + share);
    cursor += share;
    if (!group.length || !used.length) continue;
    const start = used[0]?.start ?? 0;
    const end = used[used.length - 1]?.end ?? length;
    const inside = features.onsets.filter((onset) => onset.time >= start - 0.06 && onset.time <= end + 0.06);
    const taken: number[] = [];

    // Only one word may claim an attack: a phrase with four clear attacks and four words puts one
    // word on each instead of stacking them all on the strongest hit.
    const place = (time: number) => {
      const floor = (taken[taken.length - 1] ?? -1) + MIN_GAP;
      const wanted = Math.max(floor, Math.min(length, time));
      let best = wanted;
      let closest = 0.22;
      for (const onset of inside) {
        if (onset.time < floor) continue;
        if (taken.some((t) => Math.abs(t - onset.time) < 1e-6)) continue;
        const gap = Math.abs(onset.time - wanted);
        if (gap < closest) {
          closest = gap;
          best = onset.time;
        }
      }
      taken.push(best);
      return best;
    };

    // Hand each phrase a number of words in proportion to how long it is sung. A phrase carrying one
    // word puts that word on its attack, which is what a listener hears as on the beat.
    const durations = used.map((phrase) => Math.max(0.12, phrase.end - phrase.start));
    const total = durations.reduce((sum, size) => sum + size, 0) || 1;
    const exact = durations.map((size) => (group.length * size) / total);
    const counts = exact.map((value) => Math.floor(value));
    let spare = group.length - counts.reduce((sum, value) => sum + value, 0);
    const fractions = exact
      .map((value, index) => ({ rest: value - Math.floor(value), index }))
      .sort((a, b) => b.rest - a.rest);
    for (let i = 0; spare > 0 && fractions.length; i = (i + 1) % fractions.length) {
      const slot = fractions[i];
      if (slot) counts[slot.index] = (counts[slot.index] ?? 0) + 1;
      spare--;
    }

    let word = 0;
    for (let p = 0; p < used.length && word < group.length; p++) {
      const phrase = used[p];
      const count = counts[p] ?? 0;
      if (!phrase || count <= 0) continue;
      const slice = group.slice(word, word + count);
      word += slice.length;
      const weights = slice.map(syllables);
      const all = weights.reduce((a, b) => a + b, 0) || 1;
      let before = 0;
      for (let i = 0; i < slice.length; i++) {
        const target = (before / all) * (phrase.end - phrase.start);
        before += weights[i] ?? 1;
        times.push(place(phrase.start + target));
      }
    }
    while (word < group.length) {
      times.push(place(end));
      word++;
    }
  }
  // Never more times than words (a rounding spill would shift every later word).
  while (times.length > texts.length) times.pop();
  return times;
}

/**
 * Which of `texts` open a lyric line. `texts` can be the full lyrics or the words an AI heard (a subset);
 * they are matched to the lyric words in order so a skipped word never shifts the line breaks.
 */
export function lineStartFlags(lyrics: string, texts: string[], provided: boolean[] = []): boolean[] {
  if (provided.length === texts.length && provided.length) return provided;
  const flags: boolean[] = [];
  const lines = lyrics.split(/\r?\n/).map((line) => lyricWords(line)).filter((line) => line.length);
  if (lines.length < 2) return texts.map(() => false);
  const words: string[] = [];
  const opens: boolean[] = [];
  for (const line of lines) line.forEach((w, i) => { words.push(w); opens.push(i === 0); });
  // An unbroken run of the lyrics is located whole, so an earlier repeat of its first word can't mislead.
  const at = words.findIndex((_, i) => texts.every((text, j) => words[i + j] === text));
  if (at >= 0) return texts.map((_, j) => Boolean(opens[at + j]));
  let cursor = 0;
  for (const text of texts) {
    let k = cursor;
    while (k < words.length && words[k] !== text) k++;
    if (k >= words.length) { flags.push(false); continue; }
    flags.push(Boolean(opens[k]));
    cursor = k + 1;
  }
  return flags;
}

/**
 * Finds the stretch of the user's lyrics that a speech model heard, so the video shows the words
 * as typed. The listener only says WHERE in the lyrics the clip is: every word inside that
 * stretch is kept, including ones it missed or garbled. Returns nothing when the match is too
 * poor to trust.
 */
export function sungLyricWords(lyrics: string, heard: string[]): string[] {
  const all = lyricWords(lyrics);
  const norm = (word: string) => word.toLowerCase().replace(/[^a-z0-9']/g, "");
  const said = heard.map(norm).filter(Boolean);
  if (!all.length || !said.length) return [];

  // Local alignment (Smith-Waterman): the best run anywhere in the lyrics, not just near the top.
  type Cell = { score: number; first: number; hits: number };
  const none: Cell = { score: 0, first: -1, hits: 0 };
  let row: Cell[] = said.map(() => none);
  let best = { ...none, last: -1 };
  all.forEach((word, i) => {
    const lyric = norm(word);
    const next: Cell[] = [];
    said.forEach((target, j) => {
      const hit = Boolean(lyric) && closeWord(lyric, target);
      const diagonal = row[j - 1] ?? none;
      let cell: Cell = {
        score: diagonal.score + (hit ? 2 : -1),
        first: diagonal.first < 0 ? i : diagonal.first,
        hits: diagonal.hits + (hit ? 1 : 0),
      };
      for (const from of [row[j] ?? none, next[j - 1] ?? none])
        if (from.score - 1 > cell.score) cell = { ...from, score: from.score - 1 };
      if (cell.score <= 0) cell = none;
      next.push(cell);
      if (cell.score > best.score) best = { ...cell, last: i };
    });
    row = next;
  });
  if (best.hits < Math.max(Math.min(2, said.length), Math.ceil(said.length * 0.6))) return [];
  // One stray word at either end of the lyrics is a mishearing, not the edge of the clip.
  const first = best.first === 1 ? 0 : best.first;
  const last = best.last === all.length - 2 ? all.length - 1 : best.last;
  return all.slice(first, last + 1);
}

/** Whether a heard spelling is close enough to a lyric word: exact, a prefix, or one typo. */
function closeWord(lyric: string, heard: string): boolean {
  if (lyric === heard) return true;
  const short = Math.min(lyric.length, heard.length);
  if (short >= 3 && (lyric.startsWith(heard) || heard.startsWith(lyric))) return true;
  const longest = Math.max(lyric.length, heard.length);
  if (longest < 4) return false;
  return editDistance(lyric, heard) <= Math.max(1, Math.floor(longest / 5));
}

/** Plain Levenshtein distance, capped early because the words are short. */
function editDistance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(
        (previous[j] ?? 0) + 1,
        (current[j - 1] ?? 0) + 1,
        (previous[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    previous = current;
  }
  return previous[b.length] ?? Math.max(a.length, b.length);
}

/* ---------- drift-correcting alignment ---------- */

type Candidate = { time: number; strength: number; rest: number; virtual: boolean };
type Path = { times: number[]; strengths: number[]; real: boolean[]; cost: number };

const WINDOW = 3.5; // seconds either side of a word's guessed time that may hold its attack
const MIN_GAP = 0.04;

/**
 * Viterbi over (word, attack) pairs. A word may take any sung attack within ±3 s of where its
 * clock thinks it is, or a "virtual" attack for soft/legato words that have none. Strong attacks
 * are cheap; changing the correction between neighbouring words is expensive, so the path follows a
 * smooth drift instead of hopping between unrelated attacks.
 */
export function warpToOnsets(
  prior: number[],
  onsets: Onset[],
  lineStarts: boolean[] = [],
  /** Seconds a clock may be off right at the start; hand-made timestamps get more room than a model's. */
  startBias = 0.45,
): Path {
  const n = prior.length;
  const layers: Candidate[][] = [];
  for (let i = 0; i < n; i++) {
    const guess = prior[i] ?? 0;
    const row: Candidate[] = [];
    for (const o of onsets) {
      if (o.time < guess - WINDOW) continue;
      if (o.time > guess + WINDOW) break;
      row.push({ time: o.time, strength: o.strength, rest: o.rest, virtual: false });
    }
    row.push({ time: guess, strength: 0, rest: 0, virtual: true });
    layers.push(row);
  }

  const SOFT = 0.9; // price of a weak attack
  const VIRTUAL = 0.7; // price of a word with no attack at all (soft vowels, legato)
  const SIZE = 0.03; // pull toward the clock itself, per second of correction
  const JUMP = 3.2; // price per second that the correction misses the predicted drift
  const SLIP = 6; // extra price per second for a correction that moves faster than any real drift
  const MAX_DRIFT = 0.12; // a clock is never off by more than 12% of the elapsed time
  const LINE_BONUS = 0.6; // reward for a line-opening word landing on an attack after a rest
  const LINE_MISS = 0; // cost of a line-opening word landing mid-phrase
  const MID_REST = 0; // cost of a mid-line word landing after a long rest
  const ENVELOPE = 4; // price per second outside the believable error: a small start bias plus a slow stretch
  const envelope = (at: number) => startBias + 0.09 * at;
  const cost: Float64Array[] = [];
  const back: Int32Array[] = [];
  const time: Float64Array[] = [];
  const slope: Float64Array[] = [];

  for (let i = 0; i < n; i++) {
    const row = layers[i] ?? [];
    const guess = prior[i] ?? 0;
    cost[i] = new Float64Array(row.length).fill(Infinity);
    back[i] = new Int32Array(row.length).fill(-1);
    time[i] = new Float64Array(row.length);
    slope[i] = new Float64Array(row.length);
    for (let c = 0; c < row.length; c++) {
      const cand = row[c];
      if (!cand) continue;
      let emit = cand.virtual ? VIRTUAL : SOFT * (1 - cand.strength);
      if (!cand.virtual) {
        // A lyric line opens after a rest; a word in the middle of a line does not.
        if (lineStarts[i]) emit += cand.rest >= 0.3 ? -LINE_BONUS * Math.min(1, cand.rest / 0.6) : LINE_MISS;
        else if (cand.rest >= 0.5) emit += MID_REST;
      }
      const outside = (offset: number) => ENVELOPE * Math.max(0, Math.abs(offset) - envelope(guess));
      if (i === 0) {
        cost[i]![c] = emit + SIZE * Math.abs(cand.time - guess) + outside(cand.time - guess);
        time[i]![c] = cand.time;
        continue;
      }
      const prevRow = layers[i - 1] ?? [];
      const prevGuess = prior[i - 1] ?? 0;
      const span = Math.max(0.05, guess - prevGuess);
      for (let p = 0; p < prevRow.length; p++) {
        const base = cost[i - 1]![p] ?? Infinity;
        if (!isFinite(base)) continue;
        const prevTime = time[i - 1]![p] ?? 0;
        const prevOffset = prevTime - prevGuess;
        const prevSlope = slope[i - 1]![p] ?? 0;
        // Where a smoothly drifting clock would put this word, given how the last ones moved.
        const predicted = prevOffset + prevSlope * span;
        const t = cand.virtual ? Math.max(guess + predicted, prevTime + MIN_GAP) : cand.time;
        if (t < prevTime + MIN_GAP) continue;
        const offset = t - guess;
        const miss = Math.abs(offset - predicted);
        const excess = Math.max(0, Math.abs(offset - prevOffset) - (0.1 + MAX_DRIFT * span));
        const total = base + emit + SIZE * Math.abs(offset) + JUMP * miss + SLIP * excess + outside(offset);
        if (total < (cost[i]![c] ?? Infinity)) {
          cost[i]![c] = total;
          back[i]![c] = p;
          time[i]![c] = t;
          const measured = (offset - prevOffset) / span;
          slope[i]![c] = cand.virtual ? prevSlope : Math.max(-MAX_DRIFT, Math.min(MAX_DRIFT, 0.65 * prevSlope + 0.35 * measured));
        }
      }
    }
  }

  const times = new Array<number>(n).fill(0);
  const strengths = new Array<number>(n).fill(0);
  const real = new Array<boolean>(n).fill(false);
  if (!n) return { times, strengths, real, cost: 0 };
  let best = 0;
  let bestCost = Infinity;
  const last = cost[n - 1] ?? new Float64Array();
  for (let c = 0; c < last.length; c++) {
    if ((last[c] ?? Infinity) < bestCost) {
      bestCost = last[c] ?? Infinity;
      best = c;
    }
  }
  let c = best;
  for (let i = n - 1; i >= 0; i--) {
    const cand = layers[i]?.[c];
    times[i] = time[i]?.[c] ?? prior[i] ?? 0;
    strengths[i] = cand?.strength ?? 0;
    real[i] = Boolean(cand && !cand.virtual);
    c = back[i]?.[c] ?? 0;
    if (c < 0) c = 0;
  }
  return { times, strengths, real, cost: bestCost / n };
}

/* ---------- start / middle / end ---------- */

function frameOf(features: VocalFeatures, time: number) {
  return Math.max(0, Math.min(features.frames - 1, Math.round(time / features.hop)));
}

/** Gives each word a start (the attack), a middle (loudest part of the vowel) and an end (when it dies away). */
export function describeWords(
  texts: string[],
  starts: number[],
  strengths: number[],
  real: boolean[],
  features: VocalFeatures,
  length: number,
): WordTiming[] {
  const out: WordTiming[] = [];
  const LEAD = 0.015; // the flux peak is mid-rise; a flash a hair early reads as on time
  const frameSeconds = features.hop;
  for (let i = 0; i < texts.length; i++) {
    const previous = out[i - 1];
    let start = (starts[i] ?? 0) - (real[i] ? LEAD : 0);
    if (previous) start = Math.max(start, previous.start + MIN_GAP);
    start = Math.max(0, Math.min(length - 0.06, start));
    const limit = Math.min(length, (starts[i + 1] ?? length) - (real[i + 1] ? LEAD : 0));
    const room = Math.max(0.06, limit - start);

    const from = frameOf(features, start + 0.02);
    const to = frameOf(features, start + Math.min(room, 0.6));
    let peak = from;
    for (let f = from; f <= to; f++) if ((features.energy[f] ?? 0) > (features.energy[peak] ?? 0)) peak = f;
    const mid = room < 0.14 ? start + room / 2 : peak * frameSeconds;

    const floor = Math.min(...Array.from(features.energy.subarray(from, Math.max(from + 1, to + 1))), features.gate);
    const level = floor + 0.4 * Math.max(0, (features.energy[peak] ?? 0) - floor);
    let end = limit;
    for (let f = peak; f <= frameOf(features, limit); f++) {
      if ((features.energy[f] ?? 0) < level) {
        end = f * frameSeconds + 0.02;
        break;
      }
    }
    // Words joined by singing stay joined; a real breath or rest leaves the screen empty.
    if (limit - end < 0.22) end = limit;
    end = Math.max(start + 0.08, Math.min(limit, end, length));
    const nearEnd = Math.min(end - 0.02, Math.max(start + 0.02, mid));
    out.push({
      text: texts[i] ?? "",
      start,
      mid: nearEnd,
      end,
      confidence: real[i] ? Math.min(1, 0.4 + 0.6 * (strengths[i] ?? 0)) : 0.2,
    });
  }
  return out;
}

/* ---------- the whole analysis ---------- */

function scorePath(path: Path) {
  const n = path.real.length || 1;
  const real = path.real.filter(Boolean).length / n;
  const meanStrength = path.strengths.reduce((a, b) => a + b, 0) / n;
  return real * 0.6 + meanStrength * 0.4;
}

/** A prior is usable when its words mostly found real attacks and the correction stayed believable. */
function plausible(path: Path, guess: number[]) {
  const n = guess.length || 1;
  const real = path.real.filter(Boolean).length / n;
  const offset = path.times.reduce((sum, t, i) => sum + Math.abs(t - (guess[i] ?? 0)), 0) / n;
  return real >= 0.3 && offset <= 2.2;
}

/**
 * Time every word against the audio.
 * `prior` holds cues from outside (an imported LRC, or the AI listener); their ORDER and rough
 * timing are used, their drift is not. When `priorTimed` is false the prior only supplies which
 * words are sung and the clock is estimated from the singing itself. Priority: LRC, then AI,
 * then the voice-only estimate.
 */
export function alignWords(
  lyrics: string,
  features: VocalFeatures,
  length: number,
  prior: BratCue[] = [],
  priorSource: Exclude<PriorSource, "voice"> = "ai",
  lineStarts: boolean[] = [],
  priorTimed = true,
): AlignResult {
  const words = lyricWords(lyrics);
  const attacks = features.onsets;
  const attempts: { source: PriorSource; texts: string[]; guess: number[] }[] = [];
  if (prior.length) {
    const texts = prior.map((c) => c.text);
    attempts.push({
      source: priorSource,
      texts,
      guess: priorTimed ? prior.map((c) => c.start) : linePrior(lyrics, texts, features, length),
    });
  }
  if (words.length && (priorTimed || !prior.length)) attempts.push({ source: "voice", texts: words, guess: linePrior(lyrics, words, features, length) });
  if (!attempts.length || !features.frames) return { cues: [], source: "voice", drift: 0, confidence: 0 };

  let winner: { source: PriorSource; texts: string[]; guess: number[]; path: Path } | null = null;
  for (const attempt of attempts) {
    const path = warpToOnsets(attempt.guess, attacks, lineStartFlags(lyrics, attempt.texts, lineStarts), attempt.source === "lrc" ? 1.1 : 0.45);
    if (!winner || plausible(path, attempt.guess)) {
      winner = { ...attempt, path };
      if (plausible(path, attempt.guess)) break;
    }
  }
  if (!winner) return { cues: [], source: "voice", drift: 0, confidence: 0 };

  const timings = describeWords(winner.texts, winner.path.times, winner.path.strengths, winner.path.real, features, length);
  const kept = normalizeCues(timings, length) as WordTiming[];
  const byStart = new Map(timings.map((t) => [t.start.toFixed(4), t]));
  const cues = kept.map((c) => {
    const original = byStart.get(c.start.toFixed(4));
    return { ...c, mid: Math.min(c.end - 0.01, original?.mid ?? c.start), confidence: original?.confidence ?? 0.2 };
  });
  const lastGuess = winner.guess[winner.guess.length - 1] ?? 0;
  const lastTime = winner.path.times[winner.path.times.length - 1] ?? 0;
  return { cues, source: winner.source, drift: lastTime - lastGuess, confidence: scorePath(winner.path) };
}
