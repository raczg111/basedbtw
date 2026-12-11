import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { aiAlignLyrics } from "./bratify.server";

export const alignBratLyrics = createServerFn({ method: "POST" })
  .inputValidator(z.object({
    lyrics: z.string().trim().min(1).max(4000),
    length: z.number().positive().max(30),
    beats: z.array(z.number().min(0).max(30)).max(400),
  }))
  .handler(({ data }) => aiAlignLyrics(data.lyrics, data.length, data.beats));
