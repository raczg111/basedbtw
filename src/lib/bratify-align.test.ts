import { describe, expect, it } from "vitest";
import {
  alignWords,
  extractVocalFeatures,
  lineStartFlags,
  syllables,
  sungLyricWords,
  voicedPrior,
  warpToOnsets,
  type Onset,
} from "./bratify-align";

const RATE = 16000;

/** A made-up song: sung "words" (a harmonic voice) over snare-like hits and a steady pad. */
function song(starts: number[], seconds: number, wordLength = 0.38) {
  const out = new Float32Array(Math.floor(seconds * RATE));
  let seed = 7;
  const noise = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296) * 2 - 1;
  for (let i = 0; i < out.length; i++) {
    const t = i / RATE;
    out[i] = 0.05 * (Math.sin(2 * Math.PI * 220 * t) + Math.sin(2 * Math.PI * 330 * t)); // pad
  }
  for (let hit = 0.5; hit < seconds; hit += 0.97) {
    const from = Math.floor(hit * RATE);
    for (let i = 0; i < 0.12 * RATE && from + i < out.length; i++) out[from + i] = (out[from + i] ?? 0) + noise() * 0.5 * Math.exp(-i / (0.03 * RATE));
  }
  starts.forEach((start, w) => {
    const f0 = 160 + (w % 4) * 30;
    const from = Math.floor(start * RATE);
    for (let i = 0; i < wordLength * RATE && from + i < out.length; i++) {
      const t = i / RATE;
      const envelope = Math.min(1, t / 0.02) * Math.min(1, (wordLength - t) / 0.06);
      let v = 0;
      for (let h = 1; h <= 9; h++) v += Math.sin(2 * Math.PI * f0 * h * (t + from / RATE)) / h;
      out[from + i] = (out[from + i] ?? 0) + 0.45 * envelope * v;
    }
  });
  return out;
}

const truth = [0.9, 1.7, 2.5, 3.3, 4.1, 4.9, 5.7, 6.5, 7.3, 8.1, 8.9, 9.7];

describe("vocal feature extraction", () => {
  it("finds sung attacks and keeps drum hits out", () => {
    const features = extractVocalFeatures(song(truth, 11), RATE);
    const found = truth.filter((t) => features.onsets.some((o) => Math.abs(o.time - t) <= 0.08)).length;
    expect(found).toBeGreaterThanOrEqual(10);
    const strongOnSnare = features.onsets.filter(
      (o) => o.strength > 0.4 && Math.abs(((o.time - 0.5) % 0.97) / 0.97) < 0.04 && !truth.some((t) => Math.abs(o.time - t) < 0.15),
    );
    expect(strongOnSnare.length).toBeLessThanOrEqual(2);
  });

  it("marks stretches of singing and ignores the steady pad", () => {
    const features = extractVocalFeatures(song(truth, 11), RATE);
    expect(features.voiced.length).toBeGreaterThan(5);
    expect(features.voiced[0]!.start).toBeGreaterThan(0.6);
    expect(features.voiced[0]!.start).toBeLessThan(1.1);
  });

  it("hears someone who sings nearly the whole clip, loud and soft", () => {
    // Syllables back to back for 10 s, swelling and fading: the quietest 30% is still singing.
    const out = new Float32Array(12 * RATE);
    for (let i = RATE; i < 11 * RATE; i++) {
      const t = i / RATE;
      const word = Math.floor(t / 0.3);
      const level = [0.5, 0.45, 0.2, 0.5, 0.25][word % 5]!;
      const f0 = 160 + (word % 4) * 30;
      let v = 0;
      for (let h = 1; h <= 9; h++) v += Math.sin(2 * Math.PI * f0 * h * t) / h;
      out[i] = level * Math.min(1, (t - word * 0.3) / 0.02) * v;
    }
    const sung = extractVocalFeatures(out, RATE).voiced.reduce((sum, run) => sum + run.end - run.start, 0);
    expect(sung).toBeGreaterThan(8.5);
  });

  it("returns empty features for silence or nothing", () => {
    expect(extractVocalFeatures(new Float32Array(), RATE).onsets).toEqual([]);
    expect(extractVocalFeatures(new Float32Array(RATE * 3), RATE).onsets.length).toBe(0);
  });
});

describe("drift-correcting alignment", () => {
  const attacks = (times: number[], extra: number[] = []): Onset[] =>
    [...times.map((time) => ({ time, strength: 0.8, rest: 0 })), ...extra.map((time) => ({ time, strength: 0.5, rest: 0 }))].sort(
      (a, b) => a.time - b.time,
    );

  it("pulls a clock that runs 5% late back onto the real attacks", () => {
    const real = Array.from({ length: 24 }, (_, i) => 1 + i * 0.85 + (i % 3) * 0.05);
    const decoys = real.map((t) => t + 0.33);
    const drifting = real.map((t) => 0.12 + t * 1.05);
    const path = warpToOnsets(drifting, attacks(real, decoys));
    const worst = Math.max(...path.times.map((t, i) => Math.abs(t - real[i]!)));
    expect(worst).toBeLessThan(0.1);
  });

  it("also fixes a clock that runs early", () => {
    const real = Array.from({ length: 20 }, (_, i) => 1.2 + i * 0.9);
    const path = warpToOnsets(real.map((t) => t * 0.96 - 0.2), attacks(real, real.map((t) => t - 0.37)));
    expect(Math.max(...path.times.map((t, i) => Math.abs(t - real[i]!)))).toBeLessThan(0.1);
  });

  it("keeps words in order when one has no attack at all", () => {
    const real = [1, 2, 3, 4, 5, 6, 7, 8];
    const path = warpToOnsets(real.map((t) => t + 0.1), attacks(real.filter((_, i) => i !== 3)));
    for (let i = 1; i < path.times.length; i++) expect(path.times[i]!).toBeGreaterThan(path.times[i - 1]!);
    expect(path.real[3]).toBe(false);
    expect(Math.abs(path.times[3]! - 4)).toBeLessThan(0.2);
  });

  it("times the words of a real signal from a drifting AI clock, with a start, middle and end for each", () => {
    const features = extractVocalFeatures(song(truth, 11), RATE);
    const words = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
    const ai = words.map((text, i) => ({ text, start: 0.15 + truth[i]! * 1.045, end: 0.15 + truth[i]! * 1.045 + 0.6 }));
    const result = alignWords("one two three four\nfive six seven eight\nnine ten eleven twelve", features, 11, ai);
    expect(result.source).toBe("ai");
    expect(result.cues.length).toBe(12);
    result.cues.forEach((cue, i) => {
      expect(Math.abs(cue.start - truth[i]!)).toBeLessThan(0.12);
      expect(cue.start).toBeLessThan(cue.mid);
      expect(cue.mid).toBeLessThanOrEqual(cue.end);
      expect(cue.end).toBeLessThanOrEqual((result.cues[i + 1]?.start ?? 11) + 1e-6);
    });
    expect(result.drift).toBeLessThan(-0.2);
  });

  it("falls back to the voice when nothing else supplies a clock", () => {
    const features = extractVocalFeatures(song(truth, 11), RATE);
    const result = alignWords("one two three four five six seven eight nine ten eleven twelve", features, 11);
    expect(result.source).toBe("voice");
    expect(result.cues.length).toBe(12);
  });

  it("never crams a whole line into a short blip of voice", () => {
    const features = { hop: 0.01, frames: 1200, energy: new Float32Array(1200), flux: new Float32Array(1200), onsets: [], scale: 1, gate: 0.4, voiced: [{ start: 1, end: 1.4 }, { start: 3, end: 11 }] };
    const { cues } = alignWords("one two three four\nfive six seven eight", features, 12);
    expect(cues[3]!.start).toBeGreaterThan(3);
  });

  it("uses a transcript-only AI answer as words, timing them from the voice", () => {
    const features = extractVocalFeatures(song(truth, 11), RATE);
    const words = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
    // A listener with no clock: every start is zero, so the times must come from the audio.
    const untimed = words.map((text) => ({ text, start: 0, end: 0 }));
    const result = alignWords(
      "one two three four\nfive six seven eight\nnine ten eleven twelve",
      features,
      11,
      untimed,
      "ai",
      [],
      false,
    );
    expect(result.source).toBe("ai");
    expect(result.cues.length).toBe(12);
    result.cues.forEach((cue, i) => {
      expect(Math.abs(cue.start - truth[i]!)).toBeLessThan(0.15);
    });
  });
});

describe("lyrics helpers", () => {
  it("flags which words open a line, even when the AI skipped some", () => {
    const lyrics = "alpha beta\ngamma delta\nepsilon";
    expect(lineStartFlags(lyrics, ["alpha", "beta", "gamma", "delta", "epsilon"])).toEqual([true, false, true, false, true]);
    expect(lineStartFlags(lyrics, ["alpha", "gamma", "delta", "epsilon"])).toEqual([true, true, false, true]);
    expect(lineStartFlags("one single line", ["one", "single", "line"])).toEqual([false, false, false]);
  });

  it("estimates syllables well enough to share time", () => {
    expect(syllables("sorry")).toBe(2);
    expect(syllables("i")).toBe(1);
    expect(syllables("everything")).toBeGreaterThanOrEqual(3);
    expect(syllables("")).toBe(1);
  });

  it("spreads words over singing time only, skipping rests", () => {
    const guess = voicedPrior(["a", "b", "c", "d"], { voiced: [{ start: 1, end: 2 }, { start: 10, end: 11 }] } as never, 12);
    expect(guess[0]).toBeCloseTo(1, 5);
    expect(guess[1]).toBeCloseTo(1.5, 5);
    expect(guess[2]).toBeCloseTo(10, 5);
    expect(guess[3]).toBeCloseTo(10.5, 5);
  });

  it("maps what a listener heard onto the user's own words", () => {
    const lyrics = "trick or treat\nsmell my feet";
    expect(sungLyricWords(lyrics, ["trik", "or", "treat", "smell"])).toEqual(["trick", "or", "treat", "smell"]);
    expect(sungLyricWords(lyrics, ["smell", "my", "feet"])).toEqual(["smell", "my", "feet"]);
    // Nothing recognisable: keep the heard words instead of inventing lyric words.
    expect(sungLyricWords(lyrics, ["banana", "phone", "tree"])).toEqual([]);
  });

  const verses = "alpha bravo charlie delta\necho foxtrot golf hotel\nindia juliet kilo lima";

  it("finds a later verse, however far into the lyrics the clip starts", () => {
    expect(sungLyricWords(verses, ["india", "juliet", "kilo", "lima"])).toEqual(["india", "juliet", "kilo", "lima"]);
  });

  it("keeps the user's word when the listener skipped it", () => {
    expect(sungLyricWords(verses, ["echo", "golf", "hotel"])).toEqual(["echo", "foxtrot", "golf", "hotel"]);
  });

  it("flags line openings for a run taken from the middle of the lyrics", () => {
    expect(lineStartFlags("run to me\nstay\nme and you", ["me", "and", "you"])).toEqual([true, false, false]);
  });
});
