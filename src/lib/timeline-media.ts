// Small helpers that draw the timeline: a waveform for the song and a filmstrip for the video.

/** Loudness peaks (0..1) of a song, used to draw its waveform. */
export async function waveformPeaks(file: File, buckets = 240): Promise<number[]> {
  const ctx = new OfflineAudioContext(1, 1, 44100);
  const audio = await ctx.decodeAudioData(await file.arrayBuffer());
  const data = audio.getChannelData(0);
  const size = Math.max(1, Math.floor(data.length / buckets));
  const peaks: number[] = [];
  for (let b = 0; b < buckets; b++) {
    let max = 0;
    const end = Math.min(data.length, (b + 1) * size);
    for (let i = b * size; i < end; i += 8) max = Math.max(max, Math.abs(data[i] ?? 0));
    peaks.push(max);
  }
  const top = Math.max(...peaks, 0.001);
  return peaks.map((p) => p / top);
}

/** Evenly spaced small frames of a video. */
export async function videoThumbs(url: string, count = 10): Promise<string[]> {
  const video = document.createElement("video");
  video.muted = true;
  video.preload = "auto";
  video.src = url;
  await new Promise<void>((resolve, reject) => {
    video.onloadeddata = () => resolve();
    video.onerror = () => reject(new Error("The video couldn't be read."));
  });
  const canvas = document.createElement("canvas");
  canvas.width = 96;
  canvas.height = 54;
  const context = canvas.getContext("2d");
  if (!context) return [];
  const frames: string[] = [];
  for (let i = 0; i < count; i++) {
    const at = ((i + 0.5) / count) * (video.duration || 0);
    await new Promise<void>((resolve) => {
      const done = () => { video.removeEventListener("seeked", done); resolve(); };
      video.addEventListener("seeked", done);
      setTimeout(done, 1500);
      video.currentTime = at;
    });
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    frames.push(canvas.toDataURL("image/jpeg", 0.6));
  }
  video.removeAttribute("src");
  video.load();
  return frames;
}
