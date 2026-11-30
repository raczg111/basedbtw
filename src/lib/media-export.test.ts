import { describe, expect, it } from "vitest";
import { atempoFilters, distortionExpression, evenExportSize, outputBasename, speedFilter } from "./media-export";

describe("media export settings", () => {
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
});
