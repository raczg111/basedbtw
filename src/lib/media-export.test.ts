import { describe, expect, it } from "vitest";
import { atempoFilters, distortionExpression, evenExportSize, mashupFilter, outputBasename, songAudioFilter, speedFilter, type AudioExportSettings } from "./media-export";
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

  it("retimes the mashup video with the song speed and scales it to even sizes", () => {
    expect(mashupFilter(401, 299, settings)).toBe("[0:v]scale=402:300:flags=fast_bilinear,setsar=1[vout];[1:a]atempo=1.000000,anull[out]");
    expect(mashupFilter(640, 360, { ...settings, speed: 200 })).toContain("[0:v]setpts=PTS/2.000000,scale=640:360");
  });
  it("speeds the mashup video independently of the song", () => {
    const f = mashupFilter(640, 360, { ...settings, speed: 50 }, 200);
    expect(f).toContain("[0:v]setpts=PTS/2.000000,scale=640:360");
    expect(f).toContain(speedFilter(0.5, false));
  });
});
