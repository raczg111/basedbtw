import { describe, expect, it } from "vitest";
import { clipEnd, clipLength, moveClip, newClip, sourceTimeAt, timelineLength, trimClipEnd, trimClipStart } from "./mashup";

describe("mashup timeline maths", () => {
  it("lengthens slow clips and shortens fast ones", () => {
    expect(clipLength({ ...newClip(10), speed: 50 })).toBe(20);
    expect(clipLength({ ...newClip(10), speed: 200 })).toBe(5);
  });

  it("maps timeline time to source time with offset, trim and speed", () => {
    const c = { speed: 200, trimStart: 2, trimEnd: 8, offset: 1 };
    expect(sourceTimeAt(c, 0.5)).toBeNull();
    expect(sourceTimeAt(c, 1)).toBe(2);
    expect(sourceTimeAt(c, 2)).toBe(4);
    expect(sourceTimeAt(c, clipEnd(c))).toBeNull();
  });

  it("measures the whole timeline from the later clip end", () => {
    expect(timelineLength(null, null)).toBe(0);
    expect(timelineLength({ ...newClip(4), offset: 2 }, newClip(5))).toBe(6);
  });

  it("never lets a clip start before zero", () => {
    expect(moveClip(newClip(4), -3).offset).toBe(0);
    expect(moveClip(newClip(4), 1.5).offset).toBe(1.5);
  });

  it("keeps the right edge fixed when trimming the left", () => {
    const c = { speed: 100, trimStart: 0, trimEnd: 10, offset: 0 };
    const t = trimClipStart(c, 3);
    expect(t.trimStart).toBe(3);
    expect(clipEnd(t)).toBe(clipEnd(c));
    expect(trimClipStart(c, -2)).toEqual(c);
    expect(trimClipStart(c, 99).trimStart).toBeCloseTo(9.8);
  });

  it("limits right trimming to the source length and a minimum clip", () => {
    const c = { speed: 100, trimStart: 0, trimEnd: 5, offset: 0 };
    expect(trimClipEnd(c, 50, 8).trimEnd).toBe(8);
    expect(trimClipEnd(c, -50, 8).trimEnd).toBeCloseTo(0.2);
  });
});
