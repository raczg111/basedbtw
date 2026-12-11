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
      expect(screen.getByText(/AI heard the singer and timed 2 lyric flashes/)).toBeInTheDocument(),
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
    await waitFor(() => expect(screen.getByText(/AI heard the singer/)).toBeInTheDocument(), {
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
});
