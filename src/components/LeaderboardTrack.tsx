import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowUp, ArrowDown, Play, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "./ui/button";
import { useCommunityAuth } from "./CommunityAuth";
import { castVote, removeTrack } from "@/lib/leaderboard";
import { trackAudioUrl } from "@/lib/leaderboard.functions";
import { useServerFn } from "@tanstack/react-start";
import { usePlaylist } from "./PlaylistPlayer";
import { ListPlus, Check } from "lucide-react";
import type { Database } from "@/integrations/supabase/types";

type Track = Database["public"]["Functions"]["song_leaderboard"]["Returns"][number];
export function LeaderboardTrack({ track, rank }: { track: Track; rank: number }) {
  const { user, askSignIn } = useCommunityAuth();
  const client = useQueryClient();
  const [url, setUrl] = useState("");
  const [loading, setLoading] = useState(false);
  const getUrl = useServerFn(trackAudioUrl);
  const playlist = usePlaylist();
  const saved = playlist.has(track.id);
  const refresh = () => client.invalidateQueries({ queryKey: ["leaderboard"] });
  const vote = useMutation({ mutationFn: (value: -1 | 1) => castVote(track.id, track.my_vote, value), onSuccess: refresh, onError: (error) => toast.error(error.message) });
  const remove = useMutation({ mutationFn: () => removeTrack(track.id, track.storage_path), onSuccess: refresh, onError: (error) => toast.error(error.message) });
  const play = async () => {
    setLoading(true);
    try {
      setUrl((await getUrl({ data: { trackId: track.id } })).url);
    } catch (error) { toast.error(error instanceof Error ? error.message : "Playback failed."); }
    finally { setLoading(false); }
  };
  return <li className="track-row grid grid-cols-[32px_minmax(0,1fr)_auto] items-center gap-3 py-5">
    <span className="text-center font-mono text-muted-foreground">{rank}</span>
    <div className="min-w-0"><h2 className="break-words text-lg font-bold">{track.title}</h2><p className="break-words text-sm text-muted-foreground">{track.artist} · {track.kind}</p></div>
    <div className="flex items-center gap-1">
      <Button size="icon" variant={track.my_vote === 1 ? "default" : "ghost"} aria-label={`Upvote ${track.title}`} aria-pressed={track.my_vote === 1} title="Upvote" disabled={vote.isPending} onClick={() => user ? vote.mutate(1) : askSignIn()}><ArrowUp /></Button>
      <span className="w-8 text-center font-mono font-bold text-primary" aria-label="Vote score">{track.score}</span>
      <Button size="icon" variant={track.my_vote === -1 ? "destructive" : "ghost"} aria-label={`Downvote ${track.title}`} aria-pressed={track.my_vote === -1} title="Downvote" disabled={vote.isPending} onClick={() => user ? vote.mutate(-1) : askSignIn()}><ArrowDown /></Button>
    </div>
    <div className="col-start-2 col-end-4 flex flex-wrap items-center gap-3">
      {url ? <audio src={url} controls autoPlay className="h-10 w-full max-w-md" aria-label={`Listen to ${track.title}`} /> : <Button variant="outline" disabled={loading} onClick={() => void play()}><Play />{loading ? "Loading…" : "Listen"}</Button>}
      <Button variant={saved ? "secondary" : "outline"} disabled={saved || playlist.saving === track.id} onClick={() => void playlist.add({ id: track.id, title: track.title, artist: track.artist })}>{saved ? <Check /> : <ListPlus />}{saved ? "In playlist · offline" : playlist.saving === track.id ? "Saving…" : "Add to playlist"}</Button>
      <span className="text-xs text-muted-foreground">{track.upvotes} up · {track.downvotes} down</span>
      {track.is_owner && <Button variant="ghost" size="icon" title="Remove track" aria-label={`Remove ${track.title}`} disabled={remove.isPending} onClick={() => { if (window.confirm("Remove this track from the leaderboard?")) remove.mutate(); }}><Trash2 /></Button>}
    </div>
  </li>;
}