import { describe, expect, it } from "vitest";
import { nextTrackIndex } from "./playlist-order";

describe("playlist order", () => {
  it("plays in order and stops at the end without repeat", () => {
    expect(nextTrackIndex(0, 3, "off", false)).toBe(1);
    expect(nextTrackIndex(2, 3, "off", false)).toBeNull();
  });
  it("loops back to the first song with repeat all", () => expect(nextTrackIndex(2, 3, "all", false)).toBe(0));
  it("replays the same song with repeat one", () => expect(nextTrackIndex(1, 3, "one", true)).toBe(1));
  it("shuffle never picks the current song twice in a row", () => {
    expect(nextTrackIndex(1, 3, "off", true, () => 0.99)).toBe(2);
    expect(nextTrackIndex(1, 3, "off", true, () => 0.6)).toBe(2);
    expect(nextTrackIndex(1, 3, "off", true, () => 0)).toBe(0);
  });
});
