import { useEffect, useRef, useState } from "react";
import { downloadBlob, record } from "./download";
import { DropZone } from "./DropZone";

export function ImageStretcher() {
  const [file, setFile] = useState<{ url: string; video: boolean } | null>(null);
  const [w, setW] = useState(100);
  const [h, setH] = useState(100);
  const [busy, setBusy] = useState(false);
  const media = useRef<HTMLImageElement & HTMLVideoElement>(null);
  const W = Math.round(w * 4), H = Math.round(h * 2.4);

  const save = () => {
    const el = media.current; if (!el || !file) return;
    const c = document.createElement("canvas"); c.width = W; c.height = H;
    const g = c.getContext("2d")!;
    if (!file.video) { g.drawImage(el, 0, 0, W, H); c.toBlob((b) => b && downloadBlob(b, "stretched.png"), "image/png"); return; }
    setBusy(true);
    const v = el; v.loop = false; v.currentTime = 0;
    const stream = c.captureStream(30);
    const vs = (v as unknown as { captureStream?: () => MediaStream }).captureStream?.();
    vs?.getAudioTracks().forEach((t) => stream.addTrack(t));
    let id = 0;
    const draw = () => { g.drawImage(v, 0, 0, W, H); id = requestAnimationFrame(draw); };
    const rec = record(stream, "video/webm", () => { draw(); void v.play(); }, (b) => { cancelAnimationFrame(id); v.loop = true; setBusy(false); downloadBlob(b, "stretched.webm"); });
    v.onended = () => { v.onended = null; rec.stop(); };
  };
  useEffect(() => () => { if (file) URL.revokeObjectURL(file.url); }, [file]);

  return (
    <div className="space-y-6">
      <DropZone accept="image/*,video/*" label="Drop a picture or video here, or click to choose" onFile={(f) => { setFile({ url: URL.createObjectURL(f), video: f.type.startsWith("video") }); setW(100); setH(100); }} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Slider label="Width" value={w} set={setW} />
        <Slider label="Height" value={h} set={setH} />
      </div>
      {file && <button onClick={save} disabled={busy} className="rounded-lg bg-primary px-5 py-3 font-bold text-primary-foreground disabled:opacity-50">{busy ? "Recording video… (plays to the end)" : file.video ? "Download video" : "Download picture"}</button>}
      <div className="flex min-h-80 items-center justify-center overflow-auto rounded-xl border border-border bg-muted/40 p-4">
        {!file ? <p className="text-muted-foreground">Your picture or video will show here</p> : file.video ? (
          <video ref={media} src={file.url} controls loop className="max-w-none object-fill" style={{ width: `${W}px`, height: `${H}px` }} />
        ) : (
          <img ref={media} src={file.url} alt="Uploaded" className="max-w-none object-fill" style={{ width: `${W}px`, height: `${H}px` }} />
        )}
      </div>
    </div>
  );
}

export function Slider({ label, value, set, min = 10, max = 300, unit = "%", step = 1 }: { label: string; value: number; set: (n: number) => void; min?: number; max?: number; unit?: string; step?: number }) {
  return (
    <label className="block rounded-lg border border-border bg-card p-3">
      <div className="mb-2 flex justify-between text-sm"><span className="font-medium">{label}</span><span className="font-mono text-primary">{value}{unit}</span></div>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => set(Number(e.target.value))} className="w-full accent-primary" aria-label={label} />
    </label>
  );
}
