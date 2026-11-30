import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { ImageStretcher } from "@/components/ImageStretcher";
import { SongLab } from "@/components/SongLab";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Stretch & Spin — image stretcher and song speed lab" },
      { name: "description", content: "Stretch pictures and videos, speed up or slow down songs, toggle pitch and add distortion." },
      { property: "og:title", content: "Stretch & Spin" },
      { property: "og:description", content: "Stretch pictures and videos, change song speed, pitch and distortion." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Index,
});

function Index() {
  const [tab, setTab] = useState<"image" | "song">("image");
  return (
    <main className="mx-auto max-w-4xl px-4 py-10">
      <h1 className="text-4xl font-black tracking-tight">Stretch <span className="text-primary">&amp;</span> Spin</h1>
      <nav className="mt-6 mb-8 inline-flex rounded-xl border border-border bg-card p-1">
        {(["image", "song"] as const).map((t) => (
          <button key={t} onClick={() => setTab(t)} className={`rounded-lg px-6 py-2 font-bold tracking-widest ${tab === t ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}>{t.toUpperCase()}</button>
        ))}
      </nav>
      <div hidden={tab !== "image"}><ImageStretcher /></div>
      <div hidden={tab !== "song"}><SongLab /></div>
    </main>
  );
}
