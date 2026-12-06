import { useRef, type MutableRefObject, type PointerEvent as ReactPointerEvent } from "react";
import { Film, Music } from "lucide-react";
import { clipLength, formatTime, type Clip } from "@/lib/mashup";

export type ClipKind = "video" | "audio";

type Props = {
  video: Clip | null;
  audio: Clip | null;
  pps: number;
  total: number;
  videoName: string;
  audioName: string;
  videoDuration: number;
  audioDuration: number;
  thumbs: string[];
  peaks: number[];
  playheadRef: MutableRefObject<HTMLDivElement | null>;
  onSeek: (seconds: number) => void;
  onMove: (kind: ClipKind, dt: number) => void;
  onTrimStart: (kind: ClipKind, dt: number) => void;
  onTrimEnd: (kind: ClipKind, dt: number) => void;
};

type Drag = { kind: ClipKind; mode: "move" | "start" | "end"; lastX: number };

function Waveform({ peaks, from, to }: { peaks: number[]; from: number; to: number }) {
  const slice = peaks.slice(Math.floor(from * peaks.length), Math.max(Math.floor(from * peaks.length) + 1, Math.ceil(to * peaks.length)));
  if (!slice.length) return null;
  const d = slice.map((p, i) => `M${i + 0.5},${20 - Math.max(1, p * 18)}V${20 + Math.max(1, p * 18)}`).join("");
  return <svg className="clip-wave" viewBox={`0 0 ${slice.length} 40`} preserveAspectRatio="none" aria-hidden="true"><path d={d} /></svg>;
}

export function MashupTimeline(props: Props) {
  const { video, audio, pps, total, thumbs, peaks, playheadRef } = props;
  const drag = useRef<Drag | null>(null);
  const width = Math.max(total + 2, 14) * pps;
  const step = pps >= 110 ? 1 : pps >= 55 ? 2 : pps >= 28 ? 5 : 10;
  const ticks = Array.from({ length: Math.floor(width / pps / step) + 1 }, (_, i) => i * step);

  const seekFrom = (e: ReactPointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    props.onSeek(Math.max(0, (e.clientX - rect.left) / pps));
  };

  const start = (kind: ClipKind, mode: Drag["mode"]) => (e: ReactPointerEvent<HTMLElement>) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { kind, mode, lastX: e.clientX };
  };
  const move = (e: ReactPointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d) return;
    const dt = (e.clientX - d.lastX) / pps;
    d.lastX = e.clientX;
    if (d.mode === "move") props.onMove(d.kind, dt);
    else if (d.mode === "start") props.onTrimStart(d.kind, dt);
    else props.onTrimEnd(d.kind, dt);
  };
  const end = () => { drag.current = null; };

  const renderClip = (kind: ClipKind, clip: Clip | null, name: string, duration: number) => {
    if (!clip) {
      return <div className="timeline-lane"><span className="lane-empty">{kind === "video" ? <Film className="size-4" /> : <Music className="size-4" />}{kind === "video" ? "Add a video" : "Add a song"}</span></div>;
    }
    const w = clipLength(clip) * pps;
    const count = Math.max(1, Math.ceil(w / 70));
    return (
      <div className="timeline-lane">
        <div className={`timeline-clip clip-${kind}`} style={{ left: clip.offset * pps, width: w }}
          onPointerDown={start(kind, "move")} onPointerMove={move} onPointerUp={end} onPointerCancel={end}
          title={`${name} · ${clip.speed}% · starts at ${formatTime(clip.offset, true)}`}>
          {kind === "video" && thumbs.length > 0 && (
            <div className="clip-strip" aria-hidden="true">
              {Array.from({ length: count }, (_, k) => {
                const at = clip.trimStart + ((k + 0.5) / count) * (clip.trimEnd - clip.trimStart);
                return <img key={k} draggable={false} alt="" src={thumbs[Math.min(thumbs.length - 1, Math.floor((at / (duration || 1)) * thumbs.length))]} />;
              })}
            </div>
          )}
          {kind === "audio" && peaks.length > 0 && <Waveform peaks={peaks} from={clip.trimStart / (duration || 1)} to={clip.trimEnd / (duration || 1)} />}
          <span className="clip-label">{kind === "video" ? <Film className="size-3" /> : <Music className="size-3" />}<span className="truncate">{name}</span><b>{clip.speed}%</b></span>
          <span className="clip-handle clip-handle-start" onPointerDown={start(kind, "start")} onPointerMove={move} onPointerUp={end} onPointerCancel={end} aria-label="Trim start" />
          <span className="clip-handle clip-handle-end" onPointerDown={start(kind, "end")} onPointerMove={move} onPointerUp={end} onPointerCancel={end} aria-label="Trim end" />
        </div>
      </div>
    );
  };

  return (
    <div className="timeline-scroll" data-timeline-scroll>
      <div className="timeline-inner" style={{ width }}>
        <div className="timeline-ruler" onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); seekFrom(e); }} onPointerMove={(e) => { if (e.buttons) seekFrom(e); }}>
          {ticks.map((s) => <span key={s} className="tick" style={{ left: s * pps }}>{formatTime(s)}</span>)}
        </div>
        {renderClip("video", video, props.videoName, props.videoDuration)}
        {renderClip("audio", audio, props.audioName, props.audioDuration)}
        <div ref={playheadRef} className="timeline-playhead" aria-hidden="true" />
      </div>
    </div>
  );
}
