import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { aiAlignLyrics } from "./bratify.server";

export const alignBratLyrics = createServerFn({ method: "POST" })
  .inputValidator(
    z.object({
      lyrics: z.string().trim().min(1).max(4000),
      length: z.number().positive().max(30),
      onsets: z.array(z.number().min(0).max(30)).max(400),
      /** Base64 16 kHz mono WAV of the selected clip, sent so the model hears the singer. */
      audio: z.string().max(2_200_000).optional(),
    }),
  )
  .handler(({ data }) => aiAlignLyrics(data));
