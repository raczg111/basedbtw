import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useServerFn } from "@tanstack/react-start";
import { ListMusic, Pause, Play, Repeat, Repeat1, Shuffle, SkipBack, SkipForward, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "./ui/button";
import { trackAudioUrl } from "@/lib/leaderboard.functions";
import { deleteSong, loadSong, saveSong } from "@/lib/offline-songs";
import { nextTrackIndex, previousAction, type RepeatMode } from "@/lib/playlist-order";

type Song = { id: string; title: string; artist: string };
type Ctx = { has: (id: string) => boolean; add: (s: Song) => Promise<void>; saving: string | null };
const PlaylistContext = createContext<Ctx>({ has: () => false, add: async () => {}, saving: null });
export const usePlaylist = () => useContext(PlaylistContext);
const KEY = "basedbtw-playlist";

export function PlaylistPlayer({ children }: { children: ReactNode }) {
  const getUrl = useServerFn(trackAudioUrl);
  const audio = useRef<HTMLAudioElement>(null);
  const [songs, setSongs] = useState<Song[]>([]);
  const [index, setIndex] = useState(-1);
  const [src, setSrc] = useState("");
  const [playing, setPlaying] = useState(false);
  const [repeat, setRepeat] = useState<RepeatMode>("all");
  const [shuffle, setShuffle] = useState(false);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState<string | null>(null);
  const [time, setTime] = useState(0);
  const [length, setLength] = useState(0);
  const lastPrev = useRef(0);

  useEffect(() => { try { setSongs(JSON.parse(localStorage.getItem(KEY) || "[]")); } catch { /* empty */ } }, []);
  const persist = (next: Song[]) => { setSongs(next); localStorage.setItem(KEY, JSON.stringify(next)); };

  const add = useCallback(async (song: Song) => {
    setSaving(song.id);
    try {
      const { url } = await getUrl({ data: { trackId: song.id } });
      const res = await fetch(url);
      if (!res.ok) throw new Error();
      await saveSong(song.id, await res.blob());
      setSongs((prev) => { const next = prev.some((s) => s.id === song.id) ? prev : [...prev, song]; localStorage.setItem(KEY, JSON.stringify(next)); return next; });
      toast.success(`${song.title} saved — plays offline too`);
      setOpen(true);
    } catch { toast.error("Couldn't save this song. Check your connection."); }
    finally { setSaving(null); }
  }, [getUrl]);

  // Keyed on the song id, so adding or removing other songs never restarts what is playing.
  const currentId = songs[index]?.id;
  useEffect(() => {
    if (!currentId) { setSrc(""); return; }
    let url = "", alive = true;
    void loadSong(currentId).then((blob) => {
      if (!alive) return;
      if (!blob) { toast.error("This song isn't saved on this device."); return; }
      url = URL.createObjectURL(blob); setSrc(url);
    }).catch(() => { if (alive) toast.error("This song couldn't be loaded from this device."); });
    return () => { alive = false; if (url) URL.revokeObjectURL(url); };
  }, [currentId]);

  useEffect(() => { if (src) void audio.current?.play().catch(() => {}); }, [src]);

  const go = (dir: 1 | -1) => {
    if (!songs.length) return;
    if (dir === -1) {
      const now = Date.now(), a = audio.current;
      const action = previousAction(a && index >= 0 ? a.currentTime : 0, now - lastPrev.current);
      lastPrev.current = action === "restart" ? now : 0;
      if (action === "restart" && a) { a.currentTime = 0; setTime(0); void a.play().catch(() => {}); return; }
      setIndex((i) => (i <= 0 ? songs.length - 1 : i - 1));
      return;
    }
    const n = nextTrackIndex(index, songs.length, repeat === "one" ? "all" : repeat, shuffle);
    if (n !== null) setIndex(n);
  };
  const ended = () => {
    const n = nextTrackIndex(index, songs.length, repeat, shuffle);
    if (n === null) return;
    if (n === index && audio.current) { audio.current.currentTime = 0; void audio.current.play(); } else setIndex(n);
  };
  const remove = (id: string) => {
    const at = songs.findIndex((s) => s.id === id);
    persist(songs.filter((s) => s.id !== id)); void deleteSong(id);
    if (at === index) setIndex(-1); else if (at < index) setIndex(index - 1);
  };
  const toggle = () => {
    if (index < 0 && songs.length) { setIndex(shuffle ? Math.floor(Math.random() * songs.length) : 0); return; }
    const a = audio.current; if (!a) return; if (a.paused) void a.play(); else a.pause();
  };
  const current = songs[index];
  const fmt = (s: number) => (isFinite(s) ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}` : "0:00");
  const RepeatIcon = repeat === "one" ? Repeat1 : Repeat;

  return <PlaylistContext.Provider value={{ has: (id) => songs.some((s) => s.id === id), add, saving }}>
    {children}
    <audio ref={audio} src={src || undefined} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={ended} onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)} onLoadedMetadata={(e) => setLength(e.currentTarget.duration)} />
    {songs.length > 0 && <div className="playlist-dock">
      {open && <div className="playlist-panel">
        <div className="mb-2 flex items-center"><h2 className="mr-auto font-bold">Playlist · saved offline</h2><Button size="icon" variant="ghost" aria-label="Close playlist" onClick={() => setOpen(false)}><X /></Button></div>
        <ol className="max-h-64 space-y-1 overflow-y-auto">{songs.map((s, i) => <li key={s.id} className={`grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-md px-2 py-1 ${i === index ? "bg-primary/15" : ""}`}>
          <button className="playlist-item min-w-0 truncate rounded px-1 py-2 text-left" aria-current={i === index ? "true" : undefined} onClick={() => { if (i === index) toggle(); else setIndex(i); }}><span className="font-medium">{s.title}</span> <span className="text-xs text-muted-foreground">{s.artist}</span></button>
          <Button size="icon" variant="ghost" aria-label={`Remove ${s.title}`} onClick={() => remove(s.id)}><Trash2 /></Button>
        </li>)}</ol>
      </div>}
      <div className="playlist-bar">
        <Button size="icon" variant={open ? "secondary" : "ghost"} aria-expanded={open} aria-label={open ? "Hide playlist" : "Show playlist"} onClick={() => setOpen(!open)}><ListMusic /></Button>
        <div className="min-w-0 flex-1 cursor-pointer" onClick={() => setOpen(!open)}><p className="truncate font-bold">{current?.title ?? "Your playlist"}</p><p className="truncate text-xs text-muted-foreground">{current?.artist ?? `${songs.length} songs ready offline`}</p></div>
        <Button size="icon" variant={shuffle ? "default" : "ghost"} aria-pressed={shuffle} aria-label="Shuffle" title="Shuffle" onClick={() => setShuffle(!shuffle)}><Shuffle /></Button>
        <Button size="icon" variant="ghost" aria-label="Previous" title="Previous (tap twice to skip back)" onClick={() => go(-1)}><SkipBack /></Button>
        <Button size="icon" aria-label={playing ? "Pause" : "Play"} onClick={toggle} className={playing ? "playing-pulse" : ""}>{playing ? <Pause /> : <Play />}</Button>
        <Button size="icon" variant="ghost" aria-label="Next" onClick={() => go(1)}><SkipForward /></Button>
        <div className="playlist-seek">
          <span>{fmt(time)}</span>
          <input type="range" min={0} max={length || 0} step={0.1} value={Math.min(time, length || 0)} disabled={!src || !length} aria-label="Song position" className="accent-primary" onChange={(e) => { const v = Number(e.target.value); if (audio.current) audio.current.currentTime = v; setTime(v); }} />
          <span>{fmt(length)}</span>
        </div>
        <Button size="icon" variant={repeat === "off" ? "ghost" : "default"} aria-label={`Repeat: ${repeat}`} title={`Repeat: ${repeat}`} onClick={() => setRepeat(repeat === "off" ? "all" : repeat === "all" ? "one" : "off")}><RepeatIcon /></Button>
      </div>
    </div>}
  </PlaylistContext.Provider>;
}
