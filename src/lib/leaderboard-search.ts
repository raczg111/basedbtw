import { z } from "zod";

export const leaderboardSearchInput = z.object({
  query: z.string().trim().min(2).max(100),
  offset: z.number().int().min(0).max(100000),
});

export function searchContent(track: { title: string; artist: string }) {
  return `${track.title}\n${track.artist}`;
}

export function embeddingVector(value: unknown): number[] {
  return z.array(z.number().finite()).length(3072).parse(value);
}