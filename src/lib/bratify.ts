export const BRAT_MAX_SECONDS = 30;
export type BratCue = { text: string; start: number; end: number };
export type BratSegment = { text: string; duration: number };

export const clipLength = (duration: number) => Math.min(BRAT_MAX_SECONDS, Math.max(0, duration));

/** Energy-based onset detection: returns beat times (seconds) inside [0, length). */
export function detectBeats(samples: Float32Array, sampleRate: number, minGap = 0.18) {
  const hop = 512, win = 1024, energies: number[] = [];
  for (let i = 0; i + win <= samples.length; i += hop) {
    let e = 0;
    for (let j = i; j < i + win; j++) { const v = samples[j] ?? 0; e += v * v; }
    energies.push(e / win);
  }
  const beats: number[] = [];
  const span = 43;
  for (let i = 1; i < energies.length - 1; i++) {
    let sum = 0, n = 0;
    for (let k = Math.max(0, i - span); k < Math.min(energies.length, i + span); k++) { sum += energies[k] ?? 0; n++; }
    const avg = sum / n, t = (i * hop) / sampleRate, e = energies[i] ?? 0, last = beats[beats.length - 1];
    if (e > avg * 1.35 && e >= (energies[i - 1] ?? 0) && e >= (energies[i + 1] ?? 0) && e > 1e-5
      && (last === undefined || t - last >= minGap)) beats.push(Number(t.toFixed(3)));
  }
  return beats;
}

export function lyricWords(lyrics: string) {
  return lyrics.toLowerCase().split(/\s+/).map((w) => w.trim()).filter(Boolean);
}

/** Clamp, sort and de-overlap cues so they fit the clip. */
export function normalizeCues(cues: BratCue[], length: number): BratCue[] {
  const sorted = cues
    .map((c) => ({ text: c.text.toLowerCase().trim(), start: Math.max(0, Math.min(length, c.start)), end: Math.max(0, Math.min(length, c.end)) }))
    .filter((c) => c.text && c.end > c.start)
    .sort((a, b) => a.start - b.start);
  for (let i = 0; i < sorted.length - 1; i++) { const a = sorted[i], b = sorted[i + 1]; if (a && b) a.end = Math.min(a.end, b.start); }
  return sorted.filter((c) => c.end - c.start >= 0.05);
}

/** Fallback when AI is unavailable: one or two words per beat. */
export function fallbackCues(lyrics: string, beats: number[], length: number): BratCue[] {
  const words = lyricWords(lyrics);
  if (!words.length || length <= 0) return [];
  const per = Math.max(1, Math.ceil(words.length / Math.max(1, beats.length)));
  const starts = beats.length ? [...beats] : Array.from({ length: Math.ceil(words.length / per) }, (_, i) => (i * length) / Math.ceil(words.length / per));
  const cues: BratCue[] = [];
  for (let i = 0, b = 0; i < words.length && b < starts.length; i += per, b++) {
    cues.push({ text: words.slice(i, i + per).join(" "), start: starts[b] ?? 0, end: starts[b + 1] ?? length });
  }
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

export function cueAt(cues: BratCue[], time: number) {
  return cues.find((c) => time >= c.start && time < c.end)?.text ?? "";
}
