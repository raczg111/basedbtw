import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { Bratify } from "@/components/Bratify";
import { ImageStretcher } from "@/components/ImageStretcher";
import { Mashup } from "@/components/Mashup";
import { SongLab } from "@/components/SongLab";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Basedbtw — image stretcher, song lab and brat lyrics" },
      {
        name: "description",
        content:
          "Stretch pictures and videos, change song speed and pitch, add bass boost and distortion, mash a song with a video, and turn a song plus lyrics into a beat-synced brat lyric video.",
      },
      { property: "og:title", content: "Basedbtw — image stretcher, song lab and brat lyrics" },
      {
        property: "og:description",
        content:
          "Stretch pictures and videos, change song speed and pitch, add bass boost and distortion, mash a song with a video, and turn a song plus lyrics into a beat-synced brat lyric video.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Index,
});

function Index() {
  const [tab, setTab] = useState<"image" | "song" | "mashup" | "bratify">("image");
  const buttons = useRef<Record<string, HTMLButtonElement | null>>({});
  const [pill, setPill] = useState({ x: 0, w: 0 });
  useEffect(() => {
    const measure = () => {
      const b = buttons.current[tab];
      if (b) setPill({ x: b.offsetLeft, w: b.offsetWidth });
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [tab]);
  return (
    <main className="studio-content mx-auto max-w-4xl px-4 py-10">
      <h1 className="text-4xl font-black">Basedbtw</h1>
      <nav
        className="tab-nav relative mt-6 mb-8 inline-flex flex-wrap gap-1 rounded-lg border border-border bg-card p-1"
        aria-label="Studio tools"
      >
        <span
          className="tab-pill"
          aria-hidden="true"
          style={{ width: pill.w, transform: `translateX(${pill.x}px)`, opacity: pill.w ? 1 : 0 }}
        />
        {(["image", "song", "mashup", "bratify"] as const).map((t) => (
          <Button
            key={t}
            ref={(el) => {
              buttons.current[t] = el;
            }}
            onClick={() => setTab(t)}
            aria-pressed={tab === t}
            variant="ghost"
            className="tab-button relative z-10 px-6 font-bold"
          >
            {t.toUpperCase()}
          </Button>
        ))}
      </nav>
      <div className="tab-panel" hidden={tab !== "image"}>
        <ImageStretcher />
      </div>
      <div className="tab-panel" hidden={tab !== "song"}>
        <SongLab />
      </div>
      <div className="tab-panel" hidden={tab !== "mashup"}>
        <Mashup />
      </div>
      <div className="tab-panel" hidden={tab !== "bratify"}>
        <Bratify />
      </div>
    </main>
  );
}
