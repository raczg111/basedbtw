import type { FFmpeg } from "@ffmpeg/ffmpeg";
import ffmpegWasmAsset from "@/assets/ffmpeg-core.wasm.asset.json";
import { bassBoostFilter } from "./bass-boost";
import { clipEnd, type Clip } from "./mashup";

export type ExportProgress = (progress: number) => void;

export type ExportedFile = {
  blob: Blob;
  filename: string;
};

let ffmpegInstance: Promise<FFmpeg> | null = null;
let queue: Promise<unknown> = Promise.resolve();
let fileId = 0;

async function loadFFmpeg() {
  const { FFmpeg } = await import("@ffmpeg/ffmpeg");
  const ffmpeg = new FFmpeg();
  await ffmpeg.load({ coreURL: "/wasm/ffmpeg-core.js", wasmURL: ffmpegWasmAsset.url });
  return ffmpeg;
}

function getFFmpeg() {
  ffmpegInstance ??= loadFFmpeg().catch((error: unknown) => {
    ffmpegInstance = null;
    throw error;
  });
  return ffmpegInstance;
}

function runExclusive<T>(job: () => Promise<T>): Promise<T> {
  const result = queue.then(job, job);
  queue = result.catch(() => undefined);
  return result;
}

export function outputBasename(filename: string) {
  return filename.replace(/\.[^.]+$/, "").trim() || "media";
}

export function evenExportSize(size: number) {
  return Math.max(2, Math.round(size / 2) * 2);
}

export function atempoFilters(rate: number) {
  const filters: string[] = [];
  let remaining = rate;
  while (remaining < 0.5) {
    filters.push("atempo=0.5");
    remaining /= 0.5;
  }
  while (remaining > 2) {
    filters.push("atempo=2");
    remaining /= 2;
  }
  filters.push(`atempo=${remaining.toFixed(6)}`);
  return filters.join(",");
}

export function speedFilter(rate: number, pitchChanges: boolean) {
  if (!pitchChanges) return atempoFilters(rate);
  return `aformat=sample_rates=44100,asetrate=${Math.round(44100 * rate)},aresample=44100`;
}

export function distortionExpression(drive: number, character: string, channel = 0) {
  const k = 1 + (drive / 100) * 50;
  const sample = `val(${channel})`;
  if (character === "Hard") return `clip(${sample}*${k}*0.5,-1,1)`;
  if (character === "Fuzz")
    return `if(gt(${sample},0),1-exp(-${k}*${sample}),-(1-exp(${k}*${sample}*0.5))*0.8)`;
  if (character === "Fold") return `sin(${sample}*(1+${(drive / 100) * 8})*PI/2)`;
  return `((exp(${2 * k}*${sample})-1)/(exp(${2 * k}*${sample})+1))/${Math.tanh(k)}`;
}

async function convert<T>(
  file: File,
  extension: "mp4" | "mp3",
  makeArgs: (input: string, output: string) => string[],
  onProgress: ExportProgress,
  finish: (data: Uint8Array<ArrayBuffer>, output: string) => T,
): Promise<T> {
  return runExclusive(async () => {
    const ffmpeg = await getFFmpeg();
    const id = ++fileId;
    const input = `input-${id}.${
      file.name
        .split(".")
        .pop()
        ?.replace(/[^a-z0-9]/gi, "") || "media"
    }`;
    const output = `output-${id}.${extension}`;
    const progress = ({ progress: value }: { progress: number; time: number }) => {
      if (Number.isFinite(value)) onProgress(Math.max(0, Math.min(1, value)));
    };
    const logs: string[] = [];
    const log = ({ message }: { message: string }) => {
      logs.push(message);
      if (logs.length > 30) logs.shift();
    };

    try {
      const { fetchFile } = await import("@ffmpeg/util");
      await ffmpeg.writeFile(input, await fetchFile(file));
      ffmpeg.on("progress", progress);
      ffmpeg.on("log", log);
      const code = await ffmpeg.exec(makeArgs(input, output));
      if (code !== 0) {
        console.error("Media conversion failed", logs.join("\n"));
        throw new Error(
          `The converter could not process this ${extension === "mp4" ? "video" : "song"}. Try another file.`,
        );
      }
      const data = await ffmpeg.readFile(output);
      if (typeof data === "string") throw new Error("The converter returned an invalid file.");
      onProgress(1);
      return finish(new Uint8Array(data), output);
    } finally {
      ffmpeg.off("progress", progress);
      ffmpeg.off("log", log);
      await Promise.allSettled([ffmpeg.deleteFile(input), ffmpeg.deleteFile(output)]);
    }
  });
}

export async function exportVideo(
  file: File,
  width: number,
  height: number,
  onProgress: ExportProgress,
): Promise<ExportedFile> {
  return convert(
    file,
    "mp4",
    (input, output) => [
      "-i",
      input,
      "-map",
      "0:v:0",
      "-map",
      "0:a?",
      "-vf",
      `scale=${evenExportSize(width)}:${evenExportSize(height)}:flags=fast_bilinear,setsar=1`,
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-crf",
      "26",
      "-tune",
      "fastdecode",
      "-c:a",
      "aac",
      "-b:a",
      "128k",
      "-movflags",
      "+faststart",
      output,
    ],
    onProgress,
    (data) => ({
      blob: new Blob([data.buffer], { type: "video/mp4" }),
      filename: `${outputBasename(file.name)}-stretched.mp4`,
    }),
  );
}

export type AudioExportSettings = {
  speed: number;
  pitchChanges: boolean;
  distortion: boolean;
  drive: number;
  tone: number;
  mix: number;
  character: string;
  bassBoost: number;
};

export function songAudioFilter(settings: AudioExportSettings, input = "0:a", output = "out") {
  const speed = speedFilter(settings.speed / 100, settings.pitchChanges);
  const bass = bassBoostFilter(settings.bassBoost);
  return settings.distortion
    ? `[${input}]${speed},aformat=channel_layouts=stereo,asplit=2[dry][wet];[wet]aeval=exprs='${distortionExpression(settings.drive, settings.character, 0)}|${distortionExpression(settings.drive, settings.character, 1)}':channel_layout=stereo,lowpass=frequency=${Math.round(300 * Math.pow(60, settings.tone / 100))},volume=${((settings.mix / 100) * 0.7).toFixed(4)}[wetout];[dry]volume=${(1 - settings.mix / 100).toFixed(4)}[dryout];[dryout][wetout]amix=inputs=2:duration=first:normalize=0,${bass}[${output}]`
    : `[${input}]${speed},${bass}[${output}]`;
}

export async function exportSong(
  file: File,
  settings: AudioExportSettings,
  onProgress: ExportProgress,
): Promise<ExportedFile> {
  return convert(
    file,
    "mp3",
    (input, output) => {
      const filter = songAudioFilter(settings);
      return [
        "-i",
        input,
        "-vn",
        "-filter_complex",
        filter,
        "-map",
        "[out]",
        "-c:a",
        "libmp3lame",
        "-b:a",
        "128k",
        output,
      ];
    },
    onProgress,
    (data) => ({
      blob: new Blob([data.buffer], { type: "audio/mpeg" }),
      filename: `${outputBasename(file.name)}-edited.mp3`,
    }),
  );
}

const num = (value: number) => value.toFixed(3);

export type MashupSpec = {
  video: Clip;
  audio: Clip;
  width: number;
  height: number;
  /** Song effects; its `speed` is ignored because the song clip has its own. */
  fx: AudioExportSettings;
  /** Song volume in percent. */
  volume: number;
  /** On-purpose quality loss, 0 (clean) to 100 (tiny resolution, almost no colour). */
  distort: number;
};

/** What the quality distorter does at a given amount; the live preview uses the same numbers. */
export function distortLevels(amount: number) {
  const a = Math.max(0, Math.min(100, amount)) / 100;
  return {
    /** How many times smaller the picture is drawn before it is blown back up (lower resolution). */
    shrink: 1 + a * 15,
    /** Colour vibrancy: 1 is normal, near 0 is almost grey. */
    saturation: 1 - a * 0.92,
  };
}

/** Builds the filter graph: each clip is trimmed, sped up or slowed down on its own, then placed on the timeline. */
export function mashupGraph(spec: MashupSpec) {
  const { video, audio } = spec;
  const total = Math.max(clipEnd(video), clipEnd(audio));
  const w = evenExportSize(spec.width),
    h = evenExportSize(spec.height);
  const level = distortLevels(spec.distort);
  const videoChain = [
    `trim=start=${num(video.trimStart)}:end=${num(video.trimEnd)}`,
    `setpts=(PTS-STARTPTS)/${(video.speed / 100).toFixed(6)}`,
  ];
  if (spec.distort > 0) {
    // Lower the resolution (draw small, blow back up smoothly) and drain the colour.
    const lowW = Math.min(w, Math.max(16, evenExportSize(w / level.shrink)));
    const lowH = Math.min(h, Math.max(16, evenExportSize(h / level.shrink)));
    videoChain.push(
      `scale=${lowW}:${lowH}:flags=bilinear`,
      `eq=saturation=${level.saturation.toFixed(3)}`,
      `scale=${w}:${h}:flags=bilinear`,
    );
  } else {
    videoChain.push(`scale=${w}:${h}:flags=fast_bilinear`);
  }
  videoChain.push("setsar=1");
  const before = video.offset,
    after = Math.max(0, total - clipEnd(video));
  if (before > 0.001 || after > 0.001)
    videoChain.push(
      `tpad=start_mode=add:start_duration=${num(before)}:stop_mode=add:stop_duration=${num(after)}:color=black`,
    );

  const tail = [`volume=${(spec.volume / 100).toFixed(3)}`];
  if (audio.offset > 0.001) tail.push(`adelay=${Math.round(audio.offset * 1000)}:all=1`);
  tail.push(`apad=whole_dur=${num(total)}`);

  const filter = [
    `[0:v]${videoChain.join(",")}[vout]`,
    `[1:a]atrim=start=${num(audio.trimStart)}:end=${num(audio.trimEnd)},asetpts=PTS-STARTPTS[at]`,
    songAudioFilter({ ...spec.fx, speed: audio.speed }, "at", "fx"),
    `[fx]${tail.join(",")}[out]`,
  ].join(";");
  return { filter, duration: total };
}

export async function exportMashup(
  video: File,
  song: File,
  spec: MashupSpec,
  onProgress: ExportProgress,
): Promise<ExportedFile> {
  return runExclusive(async () => {
    const ffmpeg = await getFFmpeg();
    const id = ++fileId;
    const ext = (f: File) =>
      f.name
        .split(".")
        .pop()
        ?.replace(/[^a-z0-9]/gi, "") || "media";
    const vIn = `mv-${id}.${ext(video)}`,
      aIn = `ma-${id}.${ext(song)}`,
      out = `mash-${id}.mp4`;
    const progress = ({ progress: value }: { progress: number }) => {
      if (Number.isFinite(value)) onProgress(Math.max(0, Math.min(1, value)));
    };
    try {
      const { fetchFile } = await import("@ffmpeg/util");
      await ffmpeg.writeFile(vIn, await fetchFile(video));
      await ffmpeg.writeFile(aIn, await fetchFile(song));
      ffmpeg.on("progress", progress);
      const { filter, duration } = mashupGraph(spec);
      const code = await ffmpeg.exec([
        "-i",
        vIn,
        "-i",
        aIn,
        "-filter_complex",
        filter,
        "-map",
        "[vout]",
        "-map",
        "[out]",
        "-t",
        num(duration),
        "-c:v",
        "libx264",
        "-preset",
        "ultrafast",
        "-crf",
        "26",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-b:a",
        "160k",
        "-movflags",
        "+faststart",
        out,
      ]);
      if (code !== 0) throw new Error("The mashup couldn't be made. Try other files.");
      const data = await ffmpeg.readFile(out);
      if (typeof data === "string") throw new Error("The converter returned an invalid file.");
      onProgress(1);
      return {
        blob: new Blob([new Uint8Array(data).buffer], { type: "video/mp4" }),
        filename: `${outputBasename(video.name)}-mashup.mp4`,
      };
    } finally {
      ffmpeg.off("progress", progress);
      await Promise.allSettled([
        ffmpeg.deleteFile(vIn),
        ffmpeg.deleteFile(aIn),
        ffmpeg.deleteFile(out),
      ]);
    }
  });
}

/** Brat lyric video: one still frame per lyric flash, joined with exact durations, plus the trimmed song. */
export async function exportBratVideo(
  frames: { png: Uint8Array; duration: number }[],
  audio: File,
  start: number,
  length: number,
  onProgress: ExportProgress,
): Promise<ExportedFile> {
  return runExclusive(async () => {
    const ffmpeg = await getFFmpeg();
    const id = ++fileId;
    const { fetchFile } = await import("@ffmpeg/util");
    const ext =
      audio.name
        .split(".")
        .pop()
        ?.replace(/[^a-z0-9]/gi, "") || "mp3";
    const audioName = `brat-audio-${id}.${ext}`,
      list = `brat-${id}.txt`,
      output = `brat-${id}.mp4`;
    const names = frames.map((_, i) => `brat-${id}-${i}.png`);
    const progress = ({ progress: value }: { progress: number }) => {
      if (Number.isFinite(value)) onProgress(Math.max(0, Math.min(1, value)));
    };
    const logs: string[] = [];
    const log = ({ message }: { message: string }) => {
      logs.push(message);
      if (logs.length > 40) logs.shift();
    };
    try {
      await ffmpeg.writeFile(audioName, await fetchFile(audio));
      for (let i = 0; i < frames.length; i++) await ffmpeg.writeFile(names[i]!, frames[i]!.png);
      const lines = frames.map((f, i) => `file '${names[i]}'\nduration ${f.duration.toFixed(3)}`);
      await ffmpeg.writeFile(
        list,
        new TextEncoder().encode(`${lines.join("\n")}\nfile '${names[names.length - 1]}'\n`),
      );
      ffmpeg.on("progress", progress);
      ffmpeg.on("log", log);
      const code = await ffmpeg.exec([
        "-f",
        "concat",
        "-safe",
        "0",
        "-i",
        list,
        "-ss",
        num(start),
        "-t",
        num(length),
        "-i",
        audioName,
        "-map",
        "0:v",
        "-map",
        "1:a",
        "-vf",
        "fps=30,format=yuv420p",
        "-c:v",
        "libx264",
        "-preset",
        "ultrafast",
        "-tune",
        "stillimage",
        "-c:a",
        "aac",
        "-b:a",
        "160k",
        "-t",
        num(length),
        "-movflags",
        "+faststart",
        output,
      ]);
      if (code !== 0) {
        console.error("Brat video conversion failed", logs.join("\n"));
        throw new Error("The brat video couldn't be made. Try another song.");
      }
      const data = await ffmpeg.readFile(output);
      if (typeof data === "string") throw new Error("The converter returned an invalid file.");
      onProgress(1);
      return {
        blob: new Blob([new Uint8Array(data).buffer], { type: "video/mp4" }),
        filename: `${outputBasename(audio.name)}-brat.mp4`,
      };
    } finally {
      ffmpeg.off("progress", progress);
      ffmpeg.off("log", log);
      await Promise.allSettled(
        [audioName, list, output, ...names].map((n) => ffmpeg.deleteFile(n)),
      );
    }
  });
}
