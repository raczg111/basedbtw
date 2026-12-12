import { describe, expect, it } from "vitest";
import { looksLikeLrc, lrcLyrics, lrcWindow, parseLrc } from "./lrc";

const SAMPLE = `[ti:Apple]
[ar:Charli xcx]
[length:02:30]
[offset:+500]
[00:12.50]i'm so sorry
[00:15.00]i don't know
[00:18.20]
[00:30.00]what i was thinking`;

describe("LRC importer", () => {
  it("detects LRC and ignores plain lyrics", () => {
    expect(looksLikeLrc(SAMPLE)).toBe(true);
    expect(looksLikeLrc("i'm so sorry\ni don't know")).toBe(false);
    expect(looksLikeLrc("[00:01.00]only one line")).toBe(false);
  });

  it("reads lines, metadata and applies the offset (positive means earlier)", () => {
    const lrc = parseLrc(SAMPLE);
    expect(lrc?.title).toBe("Apple");
    expect(lrc?.artist).toBe("Charli xcx");
    expect(lrc?.length).toBe(150);
    expect(lrc?.lines.map((l) => l.text)).toEqual(["i'm so sorry", "i don't know", "what i was thinking"]);
    expect(lrc?.lines[0]?.time).toBeCloseTo(12, 5);
    expect(lrc?.lines[2]?.time).toBeCloseTo(29.5, 5);
  });

  it("treats an empty stamped line as the end of the previous lyric", () => {
    const lrc = parseLrc(SAMPLE);
    expect(lrc?.lines[0]?.end).toBeCloseTo(14.5, 5);
    expect(lrc?.lines[1]?.end).toBeCloseTo(17.7, 5);
  });

  it("repeats a line that has several timestamps and sorts everything by time", () => {
    const lrc = parseLrc("[00:40.00][00:10.00]la la la\n[00:20.00]oh oh");
    expect(lrc?.lines.map((l) => [l.time, l.text])).toEqual([[10, "la la la"], [20, "oh oh"], [40, "la la la"]]);
  });

  it("understands fractions of one, two and three digits and a colon separator", () => {
    const lrc = parseLrc("[01:02.5]a\n[01:03.25]b\n[01:04.125]c\n[01:05:50]d");
    expect(lrc?.lines.map((l) => l.time)).toEqual([62.5, 63.25, 64.125, 65.5]);
  });

  it("reads enhanced word timestamps", () => {
    const lrc = parseLrc("[00:10.00]<00:10.00>i'm <00:10.40>so <00:10.90>sorry\n[00:12.00]<00:12.00>yeah");
    expect(lrc?.lines[0]?.text).toBe("i'm so sorry");
    expect(lrc?.lines[0]?.words?.map((w) => [w.text, w.time])).toEqual([["i'm", 10], ["so", 10.4], ["sorry", 10.9]]);
  });

  it("returns null when there is nothing to time", () => {
    expect(parseLrc("just some words")).toBeNull();
    expect(parseLrc("[00:01.00]one line only")).toBeNull();
  });

  it("gives plain lyrics back for the text box", () => {
    expect(lrcLyrics(parseLrc(SAMPLE)!)).toBe("i'm so sorry\ni don't know\nwhat i was thinking");
  });

  it("turns the lines inside the clip into one timed cue per word", () => {
    const lrc = parseLrc("[00:10.00]one two\n[00:14.00]three four five\n[01:00.00]later");
    const w = lrcWindow(lrc!, 9, 10);
    expect(w.lyrics).toBe("one two\nthree four five");
    expect(w.cues.map((c) => c.text)).toEqual(["one", "two", "three", "four", "five"]);
    expect(w.cues[0]?.start).toBeCloseTo(1, 5);
    expect(w.cues[2]?.start).toBeCloseTo(5, 5);
    expect(w.lineStarts).toEqual([true, false, true, false, false]);
    for (let i = 1; i < w.cues.length; i++) expect(w.cues[i]!.start).toBeGreaterThan(w.cues[i - 1]!.start);
  });

  it("uses word times straight from an enhanced file", () => {
    const lrc = parseLrc("[00:10.00]<00:10.00>one <00:10.70>two\n[00:12.00]<00:12.00>three");
    const w = lrcWindow(lrc!, 10, 5);
    expect(w.enhanced).toBe(true);
    w.cues.map((c) => c.start).forEach((v, i) => expect(v).toBeCloseTo([0, 0.7, 2][i]!, 5));
  });

  it("keeps only the words inside a clip that starts mid-line and leaves out later lines", () => {
    const lrc = parseLrc("[00:00.00]a b c d\n[00:20.00]x y\n[00:40.00]z");
    const w = lrcWindow(lrc!, 19, 5);
    expect(w.cues.map((c) => c.text)).toEqual(["x", "y"]);
  });
});
