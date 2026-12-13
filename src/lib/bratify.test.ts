import { describe, expect, it, vi } from "vitest";
import {
  tappedCues,
  analyzeVocals,
  base64Bytes,
  clipAnalysis,
  clipLength,
  clipMono,
  clipStartMax,
  contrastText,
  cuesToSegments,
  fallbackCues,
  fitBratLayout,
  normalizeCues,
  paintBratFrame,
  parseAiCues,
  readAiCues,
  refineCuesWithOnsets,
  relativeLuminance,
  shiftCues,
  vocalCues,
  wavBytes,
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

describe("brat AI listener audio", () => {
  it("mixes channels to mono and downsamples to 16 kHz", () => {
    const rate = 48000;
    const left = new Float32Array(rate * 2).fill(0.5);
    const right = new Float32Array(rate * 2).fill(0.25);
    const mono = clipMono([left, right], rate, 0.5, 1);
    expect(mono.length).toBe(16000);
    expect(mono[0]).toBeCloseTo(0.375, 5);
    expect(mono[mono.length - 1]).toBeCloseTo(0.375, 5);
  });

  it("cuts only the selected clip window", () => {
    const rate = 1000;
    const samples = new Float32Array(rate * 4);
    samples.fill(1, rate, rate * 2);
    const mono = clipMono([samples], rate, 1, 1, rate);
    expect(mono.length).toBe(1000);
    expect(mono.every((value) => value === 1)).toBe(true);
  });

  it("writes a 16-bit mono WAV header and samples", () => {
    const bytes = wavBytes(new Float32Array([0, 1, -1]), 16000);
    const view = new DataView(bytes.buffer);
    expect(bytes.length).toBe(44 + 6);
    expect(String.fromCharCode(...bytes.subarray(0, 4))).toBe("RIFF");
    expect(String.fromCharCode(...bytes.subarray(8, 12))).toBe("WAVE");
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getUint32(24, true)).toBe(16000);
    expect(view.getUint16(34, true)).toBe(16);
    expect(view.getInt16(44, true)).toBe(0);
    expect(view.getInt16(48, true)).toBe(-32767);
  });

  it("base64 encodes a clip for the gateway", () => {
    expect(base64Bytes(new Uint8Array([104, 105]))).toBe("aGk=");
    expect(base64Bytes(new Uint8Array(40000).fill(65)).length).toBeGreaterThan(53200);
  });

  it("reads cues from a reply with code fences or prose", () => {
    const cues = readAiCues(
      'Here you go:\n```json\n{"cues":[{"text":"Hello","start":0.4,"middle":0.8,"end":1.2}]}\n```',
      4,
    );
    expect(cues).toEqual([{ text: "hello", start: 0.4, end: 1.2 }]);
    expect(readAiCues("no json here", 4)).toEqual([]);
    expect(parseAiCues("no json here", 4)).toBeNull();
    expect(parseAiCues('{"cues":[]}', 4)).toEqual([]);
  });

  it("drops cues that are out of order or out of range", () => {
    const cues = readAiCues(
      JSON.stringify({
        cues: [
          { text: "late", start: 9, middle: 10.5, end: 12 },
          { text: "first", start: 1, middle: 1.5, end: 2 },
          { text: "broken", start: "x", middle: 2, end: 3 },
        ],
      }),
      10,
    );
    expect(cues.map((cue) => [cue.text, cue.start])).toEqual([
      ["first", 1],
      ["late", 9],
    ]);
  });
});

describe("refineCuesWithOnsets", () => {
  it("snaps each word to the nearest onset within tolerance", () => {
    const cues = [
      { text: "one", start: 0.52, end: 1.02 },
      { text: "two", start: 1.02, end: 1.52 },
      { text: "three", start: 1.52, end: 2.02 },
    ];
    const onsets = [0.5, 1.0, 1.5]; // precise onsets
    const refined = refineCuesWithOnsets(cues, onsets, 3);
    expect(refined.map((c) => [c.text, Number(c.start.toFixed(2)), Number(c.end.toFixed(2))])).toEqual([
      ["one", 0.5, 1.0],
      ["two", 1.0, 1.5],
      ["three", 1.5, 3.0], // last word ends at clip end
    ]);
  });

  it("does not snap when onset is too far", () => {
    const cues = [{ text: "one", start: 0.5, end: 1.0 }];
    const onsets = [1.5]; // too far (1.0s away, maxSnap=0.12)
    const refined = refineCuesWithOnsets(cues, onsets, 3);
    expect(refined[0]?.start).toBe(0.5);
  });

  it("handles more words than onsets", () => {
    const cues = [
      { text: "one", start: 0.1, end: 0.6 },
      { text: "two", start: 0.6, end: 1.1 },
      { text: "three", start: 1.1, end: 1.6 },
    ];
    const onsets = [0.1]; // only one onset
    const refined = refineCuesWithOnsets(cues, onsets, 3);
    expect(refined[0]?.start).toBe(0.1);
    expect(refined[1]?.start).toBe(0.6); // no onset to snap to, keeps original
    expect(refined[2]?.start).toBe(1.1);
  });

  it("handles more onsets than words", () => {
    const cues = [{ text: "one", start: 0.52, end: 1.02 }];
    const onsets = [0.5, 1.0, 1.5, 2.0];
    const refined = refineCuesWithOnsets(cues, onsets, 3);
    expect(refined[0]?.start).toBe(0.5); // snaps to closest
  });
});

describe("word start, middle and end", () => {
  it("hits hard at the start of a word and eases off", async () => {
    const { popAt } = await import("./bratify");
    const word = { start: 1, end: 2, mid: 1.5 };
    expect(popAt(word, 0.9)).toBe(0);
    expect(popAt(word, 1)).toBe(1);
    expect(popAt(word, 1.04)).toBeCloseTo(0.5, 1);
    expect(popAt(word, 1.3)).toBe(0);
    expect(popAt(word, 2)).toBe(0);
  });

  it("gives long words a lighter accent on the middle, short ones none", async () => {
    const { popAt } = await import("./bratify");
    expect(popAt({ start: 1, end: 2, mid: 1.5 }, 1.5)).toBeCloseTo(0.55, 5);
    expect(popAt({ start: 1, end: 1.3, mid: 1.15 }, 1.15)).toBe(0);
  });

  it("cuts a word into attack, rest, accent and rest, and never changes the total length", async () => {
    const { cuesToPopSegments } = await import("./bratify");
    const segments = cuesToPopSegments([{ text: "hello", start: 1, end: 2, mid: 1.5 }], 4);
    expect(segments.map((s) => [s.text, s.pop])).toEqual([["", 0], ["hello", 1], ["hello", 0], ["hello", 0.55], ["hello", 0], ["", 0]]);
    expect(segments.reduce((sum, s) => sum + s.duration, 0)).toBeCloseTo(4, 5);
  });

  it("keeps the middle through normalising and shifting", async () => {
    const { normalizeCues, shiftCues } = await import("./bratify");
    const [cue] = shiftCues(normalizeCues([{ text: "Hi", start: 1, end: 2, mid: 1.4 }], 10), 0.5);
    expect(cue).toMatchObject({ text: "hi", start: 1.5, end: 2.5, mid: 1.9 });
  });
});

describe("brat styles", () => {
  const word = (text: string, start: number) => ({ text, start, end: start + 0.3 });

  it("groups words by lyric line, long pause and six words", async () => {
    const { phraseCues } = await import("./bratify");
    const line = [word("so", 0), word("i", 0.3), word("go", 0.6), word("now", 0.9), word("wait", 4)];
    expect(phraseCues(line, "So I\ngo now wait").map((c) => [c.text, c.start, c.end])).toEqual([
      ["so i", 0, 0.6],
      ["go now", 0.6, 1.2],
      ["wait", 4, 4.3],
    ]);
    const long = "a b c d e f g".split(" ").map((t, i) => word(t, i * 0.3));
    expect(phraseCues(long, "a b c d e f g").map((c) => c.text)).toEqual(["a b c d e f", "g"]);
  });

  it("builds a phrase up word by word and keeps the full phrase for layout", async () => {
    const { phraseCues, cuesToPopSegments } = await import("./bratify");
    const cues = phraseCues([word("so", 0), word("i", 0.5), word("go", 1)], "so i\ngo", true);
    expect(cues.map((c) => [c.text, c.full, c.start, c.end])).toEqual([
      ["so", "so i", 0, 0.5],
      ["so i", "so i", 0.5, 0.8],
      ["go", "go", 1, 1.3],
    ]);
    expect(cuesToPopSegments(cues, 2).find((s) => s.text === "so")?.full).toBe("so i");
  });

  it("shows typed text letter by letter, only where no word is on screen", async () => {
    const { typedCues, fillGaps, cuesToPopSegments } = await import("./bratify");
    const keys = [
      { at: 0, text: "h" },
      { at: 0.5, text: "hi" },
      { at: 2, text: "h" },
      { at: 2.5, text: "" },
      { at: 3, text: "yo" },
    ];
    const shown = fillGaps([word("sung", 1)], typedCues(keys, 4));
    expect(shown.map((c) => [c.text, c.start, c.end])).toEqual([
      ["h", 0, 0.5],
      ["hi", 0.5, 1],
      ["sung", 1, 1.3],
      ["hi", 1.3, 2],
      ["h", 2, 2.5],
      ["yo", 3, 4],
    ]);
    const segments = cuesToPopSegments(shown, 4);
    // Letters don't pump or change colour; the sung word and each fresh text do.
    expect(segments.filter((s) => s.pop).map((s) => s.text)).toEqual(["sung"]);
    expect(segments.map((s) => s.index).at(-1)).toBe(3);
  });

  it("ends a lingering word when typing starts", async () => {
    const { holdCues } = await import("./bratify");
    expect(holdCues([word("a", 0)], Infinity, 5, [2])[0]!.end).toBe(2);
  });

  it("changes colour per word or per phrase while a phrase builds", async () => {
    const { phraseCues, cuesToPopSegments } = await import("./bratify");
    const cues = phraseCues([word("so", 0), word("i", 0.5), word("go", 1)], "so i\ngo", true);
    const indexes = (perPhrase: boolean) => [
      ...new Set(cuesToPopSegments(cues, 1.3, perPhrase).map((s) => `${s.text}:${s.index}`)),
    ];
    expect(indexes(false)).toEqual(["so:0", "so i:1", ":1", "go:2"]);
    expect(indexes(true)).toEqual(["so:0", "so i:0", ":0", "go:1"]);
  });

  it("holds words longer without ever covering the next one", async () => {
    const { holdCues } = await import("./bratify");
    const ends = (seconds: number) =>
      holdCues([word("a", 0), word("b", 1)], seconds, 5).map((c) => c.end);
    expect(ends(0)).toEqual([0.3, 1.3]);
    expect(ends(0.2)).toEqual([0.5, 1.5]);
    expect(ends(Infinity)).toEqual([1, 5]);
  });

  it("keeps a held tap up until its release, but not past the next word", () => {
    const cues = tappedCues(["a", "b", "c"], [1, 4, 5], 10, [3, 6]);
    expect(cues.map((c) => [c.start, c.end])).toEqual([
      [1, 3],
      [4, 5],
      [5, 6.2],
    ]);
  });

  it("alternates black and white per word, holding through gaps and repeats", async () => {
    const { cuesToPopSegments, flipBackground } = await import("./bratify");
    const shown = cuesToPopSegments([word("no", 1), word("no", 1.3)], 3).map((s) => flipBackground(s.index ?? 0));
    expect(shown).toEqual(["#FFFFFF", "#FFFFFF", "#FFFFFF", "#000000", "#000000", "#000000"]);
  });
});

describe("tap to sync", () => {
  it("starts each word at its tap and never holds through a long wait", () => {
    const cues = tappedCues(["one", "two", "three", "four"], [1, 1.5, 6], 10);
    expect(cues.map((c) => [c.text, c.start, c.end])).toEqual([
      ["one", 1, 1.5],
      ["two", 1.5, 2.7],
      ["three", 6, 7.2],
    ]);
  });
});
