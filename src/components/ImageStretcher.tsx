import { useEffect, useRef, useState, type CSSProperties } from "react";
import { deliverFile, downloadBlob } from "./download";
import { DropZone } from "./DropZone";
import { exportVideo, type ExportedFile } from "@/lib/media-export";
import { scaledImageSize } from "@/lib/image-size";

type MediaFile = { url: string; video: boolean; source: File };

export function ImageStretcher() {
  const [file, setFile] = useState<MediaFile | null>(null);
  const [originalSize, setOriginalSize] = useState<{ width: number; height: number } | null>(null);
  const [w, setW] = useState(100);
  const [h, setH] = useState(100);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [ready, setReady] = useState<ExportedFile | null>(null);
  const [error, setError] = useState("");
  const media = useRef<HTMLImageElement & HTMLVideoElement>(null);
  const exportVersion = useRef(0);
  const pictureSize = originalSize ? scaledImageSize(originalSize.width, originalSize.height, w, h) : null;
  const W = !file?.video && pictureSize ? pictureSize.width : Math.round(w * 4);
  const H = !file?.video && pictureSize ? pictureSize.height : Math.max(2, Math.round(h * 1.2) * 2);

  useEffect(() => {
    exportVersion.current += 1;
    setReady(null);
    setProgress(0);
    setError("");
  }, [file, w, h, originalSize]);

  useEffect(() => () => { if (file) URL.revokeObjectURL(file.url); }, [file]);

  const save = async () => {
    const el = media.current;
    if (!el || !file) return;
    if (!file.video && !originalSize) return;
    const version = exportVersion.current;
    setBusy(true);
    setError("");
    setReady(null);

    try {
      if (!file.video) {
        const canvas = document.createElement("canvas");
        canvas.width = W;
        canvas.height = H;
        const context = canvas.getContext("2d");
        if (!context) throw new Error("Your browser could not prepare this picture.");
        context.drawImage(el, 0, 0, W, H);
        const blob = await new Promise<Blob>((resolve, reject) => {
          canvas.toBlob((result) => result ? resolve(result) : reject(new Error("The picture could not be exported.")), "image/png");
        });
        await deliverFile(blob, `${file.source.name.replace(/\.[^.]+$/, "") || "picture"}-stretched.png`);
        return;
      }

      const result = await exportVideo(file.source, W, H, (value) => {
        if (exportVersion.current === version) setProgress(value);
      });
      if (exportVersion.current === version) setReady(result);
    } catch (cause) {
      if (exportVersion.current === version) setError(cause instanceof Error ? cause.message : "The export failed. Please try another file.");
    } finally {
      if (exportVersion.current === version) setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <DropZone accept="image/*,video/*" label="Drop a picture or video here, or click to choose" onFile={(source) => { setOriginalSize(null); setFile({ url: URL.createObjectURL(source), video: source.type.startsWith("video"), source }); setW(100); setH(100); }} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Slider label="Width" value={w} set={setW} />
        <Slider label="Height" value={h} set={setH} />
      </div>

      <div className="space-y-3 rounded-xl border border-border bg-card p-4">
          <p className="text-sm font-medium">Output resolution: <span className="font-mono text-primary">{!file ? "Add a picture or video first" : !file.video && !originalSize ? "Loading picture…" : `${W} × ${H} px`}</span></p>
          <div className="flex flex-wrap gap-3">
            {ready ? (
              <button type="button" onClick={() => downloadBlob(ready.blob, ready.filename)} className="rounded-lg bg-accent px-5 py-3 font-bold text-accent-foreground">
                DOWNLOAD MP4
              </button>
            ) : (
              <button type="button" onClick={() => void save()} disabled={!file || busy || (!file.video && !originalSize)} className="rounded-lg bg-primary px-5 py-3 font-bold text-primary-foreground disabled:opacity-50">
                {!file ? "Download" : busy ? (file.video ? "Converting video…" : "Preparing picture…") : file.video ? "Convert to MP4" : "Download PNG"}
              </button>
            )}
          </div>
          {busy && file?.video && (
            <div className="space-y-2" aria-live="polite">
              <progress className="h-2 w-full accent-primary" max={1} value={progress} aria-label="Video export progress" />
              <p className="text-sm text-muted-foreground">Converting directly — {Math.round(progress * 100)}%. You don't need to play the video.</p>
            </div>
          )}
          {ready && <p className="text-sm text-muted-foreground" aria-live="polite">Your MP4 is ready: {ready.filename}</p>}
          {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
      </div>

      <div className="flex min-h-80 items-center justify-center overflow-hidden rounded-xl border border-border bg-muted/40 p-4">
        {!file ? <p className="text-muted-foreground">Your picture or video will show here</p> : file.video ? (
          <video ref={media} src={file.url} controls loop className="max-w-none object-fill" style={{ width: `min(100%, ${W}px, calc(70vh * ${W / H}))`, aspectRatio: `${W} / ${H}`, height: "auto" }} />
        ) : (
          <img key={file.url} ref={media} src={file.url} alt="Uploaded" onLoad={(event) => { const image = event.currentTarget; setOriginalSize({ width: image.naturalWidth, height: image.naturalHeight }); }} className="max-w-none object-fill" style={{ width: `min(100%, ${W}px, calc(70vh * ${W / H}))`, aspectRatio: `${W} / ${H}`, height: "auto" }} />
        )}
      </div>
    </div>
  );
}

export function Slider({ label, value, set, min = 10, max = 300, unit = "%", step = 1 }: { label: string; value: number; set: (n: number) => void; min?: number; max?: number; unit?: string; step?: number }) {
  const fill = max > min ? Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100)) : 0;
  return (
    <label className="block rounded-lg border border-border bg-card p-3" style={{ "--p": `${fill}%` } as CSSProperties}>
      <div className="mb-2 flex justify-between text-sm"><span className="font-medium">{label}</span><span className="font-mono text-primary">{value}{unit}</span></div>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => set(Number(e.target.value))} className="range-modern w-full accent-primary" aria-label={label} />
    </label>
  );
}
