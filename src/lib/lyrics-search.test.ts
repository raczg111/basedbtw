import { afterEach, describe, expect, it, vi } from "vitest";
import { queryFromFile, searchSongs } from "./lyrics-search";

describe("lyrics search", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("turns a download's file name into a search", () => {
    expect(queryFromFile("my_song_KLICKAUD-live.mp3")).toBe("my song");
    expect(queryFromFile("Artist - Title (Official Audio) 320kbps.m4a")).toBe("Artist Title");
  });

  it("puts the matching cut first and drops songs without lyrics", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify([
              { id: 1, trackName: "long", artistName: "a", duration: 200, plainLyrics: "x" },
              { id: 2, trackName: "none", artistName: "a", duration: 48, plainLyrics: null },
              {
                id: 3,
                trackName: "right",
                artistName: "a",
                duration: 49,
                syncedLyrics: "[00:01.00]x",
              },
            ]),
          ),
      ),
    );
    expect((await searchSongs("q", 48)).map((hit) => hit.title)).toEqual(["right", "long"]);
  });
});
