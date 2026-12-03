export const AUDIO_BUCKET = "community-audio";
export const MAX_AUDIO_BYTES = 50 * 1024 * 1024;
export type TrackKind = "song" | "edit" | "recording";

export function voteScore(upvotes: number, downvotes: number) {
  return upvotes - downvotes;
}
export function nextVote(current: number, clicked: -1 | 1): -1 | 0 | 1 {
  return current === clicked ? 0 : clicked;
}
export function validatePublish(title: string, artist: string, size: number) {
  if (!title.trim() || title.trim().length > 100) throw new Error("Enter a title of up to 100 characters.");
  if (!artist.trim() || artist.trim().length > 40) throw new Error("Enter a creator name of up to 40 characters.");
  if (size <= 0) throw new Error("This audio file is empty.");
  if (size > MAX_AUDIO_BYTES) throw new Error("Choose audio smaller than 50 MB.");
}
