import { streamResponse, GatewayError } from "@lovable.dev/ai-gateway";
import { z } from "zod";

const cueSchema = z.object({
  cues: z.array(z.object({ text: z.string(), start: z.number(), end: z.number() })),
});

export async function aiAlignLyrics(lyrics: string, length: number, beats: number[]) {
  const prompt = `You make "brat" style lyric videos (lowercase words flashing on a plain background).
Clip length: ${length.toFixed(2)} seconds. Detected sung word attack times (seconds): ${beats.join(", ") || "none"}.
Lyrics:\n${lyrics}\n
Split the lyrics, in order, into short flashes of 1-4 words. Start every flash exactly on one of the given attack times so the words land when the singer sings them, give stronger attacks to stressed words, and end each flash when the next starts (or at the clip end). Fit as many lyrics as naturally fit inside the clip; never invent words. Return JSON only.`;
  try {
    const stream = await streamResponse({
      model: "openai/gpt-6-astra",
      input: prompt,
      text: {
        format: {
          type: "json_schema",
          name: "brat_cues",
          strict: true,
          schema: {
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
          },
        },
      },
    });
    let text = "";
    for await (const event of stream)
      if (event.type === "response.output_text.delta") text += event.delta;
    return { cues: cueSchema.parse(JSON.parse(text)).cues, ai: true };
  } catch (error) {
    if (error instanceof GatewayError) console.warn("Bratify AI failed", error.code, error.ids);
    else console.warn("Bratify AI returned invalid output");
    return { cues: [], ai: false };
  }
}
