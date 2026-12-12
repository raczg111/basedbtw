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
          middle: { type: "number" },
          end: { type: "number" },
        },
      },
    },
  },
} as const;

const timingRules = (length: number) =>
  `Return ONE cue per WORD in the exact order of the lyrics. Each cue MUST have FOUR fields:
- "text": the single lowercase word
- "start": exact second the vowel begins (onset), 3 decimals
- "middle": exact second of the vowel peak/nucleus, 3 decimals
- "end": exact second the word ends (next word's start, or clip end), 3 decimals

Times in seconds from 0 to ${length.toFixed(2)}. The "middle" MUST fall between "start" and "end". Do NOT group words. Do NOT invent words. Skip any lyric line not sung in this clip. Leave instrumental gaps with NO cues. Reply with JSON only.`;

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

${timingRules(length)} HARD RULE: Each word's "start" MUST match the corresponding onset above. Word 0 starts at onset 0, word 1 at onset 1, etc. If there are more words than onsets, distribute the remaining words evenly after the last onset. If fewer words, stop early. The "end" of each word = "start" of the next word (or clip end for the last). "middle" = halfway between start and end. Do NOT delay words — start exactly at the onset. Return JSON only.`;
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
  const prompt = `You are a FORCED ALIGNER for karaoke. The attached 16 kHz mono WAV is the EXACT ${length.toFixed(2)}s clip that will be posted.

YOUR TASK: Transcribe the singing with MILLSECOND PRECISION, then map each transcribed word to the user's lyrics in order.

LYRICS (${words.length} words, in order):
${lyrics}

=== PASS 1: TRANSCRIBE WHAT YOU HEAR ===
Listen to the ENTIRE clip from start to finish. For EACH WORD the singer actually sings in this clip, write down:
- The word text
- Onset (start): the INSTANT the vowel begins
- Nucleus (middle): the PEAK of the vowel
- Offset (end): the INSTANT the word finishes (consonant release or next word's onset)

Be EXTREMELY PRECISE. Use 3 decimal places (milliseconds). Do this for the FULL clip duration — do not lose accuracy after the first few seconds.

=== PASS 2: ALIGN TO USER LYRICS ===
Walk through the user's lyrics IN ORDER. For each lyric word:
1. Find the corresponding sung word from your transcription
2. Assign that word's onset→middle→offset as start→middle→end
3. If the singer SKIPS a lyric word, OMIT that cue entirely
4. If the singer sings EXTRA words not in the lyrics, IGNORE them
5. Each cue's "end" = next cue's "start" (or clip end for last)

${timingRules(length)} CRITICAL RULES:
- Do NOT guess — only use what you HEAR in the audio
- Be EARLY, not late: "start" = instant vowel begins (onset)
- MAINTAIN PRECISION THROUGHOUT THE ENTIRE CLIP — do not drift
- If the vocal is buried/unclear at any point, return {"cues": []} rather than guessing
- The "middle" timestamp is your ANCHOR — it proves you actually heard the vowel nucleus
- Reply with JSON only.`;
  const completion = await generateChatCompletion({
    model: "google/gemini-3.7-flash",
    messages: [
      {
        role: "system",
        content:
          "You are a forced-aligner for karaoke. Transcribe singing with millisecond onset/nucleus/offset precision, then map to provided lyrics. One word per cue with start/middle/end. JSON only.",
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
    // Verify middle timestamps are valid (start < middle < end)
    const validCues = cues.filter((c) => c.start < (c as any).middle && (c as any).middle < c.end);
    if (validCues.length !== cues.length) {
      console.warn(`Bratify AI: ${cues.length - validCues.length} cues had invalid middle timestamps, dropping`);
    }
    return { cues: validCues, ai: true, heard: true };
  } catch (error) {
    if (error instanceof GatewayError) console.warn("Bratify AI failed", error.code, error.ids);
    else console.warn("Bratify AI returned invalid output");
    return { cues: [], ai: false, heard: false };
  }
}