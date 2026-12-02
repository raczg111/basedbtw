import { describe, expect, it } from "vitest";
import { scaledImageSize } from "./image-size";

describe("picture resolution", () => {
  it("keeps the exact original resolution at 100% width and 100% height, including odd dimensions", () => {
    expect(scaledImageSize(4031, 3023, 100, 100)).toEqual({ width: 4031, height: 3023 });
  });

  it("scales each dimension independently from the original picture", () => {
    expect(scaledImageSize(2400, 1600, 150, 50)).toEqual({ width: 3600, height: 800 });
  });
});