import { GatewayError, generateChatCompletion, streamResponse } from "@lovable.dev/ai-gateway";
import { parseAiCues } from "./bratify";

const cueJsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["cues"],
  properties: {
    cues: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["text", "start", "end"],
        properties: {
          text: { type: "string" },
          start: { type: "number" },
          end: { type: "number" },
        },
      },
    },
  },
} as const;

const timingRules = (length: number) =>
  `Return ONE cue per WORD in the exact order of the lyrics. Each cue: {"text": "word", "start": seconds, "end": seconds}. The "end" of each word equals the "start" of the next word — the flash lasts exactly as long as the singer sings it. Times in seconds from 0 to ${length.toFixed(2)}. Do NOT group words. Do NOT invent words. Skip any lyric line not sung in this clip. Leave instrumental gaps with NO cues. Reply with JSON only.`;

export type AiAlignInput = {
  lyrics: string;
  length: number;
  onsets: number[];
  /** Base64 16 kHz mono WAV of the clip; when present the model hears the actual vocal. */
  audio?: string | undefined;
};

/** Text-only fallback: model places each word on the browser's detected attack times. */
async function guessCues(lyrics: string, length: number, onsets: number[]) {
  const words = lyrics.toLowerCase().split(/\s+/).filter(Boolean);
  const prompt = `You make "brat" style lyric videos: ONE lowercase word per flash, frame-accurate.
Clip length: ${length.toFixed(2)}s. Browser detected these SUNG WORD ATTACKS (onsets) in seconds:
${onsets.length ? onsets.map((t, i) => `${i}: ${t.toFixed(3)}`).join("\n") : "NONE"}

Lyrics (${words.length} words):
${lyrics}

${timingRules(length)} HARD RULE: Each word's "start" MUST match the corresponding onset above. Word 0 starts at onset 0, word 1 at onset 1, etc. If there are more words than onsets, distribute the remaining words evenly after the last onset. If fewer words, stop early. The "end" of each word = "start" of the next word (or clip end for the last). Do NOT delay words — start exactly at the onset. Return JSON only.`;
  const stream = await streamResponse({
    model: "openai/gpt-6-astra",
    input: prompt,
    text: {
      format: {
        type: "json_schema",
        name: "brat_cues",
        strict: true,
        schema: cueJsonSchema,
      },
    },
  });
  let text = "";
  for await (const event of stream)
    if (event.type === "response.output_text.delta") text += event.delta;
  return text;
}

/** The real detector: the model listens to the clip and transcribes with precise timestamps. */
async function listenCues(lyrics: string, length: number, onsets: number[], audio: string) {
  const words = lyrics.toLowerCase().split(/\s+/).filter(Boolean);
  const prompt = `You are timing a "brat" lyric video. The attached 16 kHz mono WAV is the EXACT ${length.toFixed(2)}s clip that will be posted.

Your task: TRANSCRIBE the vocal with WORD-LEVEL timestamps, then map each transcribed word to the user's lyrics in order.

LYRICS (${words.length} words, in order):
${lyrics}

STEP 1 — Listen and transcribe: For each word you HEAR the singer sing in this clip, note its exact start and end time (seconds, 3 decimals). Only include words actually sung in this clip.

STEP 2 — Align to lyrics: Walk through the user's lyrics in order. For each lyric word, assign the start/end of the corresponding sung word you transcribed. If the singer skips a lyric word, omit that cue. If the singer sings extra words not in the lyrics, ignore them. Each cue's "end" = next cue's "start". The last word ends at the clip end or when singing stops.

${timingRules(length)} CRITICAL:
- Do NOT guess — only use what you HEAR in the audio.
- Be EARLY, not late: a word's "start" is the instant the vowel begins (onset), not after.
- If the vocal is buried/unclear, return {"cues": []} rather than guessing.
- Reply with JSON only.`;
  const completion = await generateChatCompletion({
    model: "google/gemini-3.7-flash",
    messages: [
      {
        role: "system",
        content:
          "You are a forced-aligner for karaoke. Transcribe singing with millisecond onset/offset precision, then map to provided lyrics. One word per cue. JSON only.",
      },
      {
        role: "user",
        content: [
          { type: "input_audio", input_audio: { data: audio, format: "wav" } },
          { type: "text", text: prompt },
        ],
      },
    ],
  });
  return completion.choices?.[0]?.message?.content ?? "";
}

export async function aiAlignLyrics({ lyrics, length, onsets, audio }: AiAlignInput) {
  try {
    const text = audio
      ? await listenCues(lyrics, length, onsets, audio)
      : await guessCues(lyrics, length, onsets);
    const cues = parseAiCues(text, length);
    if (cues === null) {
      console.warn("Bratify AI returned unreadable cues");
      return { cues: [], ai: false, heard: false };
    }
    if (!cues.length) {
      console.warn("Bratify AI heard no sung words in the clip");
      return { cues: [], ai: false, heard: true };
    }
    return { cues, ai: true, heard: true };
  } catch (error) {
    if (error instanceof GatewayError) console.warn("Bratify AI failed", error.code, error.ids);
    else console.warn("Bratify AI returned invalid output");
    return { cues: [], ai: false, heard: false };
  }
}