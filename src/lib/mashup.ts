// Timeline maths for the mashup editor. Times are in seconds; speed is a percentage.
export type Clip = { speed: number; trimStart: number; trimEnd: number; offset: number };

export const MIN_CLIP = 0.2;
const rate = (c: Clip) => c.speed / 100;

export const newClip = (duration: number): Clip => ({ speed: 100, trimStart: 0, trimEnd: duration, offset: 0 });
/** How long the clip lasts on the timeline once trimmed and sped up or slowed down. */
export const clipLength = (c: Clip) => Math.max(0, (c.trimEnd - c.trimStart) / rate(c));
export const clipEnd = (c: Clip) => c.offset + clipLength(c);
export const timelineLength = (...clips: (Clip | null)[]) =>
  clips.reduce((max, c) => (c ? Math.max(max, clipEnd(c)) : max), 0);

/** Position inside the source file for a timeline time, or null when the clip isn't playing then. */
export function sourceTimeAt(c: Clip, t: number): number | null {
  if (t < c.offset || t >= clipEnd(c)) return null;
  return c.trimStart + (t - c.offset) * rate(c);
}

export const moveClip = (c: Clip, dt: number): Clip => ({ ...c, offset: Math.max(0, c.offset + dt) });

/** Drags the left edge: the right edge stays put, like a video editor. */
export function trimClipStart(c: Clip, dt: number): Clip {
  const r = rate(c);
  let d = Math.max(dt, -c.offset, -c.trimStart / r);
  d = Math.min(d, (c.trimEnd - MIN_CLIP * r - c.trimStart) / r);
  return { ...c, trimStart: c.trimStart + d * r, offset: c.offset + d };
}

export function trimClipEnd(c: Clip, dt: number, duration: number): Clip {
  const r = rate(c);
  let d = Math.max(dt, MIN_CLIP - clipLength(c));
  d = Math.min(d, (duration - c.trimEnd) / r);
  return { ...c, trimEnd: c.trimEnd + d * r };
}

export function formatTime(seconds: number, tenths = false) {
  if (!Number.isFinite(seconds) || seconds < 0) seconds = 0;
  const m = Math.floor(seconds / 60);
  const s = seconds - m * 60;
  return tenths ? `${m}:${s.toFixed(1).padStart(4, "0")}` : `${m}:${String(Math.floor(s)).padStart(2, "0")}`;
}
