import { GatewayError, transcribeAudio } from "@lovable.dev/ai-gateway";
import { parseAiCues } from "./bratify";

/** Transcription model for vocal activity detection only. */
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

/** Get vocal segments from ASR - when is singing happening (start/end of phrases). */
async function getVocalSegmentsFromASR(audio: string): Promise<{ start: number; end: number }[]> {
  const blob = base64WavToBlob(audio);
  const response = await transcribeAudio({
    model: TRANSCRIBE_MODEL,
    file: blob,
    language: "en",
  });

  const data = response as any;
  const words = data?.words ?? [];
  if (!words.length) return [];

  // Group words into contiguous vocal segments (gap < 0.6s = same phrase)
  const segments: { start: number; end: number }[] = [];
  let currentStart = parseFloat(words[0].startOffset ?? "0");
  let currentEnd = parseFloat(words[0].endOffset ?? "0");

  for (let i = 1; i < words.length; i++) {
    const start = parseFloat(words[i].startOffset ?? "0");
    const end = parseFloat(words[i].endOffset ?? "0");
    if (start - currentEnd < 0.6) {
      // Same vocal phrase
      currentEnd = end;
    } else {
      // Gap - new vocal phrase
      if (currentEnd - currentStart > 0.3) { // Only keep segments > 300ms
        segments.push({ start: currentStart, end: currentEnd });
      }
      currentStart = start;
      currentEnd = end;
    }
  }
  if (currentEnd - currentStart > 0.3) {
    segments.push({ start: currentStart, end: currentEnd });
  }
  return segments;
}

/** Distribute user's lyrics words evenly across all onsets within vocal segments. */
function distributeLyricsToOnsets(
  lyrics: string,
  vocalSegments: { start: number; end: number }[],
  localOnsets: number[],
  clipLength: number,
): import("./bratify").BratCue[] {
  const lyricWords = lyrics.toLowerCase().split(/\s+/).filter(Boolean);
  if (!lyricWords.length) return [];

  // Collect all onsets that fall within vocal segments
  const vocalOnsets = localOnsets.filter((onset) =>
    vocalSegments.some((seg) => onset >= seg.start && onset <= seg.end)
  );

  if (vocalOnsets.length === 0) {
    // No onsets in vocal segments - fall back to even distribution across segments
    return distributeEvenlyAcrossSegments(lyricWords, vocalSegments, clipLength);
  }

  // If we have more words than onsets, some words share onsets (fast lyrics)
  // If fewer words, some onsets are unused
  const cues: import("./bratify").BratCue[] = [];

  for (let i = 0; i < lyricWords.length; i++) {
    const word = lyricWords[i];
    if (!word) continue;

    // Map word index to onset index (proportional)
    const onsetIdx = Math.min(
      Math.floor((i * vocalOnsets.length) / Math.max(1, lyricWords.length)),
      vocalOnsets.length - 1
    );
    const start = vocalOnsets[onsetIdx] ?? vocalSegments[0]?.start ?? 0;
    const nextOnsetIdx = i + 1 < lyricWords.length
      ? Math.min(Math.floor(((i + 1) * vocalOnsets.length) / Math.max(1, lyricWords.length)), vocalOnsets.length - 1)
      : -1;
    const nextStart = nextOnsetIdx >= 0 ? (vocalOnsets[nextOnsetIdx] ?? clipLength) : clipLength;

    cues.push({
      text: word,
      start,
      end: Math.min(nextStart, clipLength),
    });
  }

  return cues;
}

/** Fallback: distribute words evenly across vocal segments when no onsets available. */
function distributeEvenlyAcrossSegments(
  lyricWords: string[],
  segments: { start: number; end: number }[],
  clipLength: number,
): import("./bratify").BratCue[] {
  if (!segments.length) return [];

  const cues: import("./bratify").BratCue[] = [];
  const totalDuration = segments.reduce((sum, s) => sum + (s.end - s.start), 0);
  let wordIdx = 0;

  for (const seg of segments) {
    const segDuration = seg.end - seg.start;
    const wordShare = Math.round((lyricWords.length * segDuration) / totalDuration);
    const count = Math.min(wordShare, lyricWords.length - wordIdx);
    if (count <= 0) continue;

    for (let i = 0; i < count; i++) {
      const word = lyricWords[wordIdx++];
      if (!word) continue;
      const start = seg.start + (segDuration * i) / count;
      const end = seg.start + (segDuration * (i + 1)) / count;
      cues.push({ text: word, start, end: Math.min(end, clipLength) });
    }
  }

  return cues;
}

/** Main AI alignment: ASR finds vocal segments, local onsets provide precise timing. */
export async function aiAlignLyrics({ lyrics, length, onsets, audio }: AiAlignInput): Promise<AiAlignResult> {
  if (!audio) {
    return { cues: [], ai: false, heard: false };
  }

  try {
    // 1. Get vocal segments from ASR (where is singing happening)
    const segments = await getVocalSegmentsFromASR(audio);
    if (!segments.length) {
      console.warn("Bratify ASR: no vocal segments detected");
      return { cues: [], ai: false, heard: true };
    }

    // 2. Distribute user's lyrics across onsets within those segments
    const cues = distributeLyricsToOnsets(lyrics, segments, onsets, length);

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