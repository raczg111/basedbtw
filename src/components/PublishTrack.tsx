import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Upload, Check } from "lucide-react";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";
import { useCommunityAuth } from "./CommunityAuth";
import { publishAudio } from "@/lib/leaderboard";
import type { TrackKind } from "@/lib/leaderboard-rules";
import { useServerFn } from "@tanstack/react-start";
import { indexLeaderboardTrack } from "@/lib/leaderboard.functions";

type AudioChoice = { label: string; kind: TrackKind; getAudio: () => Promise<{ blob: Blob; filename: string }> };
export function PublishTrack({ choices, defaultTitle, disabled = false, label = "Publish song" }: { choices: AudioChoice[]; defaultTitle: string; disabled?: boolean; label?: string }) {
  const { user, askSignIn } = useCommunityAuth();
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState(defaultTitle);
  const [artist, setArtist] = useState("");
  const [selected, setSelected] = useState(0);
  const [rights, setRights] = useState(false);
  const [indexWarning, setIndexWarning] = useState(false);
  const indexTrack = useServerFn(indexLeaderboardTrack);
  useEffect(() => { setTitle(defaultTitle); }, [defaultTitle]);
  const publish = useMutation({
    mutationFn: async () => {
      const choice = choices[selected];
      if (!choice || !rights) throw new Error("Confirm you have permission to share this audio.");
      const audio = await choice.getAudio();
      const trackId = await publishAudio(audio.blob, audio.filename, title, artist, choice.kind);
      try {
        setIndexWarning(!(await indexTrack({ data: { trackId } })).indexed);
      } catch { setIndexWarning(true); }
    },
    onSuccess: () => client.invalidateQueries({ queryKey: ["leaderboard"] }),
  });
  return <>
    <Button variant="outline" disabled={disabled} onClick={() => { if (!user) { askSignIn(); return; } publish.reset(); setOpen(true); }}><Upload />{label}</Button>
    <Dialog open={open} onOpenChange={(value) => { if (!publish.isPending) setOpen(value); }}><DialogContent className="max-w-md">
      <DialogTitle>{publish.isSuccess ? "You're on the board" : "Publish to the leaderboard"}</DialogTitle>
      <DialogDescription>{publish.isSuccess ? "Your track is live and ready for votes." : "Your audio will be available for everyone to listen to."}</DialogDescription>
      {publish.isSuccess ? <><Check className="size-8 text-primary" />{indexWarning && <p className="text-sm text-muted-foreground">Your track is published and searchable by name. AI matching isn't available for it yet.</p>}<Button asChild><Link to="/leaderboard" onClick={() => setOpen(false)}>View leaderboard</Link></Button></> :
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); publish.mutate(); }}>
        <fieldset disabled={publish.isPending} className="space-y-4">
          {choices.length > 1 && <div className="flex flex-wrap gap-4">{choices.map((c, i) => <label key={c.kind} className="flex items-center gap-2 text-sm"><input type="radio" name="audio-version" checked={selected === i} onChange={() => setSelected(i)} className="accent-primary" />{c.label}</label>)}</div>}
          <label className="block space-y-2 text-sm">Track title<Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={100} required /></label>
          <label className="block space-y-2 text-sm">Creator name<Input value={artist} onChange={(e) => setArtist(e.target.value)} maxLength={40} required /></label>
          <label className="flex items-start gap-2 text-sm text-muted-foreground"><input type="checkbox" checked={rights} onChange={(e) => setRights(e.target.checked)} className="mt-1 accent-primary" required />I own this audio or have permission to share it publicly.</label>
          <Button type="submit" disabled={!rights || publish.isPending} className="w-full"><Upload />{publish.isPending ? "Publishing…" : "Publish"}</Button>
        </fieldset>
        {publish.error && <p role="alert" className="text-sm text-destructive">{publish.error.message}</p>}
      </form>}
    </DialogContent></Dialog>
  </>;
}
