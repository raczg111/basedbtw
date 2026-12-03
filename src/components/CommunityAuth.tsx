import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { User } from "@supabase/supabase-js";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { lovable } from "@/integrations/lovable";
import { LovableMark } from "@lovable.dev/cloud-auth-js/react";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";

const AuthContext = createContext<{ user: User | null; askSignIn: () => void }>({ user: null, askSignIn: () => {} });
export const useCommunityAuth = () => useContext(AuthContext);
export function CommunityAuth({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const queryClient = useQueryClient();
  useEffect(() => {
    let active = true;
    void supabase.auth.getSession().then(({ data }) => { if (active) setUser(data.session?.user ?? null); });
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "INITIAL_SESSION" || event === "SIGNED_IN" || event === "SIGNED_OUT" || event === "USER_UPDATED") {
        setUser(session?.user ?? null);
        if (session) setOpen(false);
        if (event !== "INITIAL_SESSION") void queryClient.invalidateQueries({ queryKey: ["leaderboard"] });
      }
    });
    return () => { active = false; data.subscription.unsubscribe(); };
  }, [queryClient]);
  const signIn = async (provider: "google" | "lovable") => {
    setBusy(true); setError("");
    try {
      const result = await lovable.auth.signInWithOAuth(provider, { redirect_uri: window.location.origin + window.location.pathname });
      if (result.error) setError("Sign-in didn't finish. Please try again.");
    } catch { setError("Sign-in couldn't open. Please try again."); }
    finally { setBusy(false); }
  };
  return <AuthContext.Provider value={{ user, askSignIn: () => setOpen(true) }}>
    {children}
    <Dialog open={open} onOpenChange={setOpen}><DialogContent className="max-w-sm">
      <DialogTitle>Join Basedbtw</DialogTitle>
      <DialogDescription>Sign in to publish tracks and vote.</DialogDescription>
      <Button variant="outline" className="google-signin" disabled={busy} onClick={() => void signIn("google")}>
        <svg aria-hidden="true" viewBox="0 0 24 24"><path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"/><path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"/><path fill="#FBBC05" d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z"/><path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"/></svg>
        Continue with Google
      </Button>
      <Button variant="outline" disabled={busy} onClick={() => void signIn("lovable")}><LovableMark />Continue with Lovable</Button>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </DialogContent></Dialog>
  </AuthContext.Provider>;
}
