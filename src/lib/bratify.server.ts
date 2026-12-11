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
  `Split the lyrics, in order, into short flashes of 1-4 words. Never invent words. Start every flash exactly when the singer sings it and end it when the next flash starts (the last one at the clip end). Leave instrumental gaps with no flash at all. Every time is in seconds from 0 to ${length.toFixed(2)} (the start of the clip).`;

export type AiAlignInput = {
  lyrics: string;
  length: number;
  onsets: number[];
  /** Base64 16 kHz mono WAV of the clip; when present the model hears the actual vocal. */
  audio?: string | undefined;
};

/** Text-only fallback: a model places the words on the attack times the browser detected. */
async function guessCues(lyrics: string, length: number, onsets: number[]) {
  const prompt = `You make "brat" style lyric videos (lowercase words flashing on a plain background).
Clip length: ${length.toFixed(2)} seconds. Detected sung word attack times (seconds): ${onsets.join(", ") || "none"}.
Lyrics:
${lyrics}

${timingRules(length)} Prefer the given attack times so the words land when the singer sings them, and give stronger attacks to stressed words. Return JSON only.`;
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
  const prompt = `You are timing a "brat" style lyric video: lowercase words flash on a plain background.
The attached audio is the exact clip that will be posted. It is ${length.toFixed(2)} seconds long and starts at the clip start.
The user's lyrics, in order, are:
${lyrics}

${timingRules(length)} Use the vocal you hear, not the drums: only show words the singer actually sings inside this clip, and drop any lyric line that is never sung in it. Rough energy onsets from the mix (seconds, hints only): ${onsets.join(", ") || "none"}. If the vocal cannot be heard at all, return {"cues": []}. Reply with JSON only.`;
  const completion = await generateChatCompletion({
    model: "google/gemini-3.7-flash",
    messages: [
      {
        role: "system",
        content:
          "You transcribe singing and time karaoke lyrics. Reply with a JSON object only, no commentary.",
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
