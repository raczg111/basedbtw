import { queryOptions } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { readLeaderboard, searchLeaderboard } from "./leaderboard.functions";
import type { Database } from "@/integrations/supabase/types";
import { AUDIO_BUCKET, nextVote, validatePublish, type TrackKind } from "./leaderboard-rules";

export const publicLeaderboardOptions = (offset = 0, query = "") => queryOptions({
  queryKey: ["leaderboard", "public", offset, query],
  queryFn: async () => query.length >= 2
    ? searchLeaderboard({ data: { offset, query } })
    : { tracks: await readLeaderboard({ data: { offset } }), aiAvailable: true },
  staleTime: query ? 300000 : 10000,
  retry: false,
});
type Track = Database["public"]["Functions"]["song_leaderboard"]["Returns"][number];
export const personalLeaderboardOptions = (userId: string | undefined, tracks: Track[]) => queryOptions({
  queryKey: ["leaderboard", "personal", userId, tracks],
  enabled: Boolean(userId),
  queryFn: async () => {
    if (!userId || !tracks.length) return tracks;
    const ids = tracks.map((track) => track.id);
    const [votes, owned] = await Promise.all([
      supabase.from("track_votes").select("track_id,value").eq("user_id", userId).in("track_id", ids),
      supabase.from("published_tracks").select("id").eq("owner_id", userId).in("id", ids),
    ]);
    if (votes.error || owned.error) throw new Error("Your votes couldn't load. Please refresh.");
    return tracks.map((track) => ({ ...track,
      my_vote: votes.data.find((vote) => vote.track_id === track.id)?.value ?? 0,
      is_owner: owned.data.some((row) => row.id === track.id),
    }));
  },
  staleTime: 10000,
});
export async function publishAudio(blob: Blob, filename: string, title: string, artist: string, kind: TrackKind) {
  validatePublish(title, artist, blob.size);
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Sign in to publish your track.");
  const ext = filename.split(".").pop()?.replace(/[^a-z0-9]/gi, "") || "mp3";
  const path = `${user.id}/${crypto.randomUUID()}.${ext}`;
  const upload = await supabase.storage.from(AUDIO_BUCKET).upload(path, blob, { contentType: blob.type || "audio/mpeg", upsert: false });
  if (upload.error) throw new Error("Audio upload failed. Check your connection and try again.");
  const result = await supabase.from("published_tracks").insert({ title: title.trim(), artist: artist.trim(), kind, storage_path: path }).select("id").single();
  if (result.error) {
    await supabase.storage.from(AUDIO_BUCKET).remove([path]);
    throw new Error("Your track couldn't be published. Please try again.");
  }
  return result.data.id;
}
export async function castVote(trackId: string, current: number, clicked: -1 | 1) {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Sign in to vote.");
  const value = nextVote(current, clicked);
  const result = value === 0
    ? await supabase.from("track_votes").delete().eq("track_id", trackId).eq("user_id", user.id)
    : await supabase.from("track_votes").upsert({ track_id: trackId, user_id: user.id, value }, { onConflict: "track_id,user_id" });
  if (result.error) throw new Error("Your vote couldn't be saved. Please try again.");
}
export async function removeTrack(id: string, path: string) {
  const result = await supabase.from("published_tracks").delete().eq("id", id).select("id");
  if (result.error || !result.data?.length) throw new Error("This track couldn't be removed.");
  await supabase.storage.from(AUDIO_BUCKET).remove([path]);
}
