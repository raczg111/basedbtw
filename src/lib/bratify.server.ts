import { GatewayError, transcribeAudio } from "@lovable.dev/ai-gateway";
import { parseAiCues } from "./bratify";

/** Transcription model for vocal activity detection. */
const TRANSCRIBE_MODEL = "google/gemini-3.5-transcribe" as const;

export type AiAlignInput = {
  lyrics: string;
  length: number;
  onsets: number[];
  /** Base64 16 kHz mono WAV of the clip. */
  audio?: string | undefined;
};

export type AiAlignResult = {
  cues: import("./bratify").BratCue[];
  ai: boolean;
  heard: boolean;
};

/** Convert base64 WAV to Blob for the transcription API. */
function base64WavToBlob(base64: string): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: "audio/wav" });
}

/** Get vocal segments from ASR - when is someone singing, roughly how many words. */
async function getVocalSegmentsFromASR(audio: string): Promise<{ start: number; end: number; wordCount: number }[]> {
  const blob = base64WavToBlob(audio);
  const response = await transcribeAudio({
    model: TRANSCRIBE_MODEL,
    file: blob,
    language: "en",
  });

  const data = response as any;
  const words = data?.words ?? [];
  if (!words.length) return [];

  // Group words into contiguous segments (gap < 0.5s = same segment)
  const segments: { start: number; end: number; wordCount: number }[] = [];
  let currentStart = parseFloat(words[0].startOffset ?? "0");
  let currentEnd = parseFloat(words[0].endOffset ?? "0");
  let count = 1;

  for (let i = 1; i < words.length; i++) {
    const start = parseFloat(words[i].startOffset ?? "0");
    const end = parseFloat(words[i].endOffset ?? "0");
    if (start - currentEnd < 0.5) {
      // Same segment
      currentEnd = end;
      count++;
    } else {
      // New segment
      segments.push({ start: currentStart, end: currentEnd, wordCount: count });
      currentStart = start;
      currentEnd = end;
      count = 1;
    }
  }
  segments.push({ start: currentStart, end: currentEnd, wordCount: count });
  return segments;
}

/** Distribute user's lyrics words across vocal segments proportionally, then snap to local onsets. */
function distributeLyricsToSegments(
  lyrics: string,
  segments: { start: number; end: number; wordCount: number }[],
  localOnsets: number[],
  clipLength: number,
): import("./bratify").BratCue[] {
  const lyricWords = lyrics.toLowerCase().split(/\s+/).filter(Boolean);
  if (!lyricWords.length || !segments.length) return [];

  // Total words ASR thinks were sung
  const totalAsrWords = segments.reduce((sum, s) => sum + s.wordCount, 0);
  if (totalAsrWords === 0) return [];

  const cues: import("./bratify").BratCue[] = [];
  let wordIdx = 0;

  for (const seg of segments) {
    if (wordIdx >= lyricWords.length) break;

    // How many of user's words go in this segment (proportional to ASR word count)
    const share = Math.round((lyricWords.length * seg.wordCount) / totalAsrWords);
    const count = Math.min(share, lyricWords.length - wordIdx);
    if (count <= 0) continue;

    const segWords = lyricWords.slice(wordIdx, wordIdx + count);
    wordIdx += count;

    // Find local onsets within this segment
    const segOnsets = localOnsets.filter((t) => t >= seg.start && t <= seg.end);
    const starts = segOnsets.length >= count
      ? segOnsets.slice(0, count)
      : Array.from({ length: count }, (_, i) => seg.start + ((seg.end - seg.start) * i) / count);

    for (let i = 0; i < count; i++) {
      const word = segWords[i];
      if (!word) continue;
      const start = starts[i] ?? seg.start;
      const nextStart = starts[i + 1] ?? (i === count - 1 ? seg.end : start);
      cues.push({
        text: word,
        start,
        end: nextStart,
      });
    }
  }

  // Fix ends: each word ends at next word's start (or clip end)
  for (let i = 0; i < cues.length; i++) {
    const current = cues[i];
    if (!current) continue;
    const nextStart = i + 1 < cues.length ? cues[i + 1]?.start ?? clipLength : clipLength;
    current.end = Math.min(nextStart, clipLength);
  }

  return cues;
}

/** Main AI alignment: ASR for vocal segments + local onsets for precise timing. */
export async function aiAlignLyrics({ lyrics, length, onsets, audio }: AiAlignInput): Promise<AiAlignResult> {
  if (!audio) {
    return { cues: [], ai: false, heard: false };
  }

  try {
    // 1. Get vocal segments from ASR (when is singing happening, roughly how many words)
    const segments = await getVocalSegmentsFromASR(audio);
    if (!segments.length) {
      console.warn("Bratify ASR: no vocal segments detected");
      return { cues: [], ai: false, heard: true };
    }

    // 2. Distribute user's lyrics across those segments using local onsets for precision
    const cues = distributeLyricsToSegments(lyrics, segments, onsets, length);

    if (!cues.length) {
      console.warn("Bratify: no cues generated");
      return { cues: [], ai: false, heard: true };
    }

    return { cues, ai: true, heard: true };
  } catch (error) {
    if (error instanceof GatewayError) {
      console.warn("Bratify ASR failed", error.code, error.ids);
    } else {
      console.warn("Bratify ASR error", error);
    }
    return { cues: [], ai: false, heard: false };
  }
}