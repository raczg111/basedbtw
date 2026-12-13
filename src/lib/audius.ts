/** Full songs from Audius, a free service whose public API any browser app may call. */

const API = "https://api.audius.co/v1/tracks";
const APP = "app_name=bratify";

export type Track = { id: string; title: string; artist: string; duration: number; art: string };

export async function searchTracks(query: string): Promise<Track[]> {
  const response = await fetch(`${API}/search?query=${encodeURIComponent(query)}&${APP}`, {
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error(`song search failed: ${response.status}`);
  const body = (await response.json()) as { data?: unknown };
  if (!Array.isArray(body.data)) return [];
  type Row = {
    id?: unknown;
    title?: unknown;
    duration?: unknown;
    user?: { name?: unknown } | null;
    artwork?: Record<string, unknown> | null;
    is_streamable?: boolean;
    is_stream_gated?: boolean;
  };
  return (
    (body.data as Row[])
      .filter((row) => row.is_streamable !== false && !row.is_stream_gated)
      .map((row) => ({
        id: String(row.id ?? ""),
        title: String(row.title ?? ""),
        artist: String(row.user?.name ?? ""),
        duration: Number(row.duration) || 0,
        art: String(row.artwork?.["150x150"] ?? ""),
      }))
      // Hour-long mixes would be a huge download for a 30 second clip.
      .filter((track) => track.id && track.duration > 0 && track.duration <= 600)
      .slice(0, 8)
  );
}

/** The whole song as a file, so it loads exactly like an uploaded one. */
export async function downloadTrack(track: Track): Promise<File> {
  const response = await fetch(`${API}/${encodeURIComponent(track.id)}/stream?${APP}`, {
    signal: AbortSignal.timeout(90000),
  });
  if (!response.ok) throw new Error(`song download failed: ${response.status}`);
  const name = `${track.artist} - ${track.title}`.replace(/[\\/:*?"<>|]+/g, " ");
  return new File([await response.blob()], `${name}.mp3`, { type: "audio/mpeg" });
}
