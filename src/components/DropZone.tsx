import { useRef, useState } from "react";
import { UploadCloud } from "lucide-react";

export function DropZone({ accept, label, onFile }: { accept: string; label: string; onFile: (f: File) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  return (
    <button type="button" onClick={() => ref.current?.click()}
      onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files[0]; if (f) onFile(f); }}
      className={`drop-zone flex w-full flex-col items-center gap-3 rounded-xl border-2 border-dashed p-8 text-center ${over ? "is-over border-primary bg-primary/10" : "border-border hover:border-primary/60"}`}>
      <span className="drop-icon"><UploadCloud className="size-6" /></span>
      <span className="text-muted-foreground">{label}</span>
      <input ref={ref} type="file" accept={accept} hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = ""; }} />
    </button>
  );
}
