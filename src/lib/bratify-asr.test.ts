import { describe, expect, it } from "vitest";
import {
  alignLyricsToAsrWords,
  readTimedWords,
  readTranscript,
  transcriptWords,
  type TimedWord,
} from "./bratify-asr";

describe("reading transcription answers", () => {
  it("takes the plain transcript from a string or a text field", () => {
    expect(readTranscript("  trick or treat  ")).toBe("trick or treat");
    expect(readTranscript({ text: "trick or treat" })).toBe("trick or treat");
    expect(readTranscript({ transcript: "trick or treat" })).toBe("trick or treat");
    expect(readTranscript({ words: [] })).toBe("");
    expect(readTranscript(null)).toBe("");
  });

  it("only accepts words that carry a real, rising clock", () => {
    expect(
      readTimedWords({
        words: [
          { word: "trick", startOffset: "1.20", endOffset: "1.55" },
          { word: "or", start: 1.55, end: 1.7 },
          { text: "treat", startTime: 1.7, endTime: 2.1 },
        ],
      }),
    ).toEqual([
      { word: "trick", start: 1.2, end: 1.55 },
      { word: "or", start: 1.55, end: 1.7 },
      { word: "treat", start: 1.7, end: 2.1 },
    ]);
    expect(readTimedWords({ words: [{ word: "x", startOffset: "2", endOffset: "1" }] })).toEqual([]);
    expect(readTimedWords({ words: [{ word: "x", startOffset: "1" }] })).toEqual([]);
    expect(readTimedWords({ text: "no clock here" })).toEqual([]);
    expect(readTimedWords("plain")).toEqual([]);
  });

  it("reads model segments as a fallback clock, sharing a phrase's span between its words", () => {
    expect(readTimedWords({ segments: [{ text: "one two", start: 0.5, end: 1.5 }] })).toEqual([
      { word: "one", start: 0.5, end: 1 },
      { word: "two", start: 1, end: 1.5 },
    ]);
  });

  it("splits a transcript into words and caps the answer", () => {
    expect(transcriptWords("  Trick, or TREAT! ")).toEqual(["trick,", "or", "treat!"]);
    expect(transcriptWords(Array.from({ length: 2100 }, () => "word").join(" ")).length).toBe(2000);
  });
});

describe("lyrics on a model clock", () => {
  const clock: TimedWord[] = [
    { word: "trick", start: 1, end: 1.3 },
    { word: "or", start: 1.3, end: 1.45 },
    { word: "treat", start: 1.5, end: 1.9 },
    { word: "smell", start: 2.2, end: 2.5 },
  ];

  it("matches the user's words in order and ends each where the next starts", () => {
    const cues = alignLyricsToAsrWords("trick or treat smell my feet", clock, 10);
    expect(cues.map((c) => c.text)).toEqual(["trick", "or", "treat", "smell"]);
    expect(cues.map((c) => c.start)).toEqual([1, 1.3, 1.5, 2.2]);
    expect(cues[0]!.end).toBeCloseTo(1.3, 5);
    expect(cues[3]!.end).toBeCloseTo(3, 5);
  });

  it("survives an extra heard word and fills in a missed one", () => {
    const heard: TimedWord[] = [
      { word: "trick", start: 1, end: 1.2 },
      { word: "uh", start: 1.2, end: 1.35 },
      { word: "or", start: 1.35, end: 1.5 },
      { word: "treat", start: 1.5, end: 1.8 },
    ];
    expect(alignLyricsToAsrWords("trick or treat smell", heard, 10).map((c) => c.text)).toEqual([
      "trick",
      "or",
      "treat",
    ]);
    const missing: TimedWord[] = [
      { word: "trick", start: 1, end: 1.2 },
      { word: "treat", start: 1.5, end: 1.8 },
    ];
    const filled = alignLyricsToAsrWords("trick or treat", missing, 10);
    expect(filled.map((c) => c.text)).toEqual(["trick", "or", "treat"]);
    expect(filled[1]!.start).toBeGreaterThan(1);
    expect(filled[2]!.start).toBe(1.5);
  });

  it("finds a later verse of a whole pasted song and keeps the model's times", () => {
    const lyrics = "a cold wind blows\nthe night is young\nwe run away from home";
    const said = ["we", "run", "away", "from", "home"].map((word, i) => ({ word, start: 2 + i, end: 2.5 + i }));
    const cues = alignLyricsToAsrWords(lyrics, said, 15);
    expect(cues.map((c) => c.start)).toEqual([2, 3, 4, 5, 6]);
    expect(cues[0]!.text).toBe("we");
  });

  it("never blanks the screen in a short pause between words", () => {
    const said = [{ word: "one", start: 1, end: 1.1 }, { word: "two", start: 2.5, end: 2.6 }, { word: "three", start: 8, end: 8.2 }];
    const cues = alignLyricsToAsrWords("one two three", said, 10);
    expect(cues[0]!.end).toBe(2.5);
    expect(cues[1]!.end).toBeCloseTo(3.1, 5);
  });

  it("reads Gemini's \"1.2s\" offsets", () => {
    expect(readTimedWords({ words: [{ word: "hi", startOffset: "1.2s", endOffset: "1.5s" }] })).toEqual([{ word: "hi", start: 1.2, end: 1.5 }]);
  });

  it("never returns times outside the clip", () => {
    const cues = alignLyricsToAsrWords("trick treat", [{ word: "trick", start: -2, end: 1 }], 3);
    expect(cues[0]!.start).toBeGreaterThanOrEqual(0);
    expect(cues[0]!.end).toBeLessThanOrEqual(3);
    expect(alignLyricsToAsrWords("trick", clock, 0)).toEqual([]);
  });
});
