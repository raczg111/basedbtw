import { GatewayError, transcribeAudio } from "@lovable.dev/ai-gateway";
import type { BratCue } from "./bratify";
import { alignLyricsToAsrWords, readTimedWords, readTranscript, transcriptWords } from "./bratify-asr";

/** The gateway's speech-to-text model. It hears the singer; the browser owns the precise clock. */
const TRANSCRIBE_MODEL = "google/gemini-3.5-transcribe" as const;

export type AiAlignInput = {
  lyrics: string;
  length: number;
  onsets: number[];
  /** Base64 16 kHz mono WAV of the clip. */
  audio?: string | undefined;
};

export type AiAlignResult = {
  /** Words on a real model clock - only when the model actually returned timestamps. */
  cues: BratCue[];
  ai: boolean;
  /** The model heard singing, even when it could not time it. */
  heard: boolean;
  /** The words it heard, in order, for the local drift-correcting aligner. */
  words: string[];
  /** True when `cues` carries a usable model clock instead of the words alone. */
  timed: boolean;
};

const EMPTY: AiAlignResult = { cues: [], ai: false, heard: false, words: [], timed: false };

/** Convert base64 WAV to Blob for the transcription API. */
function base64WavToBlob(base64: string): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: "audio/wav" });
}

/**
 * Listens to the selected clip.
 *
 * The model's job is to say WHAT is sung, not WHEN: gateways commonly return a plain transcript
 * with no word clock. When a clock does come back it is passed on as a rough prior and the browser
 * pulls it onto real sung attacks. When it does not, the heard words are passed on and the browser
 * times them from the audio. Nothing here ever fabricates timing.
 */
export async function aiAlignLyrics({ lyrics, length, audio }: AiAlignInput): Promise<AiAlignResult> {
  if (!audio) return EMPTY;

  try {
    const response = await transcribeAudio({
      model: TRANSCRIBE_MODEL,
      file: base64WavToBlob(audio),
      language: "en",
    });

    const timedWords = readTimedWords(response);
    const words = transcriptWords(readTranscript(response));
    const cues = timedWords.length ? alignLyricsToAsrWords(lyrics, timedWords, length) : [];
    const timed = cues.length > 0;
    return {
      cues,
      ai: words.length > 0 || timedWords.length > 0,
      heard: true,
      words: words.length ? words : timedWords.map((word) => word.word),
      timed,
    };
  } catch (error) {
    if (error instanceof GatewayError) {
      console.warn("Bratify transcription failed", error.code, error.ids);
    } else {
      console.warn("Bratify transcription error", error);
    }
    return EMPTY;
  }
}
