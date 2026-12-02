import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSongRecorder } from "./use-song-recorder";

class Recorder {
  static isTypeSupported = () => true;
  state = "inactive";
  mimeType = "audio/webm;codecs=opus";
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public stream: MediaStream) {}
  start = vi.fn(() => { this.state = "recording"; });
  stop = vi.fn(() => {
    this.state = "inactive";
    this.ondataavailable?.({ data: new Blob(["processed live audio"]) });
    this.onstop?.();
  });
}

describe("live song recording", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal("MediaRecorder", Recorder); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it("counts 3, 2, 1 for three seconds before playing and recording the processed stream", async () => {
    const stream = {} as MediaStream;
    const prepare = vi.fn(async () => stream);
    const play = vi.fn(async () => {});
    const pause = vi.fn();
    const { result } = renderHook(() => useSongRecorder({ prepare, play, pause }));
    await act(async () => { await result.current.start(); });
    expect(result.current.countdown).toBe(3);
    expect(play).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(1000); });
    expect(result.current.countdown).toBe(2);
    expect(play).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(1000); });
    expect(result.current.countdown).toBe(1);
    expect(play).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(1000); });
    expect(play).toHaveBeenCalledTimes(1);
    expect(result.current.phase).toBe("recording");
    act(() => { vi.advanceTimersByTime(2000); });
    expect(result.current.seconds).toBe(2);
    act(() => { result.current.stop(); });
    expect(result.current.phase).toBe("idle");
    expect(result.current.recording?.blob.size).toBe(20);
    expect(result.current.recording?.extension).toBe("webm");
    expect(pause).toHaveBeenCalledTimes(2);
  });

  it("cancels the countdown without playing or saving a recording", async () => {
    const play = vi.fn(async () => {});
    const { result } = renderHook(() => useSongRecorder({ prepare: async () => ({} as MediaStream), play, pause: vi.fn() }));
    await act(async () => { await result.current.start(); });
    act(() => { vi.advanceTimersByTime(1000); result.current.cancel(); vi.advanceTimersByTime(5000); });
    expect(play).not.toHaveBeenCalled();
    expect(result.current.phase).toBe("idle");
    expect(result.current.recording).toBeNull();
  });
});