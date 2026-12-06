import { describe, expect, it } from "vitest";
import { atempoFilters, distortionExpression, evenExportSize, distortLevels, mashupGraph, outputBasename, songAudioFilter, speedFilter, type AudioExportSettings } from "./media-export";
import { bassBoostGain, bassBoostFilter } from "./bass-boost";

describe("media export settings", () => {
  const settings: AudioExportSettings = { speed: 100, pitchChanges: false, distortion: false, drive: 36, tone: 86, mix: 74, character: "Soft", bassBoost: 0 };

  it("leaves bass unchanged at zero and maps full boost to 12 dB", () => {
    expect(bassBoostGain(0)).toBe(0);
    expect(bassBoostFilter(0)).toBe("anull");
    expect(bassBoostGain(50)).toBe(6);
    expect(bassBoostGain(100)).toBe(12);
    expect(bassBoostGain(-10)).toBe(0);
    expect(bassBoostGain(150)).toBe(12);
  });

  it("exports bass boost even when distortion is off", () => {
    expect(songAudioFilter({ ...settings, bassBoost: 50 })).toBe("[0:a]atempo=1.000000,bass=g=6:f=150:t=q:w=0.7071067811865476[out]");
  });

  it("applies bass boost after the distortion dry/wet mix", () => {
    expect(songAudioFilter({ ...settings, distortion: true, bassBoost: 100 })).toContain("[dryout][wetout]amix=inputs=2:duration=first:normalize=0,bass=g=12:f=150:t=q:w=0.7071067811865476[out]");
  });

  it("keeps pitch unchanged with atempo and chains the minimum speed", () => {
    expect(speedFilter(0.25, false)).toBe("atempo=0.5,atempo=0.500000");
    expect(atempoFilters(3)).toBe("atempo=2,atempo=1.500000");
  });

  it("resamples for exports where pitch follows speed", () => {
    expect(speedFilter(1.5, true)).toBe("aformat=sample_rates=44100,asetrate=66150,aresample=44100");
  });

  it("uses even dimensions required by MP4 encoding", () => {
    expect(evenExportSize(401)).toBe(402);
    expect(evenExportSize(399)).toBe(400);
  });

  it("keeps the original name in the exported filename", () => {
    expect(outputBasename("my holidays.mov")).toBe("my holidays");
  });

  it("builds the selected distortion curve", () => {
    expect(distortionExpression(36, "Soft")).toBe("((exp(38*val(0))-1)/(exp(38*val(0))+1))/0.9999999999999999");
    expect(distortionExpression(36, "Fold")).toContain("sin(val(0)*(1+2.88)*PI/2)");
    expect(distortionExpression(36, "Soft", 1)).toContain("val(1)");
  });

  it("builds a mashup where video and song have their own speed, trim and position", () => {
    const { filter, duration } = mashupGraph({
      video: { speed: 200, trimStart: 0, trimEnd: 4, offset: 1 },
      audio: { speed: 50, trimStart: 1, trimEnd: 3, offset: 0 },
      width: 401, height: 299, fx: settings, volume: 100, distort: 0,
    });
    expect(duration).toBe(4);
    expect(filter).toContain("[0:v]trim=start=0.000:end=4.000,setpts=(PTS-STARTPTS)/2.000000,scale=402:300");
    expect(filter).toContain("tpad=start_mode=add:start_duration=1.000:stop_mode=add:stop_duration=1.000");
    expect(filter).toContain("[1:a]atrim=start=1.000:end=3.000,asetpts=PTS-STARTPTS[at]");
    expect(filter).toContain("[at]atempo=0.500000,anull[fx]");
    expect(filter).toContain("[fx]volume=1.000,apad=whole_dur=4.000[out]");
  });

  it("delays the song when it starts later on the timeline", () => {
    const { filter } = mashupGraph({
      video: { speed: 100, trimStart: 0, trimEnd: 4, offset: 0 },
      audio: { speed: 100, trimStart: 0, trimEnd: 2, offset: 1.5 },
      width: 320, height: 240, fx: settings, volume: 80, distort: 0,
    });
    expect(filter).toContain("volume=0.800,adelay=1500:all=1,apad=whole_dur=4.000[out]");
  });

  it("leaves the video untouched at 0 and wrecks it at 100", () => {
    const base = { video: { speed: 100, trimStart: 0, trimEnd: 4, offset: 0 }, audio: { speed: 100, trimStart: 0, trimEnd: 4, offset: 0 }, width: 640, height: 360, fx: settings, volume: 100 };
    const clean = mashupGraph({ ...base, distort: 0 });
    expect(clean.filter).not.toContain("neighbor");
    expect(clean.crf).toBe(26);
    const wrecked = mashupGraph({ ...base, distort: 100 });
    expect(wrecked.filter).toContain("scale=40:22:flags=fast_bilinear");
    expect(wrecked.filter).toContain("noise=alls=38:allf=t");
    expect(wrecked.filter).toContain("fps=6");
    expect(wrecked.filter).toContain("scale=640:360:flags=neighbor");
    expect(wrecked.crf).toBe(51);
    expect(distortLevels(500)).toEqual(distortLevels(100));
  });
});
