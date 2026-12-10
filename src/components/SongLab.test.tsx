import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SongLab } from "./SongLab";

vi.mock("./PublishTrack", () => ({ PublishTrack: () => null }));
vi.mock("@/hooks/use-song-recorder", () => ({
  useSongRecorder: ({ play }: { play: () => Promise<void> }) => ({
    phase: "idle", countdown: 3, seconds: 0, recording: null, error: "",
    start: play, stop: vi.fn(), cancel: vi.fn(),
  }),
}));

describe("song recording start position", () => {
  afterEach(() => vi.restoreAllMocks());

  it.each([0, 42.5])("starts playback at the selected %s seconds without resetting it", async (position) => {
    const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:test-song");
    const { container } = render(<SongLab />);
    const input = container.querySelector<HTMLInputElement>('input[type="file"]');
    const audio = container.querySelector("audio");
    if (!input || !audio) throw new Error("Missing song controls");
    fireEvent.change(input, { target: { files: [new File(["audio"], "song.wav", { type: "audio/wav" })] } });
    Object.defineProperty(audio, "duration", { configurable: true, value: 120 });
    fireEvent.loadedMetadata(audio);
    fireEvent.change(screen.getByRole("slider", { name: "Position" }), { target: { value: String(position) } });
    expect(audio.currentTime).toBe(position);
    fireEvent.click(screen.getByRole("button", { name: /^Record$/ }));
    await waitFor(() => expect(play).toHaveBeenCalledTimes(1));
    expect(audio.currentTime).toBe(position);
  });
});