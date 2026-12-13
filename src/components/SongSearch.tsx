import { useEffect, useRef, useState, type FormEvent } from "react";
import { Loader2, Music2, Search } from "lucide-react";
import { Button } from "@/components/ui/button";

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

type Hit = { id: string | number; title: string; artist: string; duration: number; art?: string };

/** A search bar with a result list. Nothing is sent anywhere until the user presses Search. */
export function SongSearch<T extends Hit>({
  label,
  placeholder,
  hint,
  initialQuery = "",
  find,
  badge,
  onPick,
}: {
  label: string;
  placeholder: string;
  hint: string;
  initialQuery?: string;
  find: (query: string) => Promise<T[]>;
  badge?: (hit: T) => string;
  onPick: (hit: T) => void | Promise<void>;
}) {
  const [query, setQuery] = useState(initialQuery);
  const [hits, setHits] = useState<T[]>([]);
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState("");
  const ticket = useRef(0);

  useEffect(() => {
    ticket.current += 1;
    setQuery(initialQuery);
    setHits([]);
    setNote("");
    setBusy("");
  }, [initialQuery]);

  const search = async (event: FormEvent) => {
    event.preventDefault();
    if (!query.trim()) return;
    const mine = ++ticket.current;
    setBusy("Searching…");
    setNote("");
    setHits([]);
    try {
      const found = await find(query.trim());
      if (ticket.current !== mine) return;
      setHits(found);
      if (!found.length) setNote("Nothing found. Try the song title and artist.");
    } catch {
      if (ticket.current === mine) setNote("The search isn't reachable right now. Try again.");
    } finally {
      if (ticket.current === mine) setBusy("");
    }
  };

  const pick = async (hit: T) => {
    const mine = ++ticket.current;
    setHits([]);
    setNote("");
    setBusy("Loading…");
    try {
      await onPick(hit);
    } catch {
      setNote(`“${hit.title}” couldn't be loaded. Try another result.`);
    } finally {
      if (ticket.current === mine) setBusy("");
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
          placeholder={placeholder}
          aria-label={label}
          className="min-w-0 flex-1 bg-transparent py-1.5 text-sm outline-none"
        />
        <Button type="submit" size="sm" className="rounded-full" disabled={!!busy || !query.trim()}>
          {busy ? <Loader2 className="animate-spin motion-reduce:animate-none" /> : null}
          {busy || "Search"}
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
                onClick={() => void pick(hit)}
                className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-primary/10 focus-visible:bg-primary/10"
              >
                <span className="grid size-9 shrink-0 place-items-center overflow-hidden rounded-lg bg-primary/15 text-primary">
                  {hit.art ? (
                    <img src={hit.art} alt="" className="size-full object-cover" loading="lazy" />
                  ) : (
                    <Music2 className="size-4" aria-hidden="true" />
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{hit.title}</span>
                  <span className="block truncate text-xs text-muted-foreground">{hit.artist}</span>
                </span>
                <span className="flex shrink-0 flex-col items-end text-xs text-muted-foreground">
                  <span>{mmss(hit.duration)}</span>
                  {badge && <span className="text-primary">{badge(hit)}</span>}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-muted-foreground" role="status">
        {note || hint}
      </p>
    </div>
  );
}
