import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { Blend, ImageIcon, MicVocal, Music2 } from "lucide-react";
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

const TOOLS = {
  image: {
    label: "Image",
    Icon: ImageIcon,
    title: "Stretch it",
    line: "Pull any picture or video wider or taller, then save it at full resolution.",
  },
  song: {
    label: "Song",
    Icon: Music2,
    title: "Bend the song",
    line: "Change speed and pitch, boost the bass, add distortion, and keep the take.",
  },
  mashup: {
    label: "Mashup",
    Icon: Blend,
    title: "Mash it up",
    line: "Put your song on your video and line them up on a timeline.",
  },
  bratify: {
    label: "Bratify",
    Icon: MicVocal,
    title: "Make it brat",
    line: "Flash every word the moment it is sung, then export the video.",
  },
} as const;
type Tool = keyof typeof TOOLS;

function Index() {
  const [tab, setTab] = useState<Tool>("image");
  const buttons = useRef<Record<string, HTMLButtonElement | null>>({});
  const [pill, setPill] = useState({ x: 0, w: 0 });
  useEffect(() => {
    const measure = () => {
      const b = buttons.current[tab];
      if (b) setPill({ x: b.offsetLeft, w: b.offsetWidth });
    };
    measure();
    // The web font lands after first paint and changes button widths.
    void document.fonts?.ready.then(measure);
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [tab]);
  return (
    <main className="studio-content mx-auto max-w-4xl px-4 pb-16 pt-10 sm:pt-16">
      {/* Keyed so the headline replays when the tool changes. */}
      <div key={tab} className="hero">
        <h1>{TOOLS[tab].title}</h1>
        <p>{TOOLS[tab].line}</p>
      </div>
      <nav
        className="tab-nav relative mb-8 mt-8 grid grid-cols-4 gap-1 rounded-full p-1 sm:inline-grid"
        aria-label="Studio tools"
      >
        <span
          className="tab-pill"
          aria-hidden="true"
          style={{ width: pill.w, transform: `translateX(${pill.x}px)`, opacity: pill.w ? 1 : 0 }}
        />
        {(Object.keys(TOOLS) as Tool[]).map((t) => {
          const { label, Icon } = TOOLS[t];
          return (
            <Button
              key={t}
              ref={(el) => {
                buttons.current[t] = el;
              }}
              onClick={() => setTab(t)}
              aria-pressed={tab === t}
              variant="ghost"
              className="tab-button relative z-10 h-10 rounded-full px-2 font-semibold sm:px-6"
            >
              <Icon className="hidden sm:block" />
              {label}
            </Button>
          );
        })}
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
