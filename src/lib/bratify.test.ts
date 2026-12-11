import { describe, expect, it, vi } from "vitest";
import {
  analyzeVocals,
  clipAnalysis,
  clipLength,
  clipStartMax,
  contrastText,
  cuesToSegments,
  fallbackCues,
  fitBratLayout,
  normalizeCues,
  paintBratFrame,
  relativeLuminance,
  shiftCues,
  vocalCues,
  wrapBratLines,
  type VocalAnalysis,
} from "./bratify";

describe("bratify", () => {
  it("caps clips at 30 seconds", () => {
    expect(clipLength(185)).toBe(30);
    expect(clipLength(12)).toBe(12);
  });
  it("segments cover the whole clip", () => {
    const segs = cuesToSegments([{ text: "hi", start: 1, end: 2 }], 5);
    expect(segs.map((s) => s.text)).toEqual(["", "hi", ""]);
    expect(segs.reduce((a, s) => a + s.duration, 0)).toBeCloseTo(5);
  });
  it("clamps cues to the clip and removes overlap", () => {
    const c = normalizeCues(
      [
        { text: "B", start: 2, end: 40 },
        { text: "a", start: 0, end: 3 },
      ],
      30,
    );
    expect(c).toEqual([
      { text: "a", start: 0, end: 2 },
      { text: "b", start: 2, end: 30 },
    ]);
  });
  it("fallback places words on beats", () => {
    const c = fallbackCues("one two three", [0.5, 1, 1.5], 3);
    expect(c.map((x) => [x.text, x.start])).toEqual([
      ["one", 0.5],
      ["two", 1],
      ["three", 1.5],
    ]);
  });
  it("spreads words evenly when there is no beat", () => {
    const c = fallbackCues("one two three four", [], 4);
    expect(c.map((x) => [x.text, x.start])).toEqual([
      ["one two", 0],
      ["three four", 2],
    ]);
  });
  it("keeps the clip start inside the song", () => {
    expect(clipStartMax(12, 30)).toBe(0);
    expect(clipStartMax(75, 30)).toBe(45);
  });
  it("shifts every cue by the same nudge", () => {
    expect(shiftCues([{ text: "a", start: 1, end: 2 }], -0.25)).toEqual([
      { text: "a", start: 0.75, end: 1.75 },
    ]);
  });
});

describe("vocal sync", () => {
  const rate = 8000;

  function sung(spans: [number, number][], seconds = 3, frequency = 880) {
    const data = new Float32Array(Math.floor(rate * seconds));
    for (const [from, to] of spans) {
      for (let i = Math.floor(from * rate); i < Math.min(data.length, Math.floor(to * rate)); i++) {
        const t = i / rate;
        const tremolo = 0.55 + 0.45 * Math.sin(2 * Math.PI * 3.5 * t);
        data[i] = Math.sin(2 * Math.PI * frequency * t) * tremolo;
      }
    }
    return data;
  }

  it("hears where words are sung and ignores silence between phrases", () => {
    const analysis = analyzeVocals(
      sung([
        [0.5, 1.1],
        [1.8, 2.4],
      ]),
      rate,
    );
    expect(analysis.phrases).toHaveLength(2);
    expect(analysis.phrases[0]!.start).toBeGreaterThan(0.42);
    expect(analysis.phrases[0]!.start).toBeLessThan(0.62);
    expect(analysis.phrases[1]!.start).toBeGreaterThan(1.7);
    expect(analysis.phrases[1]!.start).toBeLessThan(1.92);
    expect(analysis.onsets.length).toBeGreaterThan(3);
    for (const onset of analysis.onsets) {
      const inside = analysis.phrases.some((p) => onset >= p.start - 0.06 && onset <= p.end);
      expect(inside).toBe(true);
    }
  });

  it("ignores bass and kick energy below the vocal band", () => {
    const bass = new Float32Array(rate * 3);
    for (let i = 0; i < bass.length; i++) bass[i] = Math.sin((2 * Math.PI * 55 * i) / rate) * 0.8;
    expect(analyzeVocals(bass, rate).phrases).toEqual([]);
  });

  it("puts each word on a sung word attack", () => {
    const analysis: VocalAnalysis = {
      phrases: [
        { start: 0.5, end: 1.2, energy: 1 },
        { start: 2, end: 3, energy: 1 },
      ],
      onsets: [0.5, 0.8, 1.05, 2.1, 2.5, 2.8],
    };
    const cues = vocalCues("one two three four", analysis, 4);
    expect(cues.map((cue) => cue.text)).toEqual(["one", "two", "three", "four"]);
    expect(cues[0]!.start).toBeCloseTo(0.5, 2);
    for (const cue of cues) expect(cue.start < 1.2 || cue.start >= 2).toBe(true);
    for (let i = 1; i < cues.length; i++)
      expect(cues[i]!.start).toBeGreaterThan(cues[i - 1]!.start);
  });

  it("keeps every word when sung attacks are packed together", () => {
    const onsets = Array.from({ length: 20 }, (_, i) => 1 + i * 0.02);
    const cues = vocalCues(
      "a b c d e f g h",
      { phrases: [{ start: 1, end: 1.6, energy: 1 }], onsets },
      2,
    );
    expect(cues.map((cue) => cue.text)).toEqual(["a", "b", "c", "d", "e", "f", "g", "h"]);
  });

  it("falls back to beats when the clip has no sung phrase", () => {
    const cues = vocalCues("one two", { phrases: [], onsets: [0.4, 0.9] }, 2);
    expect(cues.map((cue) => [cue.text, cue.start])).toEqual([
      ["one", 0.4],
      ["two", 0.9],
    ]);
  });

  it("re-bases phrases and attacks onto the chosen clip start", () => {
    const analysis: VocalAnalysis = {
      phrases: [
        { start: 1, end: 2, energy: 1 },
        { start: 5, end: 6, energy: 1 },
      ],
      onsets: [1, 1.4, 5.2],
    };
    const clipped = clipAnalysis(analysis, 1, 2);
    expect(clipped.phrases).toEqual([{ start: 0, end: 1, energy: 1 }]);
    expect(clipped.onsets).toEqual([0, 0.4]);
  });
});

describe("brat look", () => {
  it("picks black text on brat green and off-white on black", () => {
    expect(relativeLuminance("#8ACE00")).toBeGreaterThan(0.4);
    expect(contrastText("#8ACE00")).toBe("#111111");
    expect(contrastText("#0B0B0B")).toBe("#F4F4EF");
  });

  it("wraps a lyric into short lowercase lines", () => {
    expect(wrapBratLines("I Am Your FAVORITE")).toEqual(["i am", "your", "favorite"]);
    expect(wrapBratLines("")).toEqual([]);
  });

  it("shrinks long words until they fit the frame", () => {
    const measure = (line: string, size: number) => line.length * size * 0.6;
    const short = fitBratLayout("hi", 1000, 1000, measure);
    const long = fitBratLayout("supercalifragilisticexpialidocious", 1000, 1000, measure);
    expect(long.fontSize).toBeLessThan(short.fontSize);
    expect(short.lines).toEqual(["hi"]);
  });

  it("paints the background and the lyric text", () => {
    const calls: string[] = [];
    const ctx = {
      save: () => calls.push("save"),
      restore: () => calls.push("restore"),
      setTransform: () => {},
      fillRect: () => calls.push("background"),
      measureText: (text: string) => ({ width: text.length * 12 }),
      fillText: () => calls.push("text"),
      filter: "",
      fillStyle: "",
      font: "",
      textAlign: "",
      textBaseline: "",
    } as unknown as CanvasRenderingContext2D;
    paintBratFrame(ctx, { text: "Hello", background: "#8ACE00", width: 400, height: 400 });
    expect(calls[0]).toBe("save");
    expect(calls).toContain("background");
    expect(calls).toContain("text");
  });

  it("leaves the frame empty when there are no lyrics", () => {
    const fillText = vi.fn();
    const ctx = {
      save: () => {},
      restore: () => {},
      setTransform: () => {},
      fillRect: () => {},
      measureText: () => ({ width: 0 }),
      fillText,
      filter: "",
      fillStyle: "",
      font: "",
      textAlign: "",
      textBaseline: "",
    } as unknown as CanvasRenderingContext2D;
    paintBratFrame(ctx, { text: "   ", background: "#000000", width: 200, height: 200 });
    expect(fillText).not.toHaveBeenCalled();
  });
});
