DROP POLICY IF EXISTS "Public tracks can be read" ON public.published_tracks;
REVOKE SELECT ON public.published_tracks FROM anon;
CREATE POLICY "Read own tracks" ON public.published_tracks FOR SELECT TO authenticated USING (owner_id = auth.uid());