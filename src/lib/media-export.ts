import type { FFmpeg } from "@ffmpeg/ffmpeg";
import ffmpegWasmAsset from "@/assets/ffmpeg-core.wasm.asset.json";
import { bassBoostFilter } from "./bass-boost";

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
  if (character === "Fuzz") return `if(gt(${sample},0),1-exp(-${k}*${sample}),-(1-exp(${k}*${sample}*0.5))*0.8)`;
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
    const input = `input-${id}.${file.name.split(".").pop()?.replace(/[^a-z0-9]/gi, "") || "media"}`;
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
        throw new Error(`The converter could not process this ${extension === "mp4" ? "video" : "song"}. Try another file.`);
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
      "-i", input,
      "-map", "0:v:0",
      "-map", "0:a?",
      "-vf", `scale=${evenExportSize(width)}:${evenExportSize(height)}:flags=fast_bilinear,setsar=1`,
      "-c:v", "libx264",
      "-preset", "ultrafast",
      "-crf", "26",
      "-tune", "fastdecode",
      "-c:a", "aac",
      "-b:a", "128k",
      "-movflags", "+faststart",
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

export function songAudioFilter(settings: AudioExportSettings, input = "0:a") {
  const speed = speedFilter(settings.speed / 100, settings.pitchChanges);
  const bass = bassBoostFilter(settings.bassBoost);
  return settings.distortion
    ? `[${input}]${speed},aformat=channel_layouts=stereo,asplit=2[dry][wet];[wet]aeval=exprs='${distortionExpression(settings.drive, settings.character, 0)}|${distortionExpression(settings.drive, settings.character, 1)}':channel_layout=stereo,lowpass=frequency=${Math.round(300 * Math.pow(60, settings.tone / 100))},volume=${((settings.mix / 100) * 0.7).toFixed(4)}[wetout];[dry]volume=${(1 - settings.mix / 100).toFixed(4)}[dryout];[dryout][wetout]amix=inputs=2:duration=first:normalize=0,${bass}[out]`
    : `[${input}]${speed},${bass}[out]`;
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
        "-i", input,
        "-vn",
        "-filter_complex", filter,
        "-map", "[out]",
        "-c:a", "libmp3lame",
        "-b:a", "128k",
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

/** The video has its own speed, independent of the song, like a clip on a timeline. */
export function mashupFilter(width: number, height: number, settings: AudioExportSettings, videoSpeed = settings.speed) {
  const rate = Math.max(0.1, videoSpeed / 100);
  const retime = rate === 1 ? "" : `setpts=PTS/${rate.toFixed(6)},`;
  return `[0:v]${retime}scale=${evenExportSize(width)}:${evenExportSize(height)}:flags=fast_bilinear,setsar=1[vout];${songAudioFilter(settings, "1:a")}`;
}

export async function exportMashup(
  video: File,
  song: File,
  width: number,
  height: number,
  settings: AudioExportSettings,
  onProgress: ExportProgress,
  videoSpeed = settings.speed,
): Promise<ExportedFile> {
  return runExclusive(async () => {
    const ffmpeg = await getFFmpeg();
    const id = ++fileId;
    const ext = (f: File) => f.name.split(".").pop()?.replace(/[^a-z0-9]/gi, "") || "media";
    const vIn = `mv-${id}.${ext(video)}`, aIn = `ma-${id}.${ext(song)}`, out = `mash-${id}.mp4`;
    const progress = ({ progress: value }: { progress: number }) => { if (Number.isFinite(value)) onProgress(Math.max(0, Math.min(1, value))); };
    try {
      const { fetchFile } = await import("@ffmpeg/util");
      await ffmpeg.writeFile(vIn, await fetchFile(video));
      await ffmpeg.writeFile(aIn, await fetchFile(song));
      ffmpeg.on("progress", progress);
      const filter = mashupFilter(width, height, settings, videoSpeed);
      const code = await ffmpeg.exec(["-i", vIn, "-i", aIn, "-filter_complex", filter, "-map", "[vout]", "-map", "[out]", "-c:v", "libx264", "-preset", "ultrafast", "-crf", "26", "-c:a", "aac", "-b:a", "160k", "-shortest", "-movflags", "+faststart", out]);
      if (code !== 0) throw new Error("The mashup couldn't be made. Try other files.");
      const data = await ffmpeg.readFile(out);
      if (typeof data === "string") throw new Error("The converter returned an invalid file.");
      onProgress(1);
      return { blob: new Blob([new Uint8Array(data).buffer], { type: "video/mp4" }), filename: `${outputBasename(video.name)}-mashup.mp4` };
    } finally {
      ffmpeg.off("progress", progress);
      await Promise.allSettled([ffmpeg.deleteFile(vIn), ffmpeg.deleteFile(aIn), ffmpeg.deleteFile(out)]);
    }
  });
}
