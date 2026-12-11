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
  `Return ONE cue per WORD, in the exact order of the lyrics. Each cue must be a single lowercase word with "start" and "end" in seconds (0 to ${length.toFixed(2)}). The "end" of a word is the "start" of the next word — the word lasts exactly as long as the singer sings it. Do NOT group words. Do NOT invent words. Skip any lyric line the singer does not sing in this clip. Leave instrumental gaps with no cues at all. Reply with JSON only.`;

export type AiAlignInput = {
  lyrics: string;
  length: number;
  onsets: number[];
  /** Base64 16 kHz mono WAV of the clip; when present the model hears the actual vocal. */
  audio?: string | undefined;
};

/** Text-only fallback: a model places each word on the attack times the browser detected. */
async function guessCues(lyrics: string, length: number, onsets: number[]) {
  const words = lyrics.toLowerCase().split(/\s+/).filter(Boolean);
  const prompt = `You make "brat" style lyric videos: one lowercase word per flash.
Clip length: ${length.toFixed(2)} seconds. Detected sung word attack times (seconds): ${onsets.join(", ") || "none"}.
Lyrics (${words.length} words):
${lyrics}

${timingRules(length)} Use the attack times so each word starts when the singer sings it and ends when the next word starts. Return JSON only.`;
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

/** The real detector: the model listens to the clip and reports when each word is sung. */
async function listenCues(lyrics: string, length: number, onsets: number[], audio: string) {
  const words = lyrics.toLowerCase().split(/\s+/).filter(Boolean);
  const prompt = `You are timing a "brat" style lyric video: ONE lowercase word per flash.
The attached audio is the exact clip that will be posted. It is ${length.toFixed(2)} seconds long.
The lyrics, in order (${words.length} words):
${lyrics}

${timingRules(length)} Listen to the vocal — each word's "end" must match exactly when the singer stops singing that word and the next word begins. Do not use the drums. If a lyric line isn't sung in this clip, omit it. If no vocal is audible, return {"cues": []}. Reply with JSON only.`;
  const completion = await generateChatCompletion({
    model: "google/gemini-3.7-flash",
    messages: [
      {
        role: "system",
        content:
          "You transcribe singing and time karaoke lyrics. One word per cue, precise start and end. JSON only.",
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
