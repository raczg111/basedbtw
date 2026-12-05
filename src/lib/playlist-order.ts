export type RepeatMode = "off" | "all" | "one";

/** Picks the next song index, or null when playback should stop. */
export function nextTrackIndex(current: number, length: number, repeat: RepeatMode, shuffle: boolean, random = Math.random): number | null {
  if (length === 0) return null;
  if (repeat === "one") return current;
  if (shuffle) {
    if (length === 1) return repeat === "all" ? 0 : null;
    let next = Math.floor(random() * (length - 1));
    if (next >= current) next += 1;
    return next;
  }
  if (current + 1 < length) return current + 1;
  return repeat === "all" ? 0 : null;
}
