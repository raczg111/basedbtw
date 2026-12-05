import { useEffect, useRef, useState } from "react";
import yes from "@/assets/custom-sticker-one.asset.json";
import tube from "@/assets/custom-sticker-two.asset.json";
import gym from "@/assets/custom-sticker-three.asset.json";
import pose from "@/assets/custom-sticker-four.asset.json";
import portrait from "@/assets/custom-sticker-five.asset.json";
import chess from "@/assets/custom-sticker-six.asset.json";
import { Button } from "./ui/button";
const stickers = [
  { url: yes.url, label: "YES sticker" }, { url: gym.url, label: "Gym sticker" },
  { url: tube.url, label: "Tube sticker" }, { url: pose.url, label: "Pose sticker" },
  { url: portrait.url, label: "Portrait sticker" }, { url: chess.url, label: "Chess sticker" },
  { url: "/stickers/outdoor-sticker.jpg", label: "Outdoor portrait sticker" },
  { url: "/stickers/curly-sticker.jpg", label: "Curly hair portrait sticker" },
  { url: "/stickers/jet-sticker.jpg", label: "Fighter jet afterburner sticker" },
];
function Sticker({ index, slot }: { index: number; slot: number }) {
  const sticker = stickers[index];
  const [burst, setBurst] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  if (!sticker) return null;
  return <div className={`sticker-slot sticker-slot-${slot}`}><Button variant="ghost" className={`sticker ${burst ? "sticker-pop" : ""}`} aria-label={sticker.label} title={sticker.label} onClick={() => {
    setBurst(true); if (timer.current) clearTimeout(timer.current); timer.current = setTimeout(() => setBurst(false), 1100);
  }}><span className="sticker-art"><img src={sticker.url} alt="" draggable={false} /></span></Button></div>;
}
export function Stickers({ footer = false }: { footer?: boolean }) {
  const [offset, setOffset] = useState(0);
  useEffect(() => { setOffset(Math.floor(Math.random() * stickers.length)); }, []);
  return <aside className={footer ? "sticker-footer" : "sticker-wall"} aria-label="Stickers">
    {Array.from({ length: stickers.length }, (_, i) => <Sticker key={i} slot={i} index={(i + offset) % stickers.length} />)}
  </aside>;
}
