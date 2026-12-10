import { createClient } from "@supabase/supabase-js";
import { generateEmbeddings, GatewayError } from "@lovable.dev/ai-gateway";
import type { Database } from "@/integrations/supabase/types";
import { embeddingVector, searchContent } from "./leaderboard-search";

export function createLeaderboardClient() {
  const url = process.env["SUPABASE_URL"];
  const key = process.env["SUPABASE_PUBLISHABLE_KEY"];
  if (!url || !key) throw new Error("The leaderboard is unavailable. Try again shortly.");
  return createClient<Database>(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: (input, init) => {
      const headers = new Headers(init?.headers);
      if (key.startsWith("sb_") && headers.get("Authorization") === `Bearer ${key}`) headers.delete("Authorization");
      headers.set("apikey", key);
      return fetch(input, { ...init, headers });
    } },
  });
}

export async function searchPublishedLeaderboard(query: string, offset: number) {
  let vector: number[] | undefined;
  try {
    const result = await generateEmbeddings({
      model: "google/gemini-embedding-2", input: query, encoding_format: "float",
    });
    vector = embeddingVector(result.data[0]?.embedding);
  } catch (error) {
    if (error instanceof GatewayError) console.warn("Leaderboard AI search unavailable", error.code, error.ids);
    else console.warn("Leaderboard AI search returned an invalid result");
  }
  const result = await createLeaderboardClient().rpc("search_song_leaderboard", {
    search_text: query, page_offset: offset,
    ...(vector ? { query_embedding: JSON.stringify(vector) } : {}),
  });
  if (result.error) throw new Error("Search couldn't load. Please try again.");
  return { tracks: result.data, aiAvailable: Boolean(vector) };
}

// Only called with metadata verified as publicly published, never arbitrary user text.
export async function indexPublishedTracks(tracks: { id: string; title: string; artist: string }[]) {
  if (!tracks.length) return;
  if (tracks.length > 25) throw new Error("Search indexing requires batches of up to 25 tracks.");
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const existing = await supabaseAdmin.from("leaderboard_search_index").select("track_id,content").in("track_id", tracks.map((track) => track.id));
  if (existing.error) throw new Error("Search indexing is unavailable.");
  const pending = tracks.filter((track) => !existing.data.some((row) => row.track_id === track.id && row.content === searchContent(track)));
  if (!pending.length) return;
  const result = await generateEmbeddings({
    model: "google/gemini-embedding-2", input: pending.map(searchContent), encoding_format: "float",
  });
  const rows = pending.map((track, index) => ({
    track_id: track.id, content: searchContent(track),
    embedding: JSON.stringify(embeddingVector(result.data.find((item) => item.index === index)?.embedding)),
  }));
  const saved = await supabaseAdmin.from("leaderboard_search_index").upsert(rows, { onConflict: "track_id" });
  if (saved.error) throw new Error("Search indexing couldn't finish.");
}