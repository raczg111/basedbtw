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

export const RESTART_AFTER_SECONDS = 3;
export const DOUBLE_TAP_MS = 600;

/** Previous restarts a song past its first seconds; early in the song, or on a double tap, it goes back a song. */
export function previousAction(currentTime: number, msSinceLastPrevious: number): "restart" | "previous" {
  if (msSinceLastPrevious < DOUBLE_TAP_MS) return "previous";
  return currentTime > RESTART_AFTER_SECONDS ? "restart" : "previous";
}
