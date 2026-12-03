import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { Trophy, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { personalLeaderboardOptions, publicLeaderboardOptions } from "@/lib/leaderboard";
import { LeaderboardTrack } from "@/components/LeaderboardTrack";
import { useCommunityAuth } from "@/components/CommunityAuth";
import { z } from "zod";

export const Route = createFileRoute("/leaderboard")({
  validateSearch: (search) => z.object({ offset: z.coerce.number().int().min(0).max(100000).optional().catch(0) }).parse(search),
  loaderDeps: ({ search }) => ({ offset: search.offset ?? 0 }),
  loader: ({ context, deps }) => context.queryClient.ensureQueryData(publicLeaderboardOptions(deps.offset)),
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
  const offset = Route.useSearch().offset ?? 0;
  const { user } = useCommunityAuth();
  const { data: publicTracks, refetch, isFetching } = useSuspenseQuery(publicLeaderboardOptions(offset));
  const personal = useQuery(personalLeaderboardOptions(user?.id, offset));
  const tracks = user && personal.data ? personal.data : publicTracks;
  return <main className="studio-content mx-auto max-w-4xl px-4 py-10">
    <Button asChild variant="ghost" className="mb-6"><Link to="/">Back to studio</Link></Button>
    <div className="mb-8 flex items-center gap-3"><Trophy className="size-8 text-accent" /><h1 className="mr-auto text-3xl font-black">Leaderboard</h1><Button variant="outline" size="icon" aria-label="Refresh leaderboard" title="Refresh leaderboard" disabled={isFetching} onClick={() => { void refetch(); if (user) void personal.refetch(); }}><RefreshCw /></Button></div>
    {personal.error && user && <p role="alert" className="mb-4 text-destructive">{personal.error.message}</p>}
    {tracks.length === 0 ? <div className="border-y border-border py-12 text-center"><h2 className="text-xl font-bold">No tracks yet</h2><p className="mt-2 text-muted-foreground">Published songs and recordings will appear here.</p></div> :
      <ol className="divide-y divide-border border-y border-border">{tracks.map((track, index) => <LeaderboardTrack key={track.id} track={track} rank={offset + index + 1} />)}</ol>}
    <nav aria-label="Leaderboard pages" className="mt-6 flex justify-between gap-3">
      {offset > 0 ? <Button asChild variant="outline"><Link to="/leaderboard" search={{ offset: Math.max(0, offset - 25) }}>Previous</Link></Button> : <span />}
      {tracks.length === 25 && <Button asChild variant="outline"><Link to="/leaderboard" search={{ offset: offset + 25 }}>Next</Link></Button>}
    </nav>
  </main>;
}