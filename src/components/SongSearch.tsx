import { useEffect, useRef, useState, type FormEvent } from "react";
import { Loader2, Music2, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { queryFromFile, sameCut, searchSongs, type SongHit } from "@/lib/lyrics-search";

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s) % 60).padStart(2, "0")}`;

export function SongSearch({
  fileName,
  songSeconds,
  onPick,
}: {
  fileName: string;
  songSeconds: number;
  onPick: (hit: SongHit) => void;
}) {
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SongHit[]>([]);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const ticket = useRef(0);

  // The file name is only filled in; nothing is sent until the user searches.
  useEffect(() => {
    ticket.current += 1;
    setQuery(queryFromFile(fileName));
    setHits([]);
    setNote("");
    setBusy(false);
  }, [fileName]);

  const search = async (event: FormEvent) => {
    event.preventDefault();
    if (!query.trim()) return;
    const mine = ++ticket.current;
    setBusy(true);
    setNote("");
    setHits([]);
    try {
      const found = await searchSongs(query.trim(), songSeconds);
      if (ticket.current !== mine) return;
      setHits(found);
      if (!found.length) setNote("No lyrics found. Try the song title and artist.");
    } catch {
      if (ticket.current === mine)
        setNote("The lyrics search isn't reachable. Paste the lyrics instead.");
    } finally {
      if (ticket.current === mine) setBusy(false);
    }
  };

  return (
    <div className="space-y-2">
      <form
        onSubmit={(event) => void search(event)}
        role="search"
        className="flex items-center gap-2 rounded-full border border-primary/40 bg-background py-1 pl-4 pr-1 transition focus-within:border-primary focus-within:shadow-[0_0_0_4px] focus-within:shadow-primary/20"
      >
        <Search className="size-4 shrink-0 text-primary" aria-hidden="true" />
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Find your song's lyrics — title, artist…"
          aria-label="Search for a song's lyrics"
          className="min-w-0 flex-1 bg-transparent py-1.5 text-sm outline-none"
        />
        <Button type="submit" size="sm" className="rounded-full" disabled={busy || !query.trim()}>
          {busy ? <Loader2 className="animate-spin motion-reduce:animate-none" /> : null}
          {busy ? "Searching…" : "Search"}
        </Button>
      </form>
      {hits.length > 0 && (
        <ul
          className="max-h-64 overflow-y-auto rounded-xl border border-border"
          aria-label="Songs found"
        >
          {hits.map((hit) => (
            <li key={hit.id}>
              <button
                type="button"
                onClick={() => {
                  setHits([]);
                  onPick(hit);
                }}
                className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-primary/10 focus-visible:bg-primary/10"
              >
                <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/15 text-primary">
                  <Music2 className="size-4" aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{hit.title}</span>
                  <span className="block truncate text-xs text-muted-foreground">{hit.artist}</span>
                </span>
                <span className="flex shrink-0 flex-col items-end text-xs text-muted-foreground">
                  <span>{mmss(hit.duration)}</span>
                  {sameCut(hit, songSeconds) && (
                    <span className="text-primary">matches your file</span>
                  )}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-muted-foreground" role="status">
        {note || "Optional. Lyrics come from lrclib.net, a free community library."}
      </p>
    </div>
  );
}
