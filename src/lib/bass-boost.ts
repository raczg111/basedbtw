// Shared low-shelf settings keep live audio and direct exports consistent.
export const BASS_FREQUENCY = 150;
export const BASS_Q = Math.SQRT1_2;

export function bassBoostGain(amount: number) {
  return Math.max(0, Math.min(100, amount)) * 0.12;
}

export function bassBoostFilter(amount: number) {
  const gain = bassBoostGain(amount);
  return gain === 0 ? "anull" : `bass=g=${gain}:f=${BASS_FREQUENCY}:t=q:w=${BASS_Q}`;
}