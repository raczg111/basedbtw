import { useEffect, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { AudioLines, Trophy, LogOut, UserRound } from "lucide-react";
import { Button } from "./ui/button";
import { Stickers } from "./Stickers";
import { useCommunityAuth } from "./CommunityAuth";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
export function AppFrame({ children }: { children: ReactNode }) {
  const { user, askSignIn } = useCommunityAuth();
  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let frame = 0, previous = window.scrollY;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const delta = Math.max(-18, Math.min(18, window.scrollY - previous));
        document.documentElement.style.setProperty("--scroll-sway", `${delta * 0.6}px`);
        previous = window.scrollY;
      });
    };
    const settle = () => document.documentElement.style.setProperty("--scroll-sway", "0px");
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("scrollend", settle);
    return () => { cancelAnimationFrame(frame); window.removeEventListener("scroll", update); window.removeEventListener("scrollend", settle); };
  }, []);
  return <div className="app-frame">
    <Stickers />
    <header className="relative z-10 mx-auto flex max-w-4xl flex-wrap items-center gap-3 px-4 pt-8 pb-5">
      <Link to="/" className="mr-auto text-4xl font-black">Basedbtw<span className="text-primary">.</span></Link>
      <nav className="flex gap-1" aria-label="Main navigation">
        <Button asChild variant="ghost"><Link to="/" activeProps={{ className: "text-primary" }} activeOptions={{ exact: true }}><AudioLines /><span>Studio</span></Link></Button>
        <Button asChild variant="ghost"><Link to="/leaderboard" activeProps={{ className: "text-primary" }}><Trophy /><span>Leaderboard</span></Link></Button>
      </nav>
      {user ? <Button variant="ghost" size="icon" aria-label="Sign out" title="Sign out" onClick={() => void supabase.auth.signOut().then(({ error }) => { if (error) toast.error("Couldn't sign out. Please try again."); })}><LogOut /></Button> : <Button variant="outline" onClick={askSignIn}><UserRound />Sign in</Button>}
    </header>
    <div className="relative z-10">{children}</div>
    <Stickers footer />
  </div>;
}
