import { useEffect, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { AudioLines, Trophy, LogOut, UserRound } from "lucide-react";
import { Button } from "./ui/button";
import { Stickers } from "./Stickers";
import { useCommunityAuth } from "./CommunityAuth";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { registerOffline } from "@/lib/register-offline";
export function AppFrame({ children }: { children: ReactNode }) {
  const { user, askSignIn } = useCommunityAuth();
  useEffect(() => { void registerOffline(); }, []);
  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let frame = 0, previous = window.scrollY, target = 0, current = 0;
    const animate = () => {
      current += (target - current) * 0.08;
      target *= 0.94;
      document.documentElement.style.setProperty("--scroll-sway", `${current}px`);
      if (Math.abs(current) > 0.02 || Math.abs(target) > 0.02) frame = requestAnimationFrame(animate);
      else { frame = 0; document.documentElement.style.setProperty("--scroll-sway", "0px"); }
    };
    const update = () => {
      target = Math.max(-28, Math.min(28, window.scrollY - previous));
      previous = window.scrollY;
      if (!frame) frame = requestAnimationFrame(animate);
    };
    window.addEventListener("scroll", update, { passive: true });
    return () => { cancelAnimationFrame(frame); window.removeEventListener("scroll", update); document.documentElement.style.removeProperty("--scroll-sway"); };
  }, []);
  return <div className="app-frame">
    <header className="app-header sticky top-0 z-50 border-b border-border bg-background/95">
    <div className="mx-auto flex max-w-4xl flex-wrap items-center gap-2 px-4 py-3">
      <Link to="/" className="mr-auto text-2xl font-black">Basedbtw<span className="text-primary">.</span></Link>
      <nav className="flex gap-1" aria-label="Main navigation">
        <Button asChild variant="ghost"><Link to="/" activeProps={{ className: "bg-primary text-primary-foreground" }} activeOptions={{ exact: true }}><AudioLines /><span>Studio</span></Link></Button>
        <Button asChild variant="ghost"><Link to="/leaderboard" activeProps={{ className: "bg-primary text-primary-foreground" }}><Trophy /><span>Leaderboard</span></Link></Button>
      </nav>
      {user ? <Button variant="ghost" size="icon" aria-label="Sign out" title="Sign out" onClick={() => void supabase.auth.signOut().then(({ error }) => { if (error) toast.error("Couldn't sign out. Please try again."); })}><LogOut /></Button> : <Button variant="outline" onClick={askSignIn}><UserRound />Sign in</Button>}
    </div></header>
    <Stickers />
    <div className="relative z-10 mx-auto max-w-4xl">{children}</div>
    <Stickers footer />
  </div>;
}
