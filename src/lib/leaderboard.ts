import { queryOptions } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { readLeaderboard } from "./leaderboard.functions";
import { AUDIO_BUCKET, nextVote, validatePublish, type TrackKind } from "./leaderboard-rules";

export const publicLeaderboardOptions = (offset = 0) => queryOptions({
  queryKey: ["leaderboard", "public", offset],
  queryFn: () => readLeaderboard({ data: { offset } }),
  staleTime: 10000,
});
export const personalLeaderboardOptions = (userId: string | undefined, offset = 0) => queryOptions({
  queryKey: ["leaderboard", "personal", userId, offset],
  enabled: Boolean(userId),
  queryFn: async () => {
    const result = await supabase.rpc("song_leaderboard", { page_offset: offset });
    if (result.error) throw new Error("Your votes couldn't load. Please refresh.");
    return result.data;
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
  const result = await supabase.from("published_tracks").insert({ title: title.trim(), artist: artist.trim(), kind, storage_path: path });
  if (result.error) {
    await supabase.storage.from(AUDIO_BUCKET).remove([path]);
    throw new Error("Your track couldn't be published. Please try again.");
  }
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
