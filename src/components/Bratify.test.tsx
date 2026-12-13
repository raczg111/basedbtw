import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Bratify } from "./Bratify";

const alignBratLyrics = vi.fn();

vi.mock("@/lib/bratify.functions", () => ({
  alignBratLyrics: (...args: unknown[]) => alignBratLyrics(...args),
}));
vi.mock("@/lib/media-export", () => ({ exportBratVideo: vi.fn() }));

const songRate = 44100;
const songSeconds = 25;
const songLength = Math.floor(songRate * songSeconds);
const songChannel = new Float32Array(songLength);
for (let i = Math.floor(0.5 * songRate); i < Math.floor(1.5 * songRate); i++) {
  songChannel[i] = Math.sin((2 * Math.PI * 880 * i) / songRate) * 0.6;
}

class FakeAudioContext {
  destination = {};
  decodeAudioData = vi.fn(async () => ({
    duration: songSeconds,
    sampleRate: songRate,
    length: songLength,
    getChannelData: () => songChannel,
  }));
  close = vi.fn(async () => {});
  createMediaElementSource = vi.fn(() => ({ connect: vi.fn() }));
  resume = vi.fn(async () => {});
}

function fakeCanvas() {
  return {
    save: () => {},
    restore: () => {},
    setTransform: () => {},
    fillRect: () => {},
    measureText: (text: string) => ({ width: text.length * 12 }),
    fillText: () => {},
    filter: "",
    fillStyle: "",
    font: "",
    textAlign: "",
    textBaseline: "",
  } as unknown as CanvasRenderingContext2D;
}

describe("Bratify", () => {
  beforeEach(() => {
    vi.stubGlobal("AudioContext", FakeAudioContext);
    vi.stubGlobal(
      "requestAnimationFrame",
      vi.fn(() => 1),
    );
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      writable: true,
      value: vi.fn(() => "blob:brat-song"),
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      writable: true,
      value: vi.fn(),
    });
    Object.defineProperty(File.prototype, "arrayBuffer", {
      configurable: true,
      writable: true,
      value: async () => new ArrayBuffer(16),
    });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(fakeCanvas() as never);
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    alignBratLyrics.mockReset();
  });

  const uploadSong = (container: HTMLElement) => {
    const input = container.querySelector<HTMLInputElement>('input[type="file"]');
    if (!input) throw new Error("Missing song input");
    fireEvent.change(input, {
      target: { files: [new File(["audio"], "song.wav", { type: "audio/wav" })] },
    });
  };

  it("keeps the video button disabled until a song and lyrics exist", async () => {
    const { container } = render(<Bratify />);
    expect(screen.getByRole("button", { name: "Make brat video" })).toBeDisabled();
    uploadSong(container);
    await waitFor(() => expect(screen.getByText(/word hits|No vocals found/)).toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Make brat video" })).toBeDisabled();
  });

  it("finds the sung words, builds flashes and enables the video once lyrics are pasted", async () => {
    const { container } = render(<Bratify />);
    uploadSong(container);
    await waitFor(() => expect(screen.getByText(/word hits|No vocals found/)).toBeInTheDocument());
    expect(screen.getByText(/sung phrase/)).toBeInTheDocument();
    fireEvent.change(screen.getByRole("textbox", { name: "Lyrics" }), {
      target: { value: "one two three four" },
    });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Make brat video" })).toBeEnabled(),
    );
    expect(screen.getByText(/lyric flashes/)).toBeInTheDocument();
  });

  it("switches between the singer's words and the beat grid", () => {
    render(<Bratify />);
    const vocals = screen.getByRole("button", { name: "Singer's words" });
    const beat = screen.getByRole("button", { name: "Beat grid" });
    expect(vocals).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(beat);
    expect(beat).toHaveAttribute("aria-pressed", "true");
    expect(vocals).toHaveAttribute("aria-pressed", "false");
  });

  it("shows AI timing when the gateway answers", async () => {
    alignBratLyrics.mockResolvedValue({
      ai: true,
      cues: [
        { text: "one", start: 0, end: 1 },
        { text: "two", start: 1, end: 2 },
      ],
    });
    const { container } = render(<Bratify />);
    uploadSong(container);
    await waitFor(() => expect(screen.getByText(/word hits|No vocals found/)).toBeInTheDocument());
    fireEvent.change(screen.getByRole("textbox", { name: "Lyrics" }), {
      target: { value: "one two" },
    });
    fireEvent.click(screen.getByRole("button", { name: "AI align" }));
    await waitFor(() =>
      expect(screen.getByText(/AI timed \d+ words/)).toBeInTheDocument(),
    );
    expect(alignBratLyrics).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ lyrics: "one two" }) }),
    );
  });

  it("listens with the AI detector automatically, without pressing the button", async () => {
    alignBratLyrics.mockResolvedValue({
      ai: true,
      cues: [{ text: "one two", start: 0, end: 3 }],
    });
    const { container } = render(<Bratify />);
    uploadSong(container);
    await waitFor(() => expect(screen.getByText(/word hits|No vocals found/)).toBeInTheDocument());
    fireEvent.change(screen.getByRole("textbox", { name: "Lyrics" }), {
      target: { value: "one two" },
    });
    await waitFor(() => expect(screen.getByText(/AI timed \d+ words/)).toBeInTheDocument(), {
      timeout: 4000,
    });
    expect(screen.getByText("AI timed")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Re-time with AI" })).toBeInTheDocument();
  });

  it("keeps the voice-band timing when AI is unavailable", async () => {
    alignBratLyrics.mockRejectedValue(new Error("configuration_error"));
    const { container } = render(<Bratify />);
    uploadSong(container);
    await waitFor(() => expect(screen.getByText(/word hits|No vocals found/)).toBeInTheDocument());
    fireEvent.change(screen.getByRole("textbox", { name: "Lyrics" }), {
      target: { value: "one two" },
    });
    fireEvent.click(screen.getByRole("button", { name: "AI align" }));
    await waitFor(() => expect(screen.getByText(/voice-band timing stays on/)).toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Make brat video" })).toBeEnabled();
  });

  it("asks for a clip with vocals when AI hears none", async () => {
    alignBratLyrics.mockResolvedValue({ ai: false, heard: true, cues: [] });
    const { container } = render(<Bratify />);
    uploadSong(container);
    await waitFor(() => expect(screen.getByText(/word hits|No vocals found/)).toBeInTheDocument());
    fireEvent.change(screen.getByRole("textbox", { name: "Lyrics" }), {
      target: { value: "one two" },
    });
    fireEvent.click(screen.getByRole("button", { name: "AI align" }));
    await waitFor(() =>
      expect(screen.getByText(/found no sung words in this clip/)).toBeInTheDocument(),
    );
  });

  it("says so, instead of guessing, when the AI sends no word times", async () => {
    alignBratLyrics.mockResolvedValue({ ai: true, heard: true, timed: false, cues: [], words: ["banana", "phone"] });
    const { container } = render(<Bratify />);
    uploadSong(container);
    await waitFor(() => expect(screen.getByText(/word hits|No vocals found/)).toBeInTheDocument());
    fireEvent.change(screen.getByRole("textbox", { name: "Lyrics" }), {
      target: { value: "one two" },
    });
    fireEvent.click(screen.getByRole("button", { name: "AI align" }));
    await waitFor(() => expect(screen.getByText(/sent no word times/)).toBeInTheDocument());
  });

  it("times words from the user's taps", async () => {
    alignBratLyrics.mockResolvedValue({ ai: false, cues: [] });
    vi.spyOn(HTMLMediaElement.prototype, "paused", "get").mockReturnValue(false);
    let now = 0;
    vi.spyOn(HTMLMediaElement.prototype, "currentTime", "get").mockImplementation(() => now);
    const { container } = render(<Bratify />);
    uploadSong(container);
    await waitFor(() => expect(screen.getByText(/word hits|No vocals found/)).toBeInTheDocument());
    fireEvent.change(screen.getByRole("textbox", { name: "Lyrics" }), {
      target: { value: "one two" },
    });
    await waitFor(() => expect(screen.getByRole("button", { name: "Tap to sync" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Tap to sync" }));
    const pad = await screen.findByRole("button", { name: "Tap when you hear: one" });
    now = 1;
    fireEvent.keyDown(pad, { key: " " });
    now = 2;
    fireEvent.pointerDown(screen.getByRole("button", { name: "Tap when you hear: two" }));
    expect(screen.getByText("Timed by your taps: 2 of 2 words.")).toBeInTheDocument();
  });

  it("fills the lyrics from a searched song", async () => {
    alignBratLyrics.mockResolvedValue({ ai: false, cues: [] });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify([
      { id: 1, trackName: "Found", artistName: "Band", duration: 200, plainLyrics: "la la", syncedLyrics: "" },
    ]))));
    render(<Bratify />);
    fireEvent.change(screen.getByRole("searchbox", { name: "Search for a song's lyrics" }), { target: { value: "found band" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Search" })[1]!);
    fireEvent.click(await screen.findByRole("button", { name: /Found/ }));
    expect(screen.getByRole("textbox", { name: "Lyrics" })).toHaveValue("la la");
  });

  it("loads a searched song and its lyrics without any upload", async () => {
    alignBratLyrics.mockResolvedValue({ ai: false, cues: [] });
    vi.stubGlobal("fetch", vi.fn(async (input: string) => {
      if (input.includes("lrclib")) return new Response(JSON.stringify([
        { id: 1, trackName: "Tune", artistName: "Band", duration: songSeconds, plainLyrics: "la la" },
      ]));
      if (input.includes("/stream")) return new Response("audio");
      return new Response(JSON.stringify({ data: [{ id: "a1", title: "Tune", duration: songSeconds, user: { name: "Band" } }] }));
    }));
    render(<Bratify />);
    fireEvent.change(screen.getByRole("searchbox", { name: "Search for a song" }), { target: { value: "tune" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Search" })[0]!);
    fireEvent.click(await screen.findByRole("button", { name: /Tune/ }));
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Lyrics" })).toHaveValue("la la"));
    expect(screen.getByText(/Loaded: Band - Tune.mp3/)).toBeInTheDocument();
  });

  it("imports an LRC pasted into the lyrics box and only uses the lines inside the clip", async () => {
    alignBratLyrics.mockResolvedValue({ ai: false, cues: [] });
    const { container } = render(<Bratify />);
    uploadSong(container);
    await waitFor(() => expect(screen.getByText(/word hits|No vocals found/)).toBeInTheDocument());
    fireEvent.change(screen.getByRole("textbox", { name: "Lyrics" }), {
      target: { value: "[ti:Test]\n[00:02.00]one two\n[00:05.00]three four\n[01:30.00]far away" },
    });
    await waitFor(() => expect(screen.getByText(/LRC loaded — Test · 3 lines/)).toBeInTheDocument());
    expect(screen.getByText(/using lines 1–2 for this clip/)).toBeInTheDocument();
    // The box shows the plain lyrics, without the timestamps.
    expect(screen.getByRole("textbox", { name: "Lyrics" })).toHaveValue("one two\nthree four\nfar away");
    await waitFor(() =>
      expect(alignBratLyrics).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ lyrics: "one two\nthree four" }) }),
      ),
      { timeout: 4000 },
    );
  });

  it("drops the LRC timestamps when the lyrics are edited or the LRC is cleared", async () => {
    alignBratLyrics.mockResolvedValue({ ai: false, cues: [] });
    const { container } = render(<Bratify />);
    uploadSong(container);
    await waitFor(() => expect(screen.getByText(/word hits|No vocals found/)).toBeInTheDocument());
    fireEvent.change(screen.getByRole("textbox", { name: "Lyrics" }), {
      target: { value: "[00:02.00]one two\n[00:05.00]three four" },
    });
    await waitFor(() => expect(screen.getByText(/LRC loaded/)).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Clear LRC" }));
    expect(screen.queryByText(/LRC loaded/)).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Lyrics" })).toHaveValue("one two\nthree four");
  });

  it("explains when a pasted timestamp file has nothing to time", async () => {
    render(<Bratify />);
    const file = new File(["not lrc"], "x.lrc", { type: "text/plain" });
    const input = screen.getByLabelText("Import LRC file") as HTMLInputElement;
    fireEvent.change(input, { target: { files: [file] } });
    await waitFor(() => expect(screen.getByText(/doesn't look like an LRC file/)).toBeInTheDocument(), { timeout: 3000 });
  });
});
