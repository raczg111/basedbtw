import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Trophy, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { publicLeaderboardOptions } from "@/lib/leaderboard";

export const Route = createFileRoute("/leaderboard")({
  loader: ({ context }) => context.queryClient.ensureQueryData(publicLeaderboardOptions()),
  head: () => ({ meta: [
    { title: "Basedbtw — song leaderboard" },
    { name: "description", content: "See the community's published songs and live recordings ranked by votes on Basedbtw." },
    { property: "og:title", content: "Basedbtw — song leaderboard" },
    { property: "og:description", content: "Discover community songs and live recordings ranked by votes." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary_large_image" },
  ] }),
  component: Leaderboard,
  pendingComponent: () => <main className="mx-auto max-w-4xl px-4 py-10"><p role="status">Loading leaderboard…</p></main>,
  errorComponent: LeaderboardError,
  notFoundComponent: () => <main className="mx-auto max-w-4xl px-4 py-10"><h1>Leaderboard not found</h1><Button asChild variant="outline"><Link to="/">Back to studio</Link></Button></main>,
});

function LeaderboardError() {
  const router = useRouter();
  return <main className="mx-auto max-w-4xl space-y-4 px-4 py-10">
    <h1 className="text-3xl font-black">Leaderboard</h1>
    <p role="alert">The leaderboard couldn't load. Please try again.</p>
    <div className="flex gap-3"><Button onClick={() => void router.invalidate()}><RefreshCw />Try again</Button><Button asChild variant="outline"><Link to="/">Back to studio</Link></Button></div>
  </main>;
}

function Leaderboard() {
  const { data: tracks, refetch, isFetching } = useSuspenseQuery(publicLeaderboardOptions());
  return <main className="mx-auto max-w-4xl px-4 py-10">
    <Button asChild variant="ghost" className="mb-6"><Link to="/">Back to studio</Link></Button>
    <div className="mb-8 flex items-center gap-3"><Trophy className="size-8 text-accent" /><h1 className="mr-auto text-3xl font-black">Leaderboard</h1><Button variant="outline" size="icon" aria-label="Refresh leaderboard" title="Refresh leaderboard" disabled={isFetching} onClick={() => void refetch()}><RefreshCw /></Button></div>
    {tracks.length === 0 ? <div className="border-y border-border py-12 text-center"><h2 className="text-xl font-bold">No tracks yet</h2><p className="mt-2 text-muted-foreground">Published songs and recordings will appear here.</p></div> :
      <ol className="divide-y divide-border border-y border-border">{tracks.map((track, index) => <li key={track.id} className="flex items-center gap-4 py-5">
        <span className="w-8 shrink-0 text-center font-mono text-muted-foreground">{index + 1}</span>
        <div className="min-w-0 flex-1"><h2 className="break-words font-bold">{track.title}</h2><p className="break-words text-sm text-muted-foreground">{track.artist} · {track.kind}</p></div>
        <div className="shrink-0 text-right"><p className="font-mono text-xl font-bold text-primary">{track.score}</p><p className="text-xs text-muted-foreground">score</p></div>
      </li>)}</ol>}
  </main>;
}