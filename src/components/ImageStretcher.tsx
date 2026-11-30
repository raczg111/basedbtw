import { useEffect, useState } from "react";
import { DropZone } from "./DropZone";

export function ImageStretcher() {
  const [file, setFile] = useState<{ url: string; video: boolean } | null>(null);
  const [w, setW] = useState(100);
  const [h, setH] = useState(100);
  useEffect(() => () => { if (file) URL.revokeObjectURL(file.url); }, [file]);

  return (
    <div className="space-y-6">
      <DropZone accept="image/*,video/*" label="Drop a picture or video here, or click to choose" onFile={(f) => { setFile({ url: URL.createObjectURL(f), video: f.type.startsWith("video") }); setW(100); setH(100); }} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Slider label="Width" value={w} set={setW} />
        <Slider label="Height" value={h} set={setH} />
      </div>
      <div className="flex min-h-80 items-center justify-center overflow-auto rounded-xl border border-border bg-muted/40 p-4">
        {!file ? <p className="text-muted-foreground">Your picture or video will show here</p> : file.video ? (
          <video src={file.url} controls loop className="max-w-none object-fill" style={{ width: `${w * 4}px`, height: `${h * 2.4}px` }} />
        ) : (
          <img src={file.url} alt="Uploaded" className="max-w-none object-fill" style={{ width: `${w * 4}px`, height: `${h * 2.4}px` }} />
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
