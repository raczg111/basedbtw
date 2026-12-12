import { lyricWords, type BratCue } from "./bratify";

/**
 * Reading whatever a speech model answered.
 *
 * The Lovable gateway forces JSON transcription output, and most models answer with plain
 * `text` only - no word clock. Some answers do carry words with timestamps (the shapes below);
 * those are worth using as a rough clock. Everything here is pure so it can be tested without
 * a network call, and a missing clock is never invented.
 */

export type TimedWord = { word: string; start: number; end: number };

const MAX_WORDS = 2000;

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

function firstNumber(source: Record<string, unknown>, keys: string[]): number | undefined {
  for (const key of keys) {
    const raw = source[key];
    if (typeof raw === "number" && Number.isFinite(raw)) return raw;
    if (typeof raw === "string" && raw.trim() && Number.isFinite(Number(raw))) return Number(raw);
  }
  return undefined;
}

function firstString(source: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const raw = source[key];
    if (typeof raw === "string") return raw;
  }
  return "";
}

/** The plain transcript, from a string answer or the usual `text` field. */
export function readTranscript(payload: unknown): string {
  if (typeof payload === "string") return payload.trim();
  const record = asRecord(payload);
  if (!record) return "";
  return firstString(record, ["text", "transcript"]).trim();
}

/**
 * Word timestamps when the model really returned them. Recognises `words` / `segments` arrays,
 * `startOffset`-style keys and plain `start`/`end` seconds; anything without a sane, rising
 * clock is dropped rather than guessed.
 */
export function readTimedWords(payload: unknown): TimedWord[] {
  const record = asRecord(payload);
  if (!record) return [];
  const lists = [record["words"], record["segments"]].filter(Array.isArray) as unknown[][];
  const words: TimedWord[] = [];
  for (const list of lists) {
    for (const item of list) {
      const entry = asRecord(item);
      if (!entry) continue;
      const word = firstString(entry, ["word", "text"]).trim();
      const start = firstNumber(entry, ["startOffset", "start", "startTime", "from"]);
      const end = firstNumber(entry, ["endOffset", "end", "endTime", "to"]);
      if (!word || start === undefined || end === undefined) continue;
      if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
      // A model may time a whole phrase rather than a word; share its span between the words in it.
      const parts = word.split(/\s+/).filter(Boolean);
      const piece = (end - start) / Math.max(1, parts.length);
      for (let i = 0; i < parts.length; i++) {
        words.push({
          word: parts[i] ?? word,
          start: start + piece * i,
          end: start + piece * (i + 1),
        });
        if (words.length >= MAX_WORDS) break;
      }
      if (words.length >= MAX_WORDS) break;
    }
    if (words.length) break;
  }
  return words;
}

/** The transcript split into comparable words, capped so a runaway answer cannot flood the UI. */
export function transcriptWords(text: string): string[] {
  return lyricWords(text).slice(0, MAX_WORDS);
}

function comparable(word: string) {
  return word.toLowerCase().replace(/[^a-z0-9']/g, "");
}

function similarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 3;
  if (a.startsWith(b) || b.startsWith(a)) return 2;
  if (a.includes(b) || b.includes(a)) return 1;
  return -2;
}

/**
 * Puts the user's lyric words on the model's word clock. A word is matched in order (an LCS, so a
 * skipped or extra word never shifts the rest); unmatched lyric words cannot be timed, so they are
 * left out rather than guessed. Each word ends where the next timed word starts.
 */
export function alignLyricsToAsrWords(lyrics: string, asrWords: TimedWord[], clipLength: number): BratCue[] {
  const words = lyricWords(lyrics).slice(0, MAX_WORDS);
  const heard = asrWords
    .map((word) => ({ ...word, norm: comparable(word.word) }))
    .filter((word) => word.norm);
  if (!words.length || !heard.length || !(clipLength > 0)) return [];

  const n = words.length;
  const m = heard.length;
  const score: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(Number.NEGATIVE_INFINITY));
  const from: { i: number; j: number; matched: boolean }[][] = Array.from({ length: n + 1 }, () =>
    new Array(m + 1).fill(null).map(() => ({ i: 0, j: 0, matched: false })),
  );
  score[0]![0] = 0;

  for (let i = 0; i <= n; i++) {
    for (let j = 0; j <= m; j++) {
      const current = score[i]?.[j] ?? Number.NEGATIVE_INFINITY;
      if (!Number.isFinite(current)) continue;
      if (i < n && current > (score[i + 1]?.[j] ?? Number.NEGATIVE_INFINITY)) {
        score[i + 1]![j] = current;
        from[i + 1]![j] = { i, j, matched: false };
      }
      if (j < m && current > (score[i]?.[j + 1] ?? Number.NEGATIVE_INFINITY)) {
        score[i]![j + 1] = current;
        from[i]![j + 1] = { i, j, matched: false };
      }
      if (i < n && j < m) {
        const lyric = comparable(words[i] ?? "");
        const heardWord = heard[j]?.norm ?? "";
        const next = current + similarity(lyric, heardWord);
        if (lyric && next > (score[i + 1]?.[j + 1] ?? Number.NEGATIVE_INFINITY)) {
          score[i + 1]![j + 1] = next;
          from[i + 1]![j + 1] = { i, j, matched: true };
        }
      }
    }
  }

  const matched: { word: string; start: number; end: number }[] = [];
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    const step = from[i]?.[j];
    if (!step) break;
    if (step.matched) {
      const word = words[step.i];
      const heardWord = heard[step.j];
      if (word && heardWord) matched.push({ word, start: heardWord.start, end: heardWord.end });
    }
    i = step.i;
    j = step.j;
  }
  matched.reverse();

  const cues: BratCue[] = [];
  for (let k = 0; k < matched.length; k++) {
    const item = matched[k];
    if (!item) continue;
    const start = Math.max(0, Math.min(clipLength, item.start));
    const nextStart = Math.max(start, Math.min(clipLength, matched[k + 1]?.start ?? clipLength));
    const end = Math.max(start + 0.06, Math.min(clipLength, nextStart));
    if (end <= start) continue;
    cues.push({ text: item.word, start, end });
  }
  return cues;
}
