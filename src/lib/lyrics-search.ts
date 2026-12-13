/** Free, key-less lyrics from lrclib.net. Called from the browser; it allows any origin. */

export type SongHit = {
  id: number;
  title: string;
  artist: string;
  duration: number;
  plain: string;
  /** LRC text, when someone has timed the lines. */
  synced: string;
};

/** Timestamps from another cut of the song would mislead, so they need a matching length. */
export const sameCut = (hit: SongHit, songSeconds: number) =>
  songSeconds > 0 && Math.abs(hit.duration - songSeconds) <= 3;

/** A starting query from a file name: "Artist_-_Title_(Official).mp3" becomes "artist title". */
export function queryFromFile(name: string) {
  return name
    .replace(/\.[a-z0-9]{2,4}$/i, "")
    .replace(/[([{][^)\]}]*[)\]}]/g, " ")
    .replace(/klickaud|soundcloud|official|lyrics?|audio|video|\blive\b|\d{2,3}\s?kbps/gi, " ")
    .replace(/[_\-.]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Songs with lyrics matching the query, those as long as the loaded song first. */
export async function searchSongs(query: string, songSeconds: number): Promise<SongHit[]> {
  const response = await fetch(`https://lrclib.net/api/search?q=${encodeURIComponent(query)}`, {
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error(`lyrics search failed: ${response.status}`);
  const data: unknown = await response.json();
  if (!Array.isArray(data)) return [];
  const text = (value: unknown) => (typeof value === "string" ? value : "");
  const hits: SongHit[] = data
    .map((row) => (row ?? {}) as Record<string, unknown>)
    .map((row) => ({
      id: Number(row["id"]),
      title: text(row["trackName"]),
      artist: text(row["artistName"]),
      duration: Number(row["duration"]) || 0,
      plain: text(row["plainLyrics"]),
      synced: text(row["syncedLyrics"]),
    }))
    .filter((hit) => hit.plain.trim() || hit.synced.trim());
  return hits
    .sort((a, b) => Number(sameCut(b, songSeconds)) - Number(sameCut(a, songSeconds)))
    .slice(0, 8);
}
