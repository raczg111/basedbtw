import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { Trophy, RefreshCw, Search, Sparkles, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { personalLeaderboardOptions, publicLeaderboardOptions } from "@/lib/leaderboard";
import { LeaderboardTrack } from "@/components/LeaderboardTrack";
import { useCommunityAuth } from "@/components/CommunityAuth";
import { z } from "zod";

export const Route = createFileRoute("/leaderboard")({
  validateSearch: z.object({ offset: z.coerce.number().optional().default(0).catch(0), q: z.string().optional().default("").catch("") }),
  loaderDeps: ({ search }) => ({ offset: Math.max(0, Math.min(100000, Math.floor(search.offset ?? 0))), query: (search.q ?? "").trim().slice(0, 100) }),
  loader: ({ context, deps }) => context.queryClient.ensureQueryData(publicLeaderboardOptions(deps.offset, deps.query)),
  head: () => ({ meta: [
    { title: "Basedbtw — song leaderboard" },
    { name: "description", content: "Find community songs and live recordings with AI-supported, typo-tolerant search, and explore the vote-ranked leaderboard on Basedbtw." },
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
  const search = Route.useSearch();
  const offset = Math.max(0, Math.min(100000, Math.floor(search.offset ?? 0)));
  const query = (search.q ?? "").trim().slice(0, 100);
  const navigate = Route.useNavigate();
  const [draft, setDraft] = useState(query);
  const [searchError, setSearchError] = useState("");
  useEffect(() => { setDraft(query); setSearchError(""); }, [query]);
  const { user } = useCommunityAuth();
  const { data, refetch, isFetching } = useSuspenseQuery(publicLeaderboardOptions(offset, query));
  const personal = useQuery(personalLeaderboardOptions(user?.id, data.tracks));
  const tracks = user && personal.data ? personal.data : data.tracks;
  const clear = () => { setDraft(""); void navigate({ search: { offset: 0, q: "" } }); };
  return <main className="studio-content mx-auto max-w-4xl px-4 py-10">
    <Button asChild variant="ghost" className="mb-6"><Link to="/">Back to studio</Link></Button>
    <div className="mb-8 flex items-center gap-3"><Trophy className="size-8 text-accent" /><h1 className="mr-auto text-3xl font-black">Leaderboard</h1><Button variant="outline" size="icon" aria-label="Refresh leaderboard" title="Refresh leaderboard" disabled={isFetching} onClick={() => { void refetch(); if (user) void personal.refetch(); }}><RefreshCw /></Button></div>
    <form role="search" className="mb-6 space-y-3 rounded-xl border border-border bg-card p-4" onSubmit={(event) => {
      event.preventDefault();
      const value = draft.trim();
      if (value.length === 1) { setSearchError("Enter at least 2 characters to search."); return; }
      setSearchError("");
      void navigate({ search: { offset: 0, q: value } });
    }}>
      <label htmlFor="leaderboard-search" className="flex items-center gap-2 font-bold"><Sparkles className="size-4 text-primary" />AI song search</label>
      <div className="flex flex-wrap gap-2">
        <Input id="leaderboard-search" type="search" value={draft} onChange={(event) => setDraft(event.target.value)} maxLength={100} placeholder="Search songs or creators — typos welcome" className="min-w-0 flex-1 basis-48" aria-describedby="leaderboard-search-help" />
        <Button type="submit" disabled={isFetching}><Search />Search</Button>
        {(query || draft) && <Button type="button" variant="outline" onClick={clear} aria-label="Clear search"><X />Clear</Button>}
      </div>
      <p id="leaderboard-search-help" className="text-sm text-muted-foreground">Find published songs by title or creator, even if you misspell the name.</p>
      {searchError && <p role="alert" className="text-sm text-destructive">{searchError}</p>}
      {query && <p role="status" className="text-sm text-muted-foreground">{isFetching ? "Searching…" : `Matches for “${query}” · best matches first`}</p>}
      {query && !data.aiAvailable && <p role="status" className="text-sm text-muted-foreground">AI is temporarily unavailable. Typo-tolerant name search is still working.</p>}
    </form>
    {personal.error && user && <p role="alert" className="mb-4 text-destructive">{personal.error.message}</p>}
    {tracks.length === 0 ? <div className="border-y border-border py-12 text-center"><h2 className="text-xl font-bold">{query ? "No matching songs" : "No tracks yet"}</h2><p className="mt-2 text-muted-foreground">{query ? "Try a shorter title or the creator's name." : "Published songs and recordings will appear here."}</p>{query && <Button className="mt-4" variant="outline" onClick={clear}>Show all songs</Button>}</div> :
      <ol className="divide-y divide-border border-y border-border">{tracks.map((track, index) => <LeaderboardTrack key={track.id} track={track} rank={offset + index + 1} />)}</ol>}
    <nav aria-label="Leaderboard pages" className="mt-6 flex justify-between gap-3">
      {offset > 0 ? <Button asChild variant="outline"><Link to="/leaderboard" search={{ offset: Math.max(0, offset - 25), q: query }}>Previous</Link></Button> : <span />}
      {tracks.length === 25 && <Button asChild variant="outline"><Link to="/leaderboard" search={{ offset: offset + 25, q: query }}>Next</Link></Button>}
    </nav>
  </main>;
}