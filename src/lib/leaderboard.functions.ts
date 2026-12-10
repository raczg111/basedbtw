import { createServerFn } from "@tanstack/react-start";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Database } from "@/integrations/supabase/types";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { leaderboardSearchInput } from "./leaderboard-search";

export const searchLeaderboard = createServerFn({ method: "GET" })
  .inputValidator(leaderboardSearchInput)
  .handler(async ({ data }) => {
    const { searchPublishedLeaderboard } = await import("./leaderboard-search.server");
    return searchPublishedLeaderboard(data.query, data.offset);
  });

export const indexLeaderboardTrack = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ trackId: z.string().uuid() }))
  .handler(async ({ data, context }) => {
    const track = await context.supabase.from("published_tracks").select("id,title,artist").eq("id", data.trackId).eq("owner_id", context.userId).maybeSingle();
    if (track.error || !track.data) throw new Error("This track is not available for indexing.");
    try {
      const { indexPublishedTracks } = await import("./leaderboard-search.server");
      await indexPublishedTracks([track.data]);
      return { indexed: true };
    } catch {
      return { indexed: false };
    }
  });

// Public SSR reads use a fresh publishable client, never privileged access.
export const readLeaderboard = createServerFn({ method: "GET" })
  .inputValidator(z.object({ offset: z.number().int().min(0).max(100000) }))
  .handler(async ({ data }) => {
    const url = process.env['SUPABASE_URL'];
    const key = process.env['SUPABASE_PUBLISHABLE_KEY'];
    if (!url || !key) throw new Error("The leaderboard is unavailable. Try again shortly.");
    const client = createClient<Database>(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: (input, init) => {
        const headers = new Headers(init?.headers);
        if (key.startsWith("sb_") && headers.get("Authorization") === `Bearer ${key}`) headers.delete("Authorization");
        headers.set("apikey", key);
        return fetch(input, { ...init, headers });
      } },
    });
    const result = await client.rpc("song_leaderboard", { page_offset: data.offset });
    if (result.error) throw new Error("The leaderboard couldn't load. Please try again.");
    return result.data;
  });

// Published audio is private storage; only tracks listed on the leaderboard get a short-lived link.
export const trackAudioUrl = createServerFn({ method: "POST" })
  .inputValidator(z.object({ trackId: z.string().uuid() }))
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const track = await supabaseAdmin.from("published_tracks").select("storage_path").eq("id", data.trackId).maybeSingle();
    if (track.error || !track.data) throw new Error("This track is no longer available.");
    const signed = await supabaseAdmin.storage.from("community-audio").createSignedUrl(track.data.storage_path, 3600);
    if (signed.error || !signed.data?.signedUrl) throw new Error("This track couldn't play. Please try again.");
    return { url: signed.data.signedUrl };
  });
