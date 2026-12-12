import { GatewayError, transcribeAudio } from "@lovable.dev/ai-gateway";
import { parseAiCues } from "./bratify";

/** Transcription models available. */
const TRANSCRIBE_MODEL = "google/gemini-3.5-transcribe" as const;

export type AiAlignInput = {
  lyrics: string;
  length: number;
  onsets: number[];
  /** Base64 16 kHz mono WAV of the clip. */
  audio?: string | undefined;
};

/** Result of aligning lyrics to transcription. */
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

/** Align user lyrics to transcribed words using longest common subsequence. */
function alignLyricsToTranscription(
  lyrics: string,
  transcribedWords: { word: string; start: number; end: number }[],
  clipLength: number,
): import("./bratify").BratCue[] {
  const lyricWords = lyrics.toLowerCase().split(/\s+/).filter(Boolean);
  if (!lyricWords.length || !transcribedWords.length) return [];

  // Simple greedy alignment: walk through lyrics, find best match in transcription
  const cues: import("./bratify").BratCue[] = [];
  let transIdx = 0;

  for (let i = 0; i < lyricWords.length; i++) {
    const target = lyricWords[i];
    if (!target) continue;
    let bestIdx = -1;
    let bestScore = 0;

    // Look ahead in transcription for the best match
    for (let k = transIdx; k < Math.min(transIdx + 8, transcribedWords.length); k++) {
      const rawWord = transcribedWords[k]?.word;
      if (!rawWord) continue;
      const tw = rawWord.toLowerCase().replace(/[^\w']/g, "");
      if (!tw) continue;
      // Simple similarity: exact match > prefix match > substring
      let score = 0;
      if (tw === target) score = 3;
      else if (tw.startsWith(target) || target.startsWith(tw)) score = 2;
      else if (tw.includes(target) || target.includes(tw)) score = 1;

      if (score > bestScore) {
        bestScore = score;
        bestIdx = k;
      }
    }

    if (bestIdx >= 0 && bestScore > 0) {
      const matched = transcribedWords[bestIdx];
      if (!matched) continue;
      cues.push({
        text: target,
        start: matched.start,
        end: matched.end,
      });
      transIdx = bestIdx + 1;
    } else {
      // No match found - skip this lyric word
      console.warn(`Bratify: could not align lyric word "${target}"`);
    }
  }

  // Fix ends: each word ends at next word's start
  for (let i = 0; i < cues.length; i++) {
    const current = cues[i];
    if (!current) continue;
    const nextStart = i + 1 < cues.length ? cues[i + 1]?.start ?? clipLength : clipLength;
    current.end = Math.min(nextStart, clipLength);
  }

  return cues;
}

/** Main AI alignment: transcribe with proper ASR, then align lyrics. */
export async function aiAlignLyrics({ lyrics, length, onsets, audio }: AiAlignInput): Promise<AiAlignResult> {
  if (!audio) {
    return { cues: [], ai: false, heard: false };
  }

  try {
    const blob = base64WavToBlob(audio);

    // Call proper transcription API with word timestamps
    const response = await transcribeAudio({
      model: TRANSCRIBE_MODEL,
      file: blob,
      language: "en",
      // The gateway SDK forces JSON output and handles timestamp_granularities
    });

    const data = response as any;
    // Response structure: { text: string, words?: { word: string, startOffset: string, endOffset: string }[] }
    const words = data?.words ?? [];
    if (!words.length) {
      console.warn("Bratify ASR returned no words");
      return { cues: [], ai: false, heard: true };
    }

    // Convert to our format
    const transcribedWords = words
      .map((w: any) => ({
        word: w.word ?? "",
        start: parseFloat(w.startOffset ?? "0"),
        end: parseFloat(w.endOffset ?? "0"),
      }))
      .filter((w: any) => w.word && w.end > w.start);

    if (!transcribedWords.length) {
      console.warn("Bratify ASR returned no valid words");
      return { cues: [], ai: false, heard: true };
    }

    // Align user lyrics to transcribed words
    const cues = alignLyricsToTranscription(lyrics, transcribedWords, length);

    if (!cues.length) {
      console.warn("Bratify: no lyrics could be aligned to transcription");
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