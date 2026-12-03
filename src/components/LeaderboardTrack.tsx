import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowUp, ArrowDown, Play, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "./ui/button";
import { useCommunityAuth } from "./CommunityAuth";
import { castVote, removeTrack } from "@/lib/leaderboard";
import { AUDIO_BUCKET } from "@/lib/leaderboard-rules";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";

type Track = Database["public"]["Functions"]["song_leaderboard"]["Returns"][number];
export function LeaderboardTrack({ track, rank }: { track: Track; rank: number }) {
  const { user, askSignIn } = useCommunityAuth();
  const client = useQueryClient();
  const [url, setUrl] = useState("");
  const [loading, setLoading] = useState(false);
  const refresh = () => client.invalidateQueries({ queryKey: ["leaderboard"] });
  const vote = useMutation({ mutationFn: (value: -1 | 1) => castVote(track.id, track.my_vote, value), onSuccess: refresh, onError: (error) => toast.error(error.message) });
  const remove = useMutation({ mutationFn: () => removeTrack(track.id, track.storage_path), onSuccess: refresh, onError: (error) => toast.error(error.message) });
  const play = async () => {
    setLoading(true);
    try {
      const result = await supabase.storage.from(AUDIO_BUCKET).createSignedUrl(track.storage_path, 3600);
      if (result.error || !result.data?.signedUrl) throw new Error("This track couldn't play. Please try again.");
      setUrl(result.data.signedUrl);
    } catch (error) { toast.error(error instanceof Error ? error.message : "Playback failed."); }
    finally { setLoading(false); }
  };
  return <li className="grid grid-cols-[32px_minmax(0,1fr)_auto] items-center gap-3 py-5">
    <span className="text-center font-mono text-muted-foreground">{rank}</span>
    <div className="min-w-0"><h2 className="break-words text-lg font-bold">{track.title}</h2><p className="break-words text-sm text-muted-foreground">{track.artist} · {track.kind}</p></div>
    <div className="flex items-center gap-1">
      <Button size="icon" variant={track.my_vote === 1 ? "default" : "ghost"} aria-label={`Upvote ${track.title}`} aria-pressed={track.my_vote === 1} title="Upvote" disabled={vote.isPending} onClick={() => user ? vote.mutate(1) : askSignIn()}><ArrowUp /></Button>
      <span className="w-8 text-center font-mono font-bold text-primary" aria-label="Vote score">{track.score}</span>
      <Button size="icon" variant={track.my_vote === -1 ? "destructive" : "ghost"} aria-label={`Downvote ${track.title}`} aria-pressed={track.my_vote === -1} title="Downvote" disabled={vote.isPending} onClick={() => user ? vote.mutate(-1) : askSignIn()}><ArrowDown /></Button>
    </div>
    <div className="col-start-2 col-end-4 flex flex-wrap items-center gap-3">
      {url ? <audio src={url} controls autoPlay className="h-10 w-full max-w-md" aria-label={`Listen to ${track.title}`} /> : <Button variant="outline" disabled={loading} onClick={() => void play()}><Play />{loading ? "Loading…" : "Listen"}</Button>}
      <span className="text-xs text-muted-foreground">{track.upvotes} up · {track.downvotes} down</span>
      {track.is_owner && <Button variant="ghost" size="icon" title="Remove track" aria-label={`Remove ${track.title}`} disabled={remove.isPending} onClick={() => { if (window.confirm("Remove this track from the leaderboard?")) remove.mutate(); }}><Trash2 /></Button>}
    </div>
  </li>;
}