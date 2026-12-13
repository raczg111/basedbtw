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
    if (typeof raw === "string") {
      const text = raw.trim().replace(/s$/, "");
      if (text && Number.isFinite(Number(text))) return Number(text);
    }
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
  if (!a || !b) return -1;
  if (a === b) return 3;
  return Math.min(a.length, b.length) >= 3 && (a.startsWith(b) || b.startsWith(a)) ? 2 : -1;
}

/**
 * Puts the user's lyric words on the model's word clock. The heard words are located as one
 * stretch anywhere in the lyrics (local alignment), so a whole song can stay pasted. Times come
 * from the model; only a word it missed between two heard ones is placed by sharing their time.
 */
export function alignLyricsToAsrWords(
  lyrics: string,
  asrWords: TimedWord[],
  clipLength: number,
): BratCue[] {
  const words = lyricWords(lyrics).slice(0, MAX_WORDS);
  const heard = asrWords
    .map((word) => ({ ...word, norm: comparable(word.word) }))
    .filter((word) => word.norm);
  if (!words.length || !heard.length || !(clipLength > 0)) return [];

  // Smith-Waterman; each cell remembers its matched (lyric, heard) pairs as a linked list.
  type Pair = { i: number; j: number; previous: Pair | null };
  type Cell = { score: number; pairs: Pair | null };
  const none: Cell = { score: 0, pairs: null };
  let row: Cell[] = [];
  let best = none;
  words.forEach((word, i) => {
    const lyric = comparable(word);
    const next: Cell[] = [];
    heard.forEach((said, j) => {
      const match = similarity(lyric, said.norm);
      const diagonal = row[j - 1] ?? none;
      let cell: Cell = {
        score: diagonal.score + match,
        pairs: match > 0 ? { i, j, previous: diagonal.pairs } : diagonal.pairs,
      };
      for (const from of [row[j] ?? none, next[j - 1] ?? none])
        if (from.score - 1 > cell.score) cell = { score: from.score - 1, pairs: from.pairs };
      if (cell.score <= 0) cell = none;
      next.push(cell);
      if (cell.score > best.score) best = cell;
    });
    row = next;
  });

  const pairs: Pair[] = [];
  for (let pair = best.pairs; pair; pair = pair.previous) pairs.unshift(pair);
  // A couple of chance matches in a long transcript are not the same song.
  if (
    pairs.length < Math.max(Math.min(2, heard.length, words.length), Math.ceil(heard.length * 0.4))
  )
    return [];

  const placed: { text: string; start: number; end: number }[] = [];
  pairs.forEach((pair, k) => {
    const said = heard[pair.j]!;
    const after = pairs[k + 1];
    const group = words.slice(pair.i, after ? after.i : pair.i + 1);
    if (group.length === 1)
      return void placed.push({ text: group[0]!, start: said.start, end: said.end });
    const until = Math.max(said.end, heard[after!.j]!.start);
    const total = group.reduce((sum, word) => sum + word.length, 0);
    let before = 0;
    for (const text of group) {
      const start = said.start + ((until - said.start) * before) / total;
      before += text.length;
      placed.push({ text, start, end: said.start + ((until - said.start) * before) / total });
    }
  });

  const cues: BratCue[] = [];
  placed.forEach((item, k) => {
    const start = Math.max(0, Math.min(clipLength, item.start));
    const next = placed[k + 1]?.start;
    // Models end words early, so hold each one until the next; only a real break blanks the screen.
    const stop = next !== undefined && next - item.end < 2 ? next : item.end + 0.5;
    const end = Math.min(clipLength, Math.max(start + 0.06, stop));
    if (end > start) cues.push({ text: item.text, start, end });
  });
  return cues;
}
