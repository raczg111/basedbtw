import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { ImageStretcher } from "@/components/ImageStretcher";
import { SongLab } from "@/components/SongLab";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Basedbtw — image stretcher and song lab" },
      { name: "description", content: "Stretch pictures and videos, change song speed and pitch, add bass boost and distortion, and record live edits with Basedbtw." },
      { property: "og:title", content: "Basedbtw — image stretcher and song lab" },
      { property: "og:description", content: "Stretch pictures and videos, change song speed and pitch, add bass boost and distortion, and record live edits with Basedbtw." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Index,
});

function Index() {
  const [tab, setTab] = useState<"image" | "song">("image");
  return (
    <main className="studio-content mx-auto max-w-4xl px-4 py-10">
      <h1 className="text-4xl font-black">Basedbtw</h1>
      <nav className="mt-6 mb-8 inline-flex gap-1 rounded-lg border border-border bg-card p-1" aria-label="Studio tools">
        {(["image", "song"] as const).map((t) => (
          <Button key={t} onClick={() => setTab(t)} aria-pressed={tab === t} variant={tab === t ? "default" : "ghost"} className="px-6 font-bold">{t.toUpperCase()}</Button>
        ))}
      </nav>
      <div hidden={tab !== "image"}><ImageStretcher /></div>
      <div hidden={tab !== "song"}><SongLab /></div>
    </main>
  );
}
