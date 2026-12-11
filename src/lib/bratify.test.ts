import { describe, expect, it } from "vitest";
import { clipLength, cuesToSegments, fallbackCues, normalizeCues } from "./bratify";

describe("bratify", () => {
  it("caps clips at 30 seconds", () => { expect(clipLength(185)).toBe(30); expect(clipLength(12)).toBe(12); });
  it("segments cover the whole clip", () => {
    const segs = cuesToSegments([{ text: "hi", start: 1, end: 2 }], 5);
    expect(segs.map((s) => s.text)).toEqual(["", "hi", ""]);
    expect(segs.reduce((a, s) => a + s.duration, 0)).toBeCloseTo(5);
  });
  it("clamps cues to the clip and removes overlap", () => {
    const c = normalizeCues([{ text: "B", start: 2, end: 40 }, { text: "a", start: 0, end: 3 }], 30);
    expect(c).toEqual([{ text: "a", start: 0, end: 2 }, { text: "b", start: 2, end: 30 }]);
  });
  it("fallback places words on beats", () => {
    const c = fallbackCues("one two three", [0.5, 1, 1.5], 3);
    expect(c.map((x) => [x.text, x.start])).toEqual([["one", 0.5], ["two", 1], ["three", 1.5]]);
  });
});
